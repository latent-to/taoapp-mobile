/**
 * A dead socket after the app slept: one request timing out launches a cheap liveness
 * probe; only the probe's own silence tears the socket down. An in-flight submitted
 * extrinsic is never retried after an unknown outcome — on teardown, on close, or on
 * reverify its rejection must not read as a connection error.
 */
import { SocketClosedError, SubtensorWSClient } from '../subtensor-ws-client';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';

class TimeoutWebSocket {
    static readonly OPEN = 1;
    static instances: TimeoutWebSocket[] = [];
    readyState = 0;
    sent: Array<{ id: number; method: string; params: unknown[] }> = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((event: { reason?: string }) => void) | null = null;

    constructor(readonly url: string) {
        TimeoutWebSocket.instances.push(this);
    }

    send(raw: string) {
        this.sent.push(JSON.parse(raw));
    }

    close() {
        this.readyState = 3;
    }

    respond(index: number, result: unknown) {
        this.onmessage?.({
            data: JSON.stringify({ jsonrpc: '2.0', id: this.sent[index].id, result }),
        });
    }
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const waitForSent = async (socket: TimeoutWebSocket, count: number) => {
    for (let attempt = 0; attempt < 20 && socket.sent.length < count; attempt++) await tick();
    expect(socket.sent.length).toBeGreaterThanOrEqual(count);
};

async function completeHandshake(socket: TimeoutWebSocket, genesisHash: string) {
    await waitForSent(socket, 1);
    socket.respond(0, genesisHash);
    await waitForSent(socket, 2);
    socket.respond(1, { number: '0x10' });
    await waitForSent(socket, 3);
    socket.respond(2, '0xhead');
    await waitForSent(socket, 4);
    socket.respond(3, { specVersion: 447, transactionVersion: 1 });
}

const finney = TAO_NETWORK_PROFILES.finney;

async function verifiedClient(): Promise<{ client: SubtensorWSClient; socket: TimeoutWebSocket }> {
    const client = new SubtensorWSClient({
        endpoints: ['wss://one'],
        expectedGenesisHash: finney.expectedGenesisHash,
    });
    const connecting = client.connect();
    const socket = TimeoutWebSocket.instances[0];
    socket.readyState = TimeoutWebSocket.OPEN;
    socket.onopen?.();
    await tick();
    await completeHandshake(socket, finney.expectedGenesisHash);
    await connecting;
    await tick();
    return { client, socket };
}

/** Advance fake time, then let the probe's queued `setImmediate` send run. */
async function advance(ms: number) {
    jest.advanceTimersByTime(ms);
    await tick();
    await tick();
}

const probesSent = (socket: TimeoutWebSocket) =>
    socket.sent.filter(
        message =>
            message.method === 'state_getRuntimeVersion' &&
            Array.isArray(message.params) &&
            message.params.length === 0
    );

describe('RPC timeout, liveness probe, and the submit carve-out', () => {
    const original = globalThis.WebSocket;

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        TimeoutWebSocket.instances = [];
        globalThis.WebSocket = TimeoutWebSocket as unknown as typeof WebSocket;
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.useRealTimers();
        globalThis.WebSocket = original;
        jest.restoreAllMocks();
    });

    it('keeps a slow but living socket: the probe answers, nothing is torn down', async () => {
        const { client, socket } = await verifiedClient();
        const read = (client as any).call('system_health', []);
        const readError = read.catch((error: Error) => error);
        await waitForSent(socket, 5);

        await advance(30_000);
        const probes = probesSent(socket);
        expect(probes).toHaveLength(1);
        const settled = await readError;
        expect(settled.message).toBe('Request timeout for system_health');
        expect(settled).not.toBeInstanceOf(SocketClosedError);

        socket.respond(
            socket.sent.findIndex(message => message === probes[0]),
            { specVersion: 447, transactionVersion: 1 }
        );
        await tick();

        // The socket survived: the next call goes down the same pipe, no reconnect.
        const next = (client as any).call('system_health', []);
        await waitForSent(socket, 7);
        socket.respond(socket.sent.length - 1, { isSyncing: false });
        await expect(next).resolves.toEqual({ isSyncing: false });
        expect(TimeoutWebSocket.instances).toHaveLength(1);
    });

    it('tears down a dead socket: silent probe, neighbours get SocketClosedError, reconnect is fresh', async () => {
        const { client, socket } = await verifiedClient();
        const changes: boolean[] = [];
        client.setConnectionChangeCallback(connected => changes.push(connected));
        const generationBefore = client.getConnectionGeneration();

        const first = (client as any).call('system_health', []);
        const firstError = first.catch((error: Error) => error);
        await waitForSent(socket, 5);
        await advance(28_000);
        // The neighbour's own 30 s timer (t=58 s) never fires: teardown at t=35 s gets it.
        const neighbour = (client as any).call('chain_getHeader', []);
        const neighbourError = neighbour.catch((error: Error) => error);
        await waitForSent(socket, 6);

        await advance(2_000); // first read times out at t=30 s, probe goes up
        expect((await firstError).message).toBe('Request timeout for system_health');
        expect(probesSent(socket)).toHaveLength(1);

        await advance(5_000); // the probe itself stays silent → teardown
        const neighbourSettled = await neighbourError;
        expect(neighbourSettled).toBeInstanceOf(SocketClosedError);
        expect(neighbourSettled.message).toBe('WebSocket connection closed');
        expect(client.getConnectionGeneration()).toBe(generationBefore + 1);
        expect(changes).toContain(false);
        expect(client.isConnected()).toBe(false);

        // A late onclose from the socket we closed ourselves is a no-op.
        socket.onclose?.({ reason: 'late' });
        expect(client.getConnectionGeneration()).toBe(generationBefore + 1);

        // The next call opens a brand-new socket.
        const next = (client as any).call('system_health', []);
        await tick();
        expect(TimeoutWebSocket.instances).toHaveLength(2);
        const fresh = TimeoutWebSocket.instances[1];
        fresh.readyState = TimeoutWebSocket.OPEN;
        fresh.onopen?.();
        await tick();
        await completeHandshake(fresh, finney.expectedGenesisHash);
        await waitForSent(fresh, 5);
        fresh.respond(4, { isSyncing: false });
        await expect(next).resolves.toEqual({ isSyncing: false });
    });

    it('never resubmits an extrinsic whose socket was torn down mid-flight', async () => {
        const { client, socket } = await verifiedClient();

        const read = (client as any).call('system_health', []);
        const readSettled = read.catch((error: Error) => error);
        await waitForSent(socket, 5);
        await advance(10_000);
        // The submit's own 30 s timer (t=40 s) never fires: teardown at t=35 s carves it out.
        const submit = client.submitSignedExtrinsic('0xdeadbeef');
        const submitSettled: Promise<Error> = submit.then(
            () => Promise.reject(new Error('submit unexpectedly resolved')),
            (error: Error) => error
        );
        await waitForSent(socket, 6);

        await advance(20_000); // the read times out at t=30 s, probe goes up
        await advance(5_000); // probe silence → teardown at t=35 s

        const submitError = await submitSettled;
        expect(submitError.message).toBe('Request timeout for author_submitExtrinsic');
        expect(submitError).not.toBeInstanceOf(SocketClosedError);
        expect(submitError.message.includes('connection')).toBe(false);
        expect(submitError.message.includes('WebSocket')).toBe(false);
        expect(await readSettled).toBeInstanceOf(Error);

        const submitsEverywhere = TimeoutWebSocket.instances.flatMap(instance =>
            instance.sent.filter(message => message.method === 'author_submitExtrinsic')
        );
        expect(submitsEverywhere).toHaveLength(1);
    });

    it('launches one probe per socket, and probes again after a settled probe', async () => {
        const { client, socket } = await verifiedClient();

        const readA = (client as any).call('system_health', []);
        const readB = (client as any).call('chain_getHeader', []);
        const errorA = readA.catch((error: Error) => error);
        const errorB = readB.catch((error: Error) => error);
        await waitForSent(socket, 6);

        await advance(30_000); // both time out together → a single probe
        expect(probesSent(socket)).toHaveLength(1);
        expect((await errorA).message).toContain('Request timeout');
        expect((await errorB).message).toContain('Request timeout');

        const firstProbe = probesSent(socket)[0];
        socket.respond(
            socket.sent.findIndex(message => message === firstProbe),
            { specVersion: 447, transactionVersion: 1 }
        );
        await tick();

        // The flag is per flight, not per socket lifetime: a later timeout probes again.
        const readC = (client as any).call('system_health', []);
        const errorC = readC.catch((error: Error) => error);
        await waitForSent(socket, 8);
        await advance(30_000);
        expect(probesSent(socket)).toHaveLength(2);
        expect((await errorC).message).toContain('Request timeout');
    });

    it('carves the submit out when the client itself lets the connection go', async () => {
        const { client, socket } = await verifiedClient();
        const submit = client.submitSignedExtrinsic('0xdeadbeef');
        const submitSettled: Promise<Error> = submit.then(
            () => Promise.reject(new Error('submit unexpectedly resolved')),
            (error: Error) => error
        );
        const read = (client as any).call('system_health', []);
        const readSettled = read.catch((error: Error) => error);
        await waitForSent(socket, 6);

        client.disconnect();

        // The submit's bytes may have reached the node: outcome unknown, never retried.
        const submitError = await submitSettled;
        expect(submitError.message).toBe('Request timeout for author_submitExtrinsic');
        expect(submitError).not.toBeInstanceOf(SocketClosedError);
        // The read keeps the deliberate-disconnect answer: not re-asked.
        const readError = await readSettled;
        expect(readError.message).toBe('Client disconnected');
        expect(readError).not.toBeInstanceOf(SocketClosedError);
        const submitsEverywhere = TimeoutWebSocket.instances.flatMap(instance =>
            instance.sent.filter(message => message.method === 'author_submitExtrinsic')
        );
        expect(submitsEverywhere).toHaveLength(1);
    });

    it('carves the submit out on a real onclose as well', async () => {
        const { client, socket } = await verifiedClient();

        const submit = client.submitSignedExtrinsic('0xdeadbeef');
        const submitSettled: Promise<Error> = submit.then(
            () => Promise.reject(new Error('submit unexpectedly resolved')),
            (error: Error) => error
        );
        const read = (client as any).call('system_health', []);
        const readSettled = read.catch((error: Error) => error);
        await waitForSent(socket, 6);

        socket.onclose?.({ reason: 'gone' });
        await tick();

        expect(await readSettled).toBeInstanceOf(SocketClosedError);
        const submitError = await submitSettled;
        expect(submitError).not.toBeInstanceOf(SocketClosedError);
        expect(submitError.message.includes('connection')).toBe(false);
        expect(submitError.message.includes('WebSocket')).toBe(false);

        const submitsEverywhere = TimeoutWebSocket.instances.flatMap(instance =>
            instance.sent.filter(message => message.method === 'author_submitExtrinsic')
        );
        expect(submitsEverywhere).toHaveLength(1);
    });

    it('carves the submit out on the reverify path too', async () => {
        const { client, socket } = await verifiedClient();

        const submit = client.submitSignedExtrinsic('0xdeadbeef');
        const submitSettled: Promise<Error> = submit.then(
            () => Promise.reject(new Error('submit unexpectedly resolved')),
            (error: Error) => error
        );
        await waitForSent(socket, 5);

        // The socket died without saying so: not OPEN any more, but no onclose arrived.
        socket.readyState = 3;
        const next = (client as any).call('system_health', []);
        const nextSettled = next.catch((error: Error) => error);
        await tick();

        const submitError = await submitSettled;
        expect(submitError).not.toBeInstanceOf(SocketClosedError);
        expect(submitError.message.includes('connection')).toBe(false);
        expect(submitError.message.includes('WebSocket')).toBe(false);

        const submitsEverywhere = TimeoutWebSocket.instances.flatMap(instance =>
            instance.sent.filter(message => message.method === 'author_submitExtrinsic')
        );
        expect(submitsEverywhere).toHaveLength(1);

        await advance(15_000); // let the fresh connect attempt time out and settle `next`
        expect(await nextSettled).toBeInstanceOf(Error);
    });

    it('checkLiveness probes a silent socket and frees waiting reads in the probe window', async () => {
        const { client, socket } = await verifiedClient();
        const generationBefore = client.getConnectionGeneration();
        const read = (client as any).call('system_health', []);
        const readSettled = read.catch((error: Error) => error);
        await waitForSent(socket, 5);

        client.checkLiveness();
        await tick();
        expect(probesSent(socket)).toHaveLength(1);
        // While one probe is in flight, another return to the foreground adds nothing.
        client.checkLiveness();
        await tick();
        expect(probesSent(socket)).toHaveLength(1);

        await advance(5_000); // silent probe → the socket is torn down at once
        const settled = await readSettled;
        expect(settled).toBeInstanceOf(SocketClosedError);
        expect(client.getConnectionGeneration()).toBe(generationBefore + 1);
        expect(client.isConnected()).toBe(false);
    });

    it('checkLiveness sends nothing while the head stream is fresh', async () => {
        const { client, socket } = await verifiedClient();
        (client as any).finalizedHead = {
            hash: '0xhead',
            number: 16,
            at: Date.now(),
            generation: client.getConnectionGeneration(),
        };
        const framesBefore = socket.sent.length;
        client.checkLiveness();
        await tick();
        expect(probesSent(socket)).toHaveLength(0);
        // The freshness read itself may subscribe; a probe is what must not go up.
        expect(
            socket.sent.slice(framesBefore).filter(message => probesSent(socket).includes(message))
        ).toHaveLength(0);
    });

    it('checkLiveness on a retired or unconnected client does nothing and never throws', async () => {
        const { client } = await verifiedClient();
        client.retire();
        expect(() => client.checkLiveness()).not.toThrow();
        expect(TimeoutWebSocket.instances).toHaveLength(1);
    });

    it('tears down when the probe cannot even be sent into a silently dead pipe', async () => {
        const { client, socket } = await verifiedClient();
        const generationBefore = client.getConnectionGeneration();
        const readA = (client as any).call('system_health', []);
        const settledA = readA.catch((error: Error) => error);
        await waitForSent(socket, 5);
        await advance(10_000);
        const readB = (client as any).call('chain_getHeader', []);
        const settledB = readB.catch((error: Error) => error);
        await waitForSent(socket, 6);

        // The pipe died without an onclose: not OPEN any more, nobody said so.
        socket.readyState = 3;
        await advance(20_000); // A times out at t=30 s; its probe cannot be sent → teardown
        expect((await settledA).message).toBe('Request timeout for system_health');
        // B is freed at t=30 s by the teardown instead of waiting its own clock to t=40 s.
        expect(await settledB).toBeInstanceOf(SocketClosedError);
        expect(client.getConnectionGeneration()).toBe(generationBefore + 1);
    });

    it('does not judge the socket while a metadata download is on the wire', async () => {
        const { client, socket } = await verifiedClient();
        const read = (client as any).call('system_health', []);
        const readSettled = read.catch((error: Error) => error);
        await waitForSent(socket, 5);
        await advance(10_000);
        void (client as any).call('state_getMetadata', ['0xpin']).catch(() => undefined);
        await waitForSent(socket, 6);

        await advance(20_000); // the read's window closes while the download still flies
        expect((await readSettled).message).toBe('Request timeout for system_health');
        // No probe went behind the download's frame: the socket was not judged.
        expect(probesSent(socket)).toHaveLength(0);
        expect(client.isConnected()).toBe(true);

        // The frame lands; the next timeout may probe again, and the answer says alive.
        socket.respond(socket.sent.length - 1, '0x6d6574610e00');
        await tick();
        const late = (client as any).call('system_health', []);
        const lateSettled = late.catch((error: Error) => error);
        await waitForSent(socket, 7);
        await advance(30_000);
        expect(probesSent(socket)).toHaveLength(1);
        expect((await lateSettled).message).toBe('Request timeout for system_health');
    });

    it('leaves a live socket alone when the probe comes back as an RPC error', async () => {
        const { client, socket } = await verifiedClient();
        const generationBefore = client.getConnectionGeneration();

        const read = (client as any).call('system_health', []);
        const readError = read.catch((error: Error) => error);
        await waitForSent(socket, 5);
        await advance(30_000);
        expect((await readError).message).toBe('Request timeout for system_health');

        const probe = probesSent(socket)[0];
        const probeIndex = socket.sent.findIndex(message => message === probe);
        socket.onmessage?.({
            data: JSON.stringify({
                jsonrpc: '2.0',
                id: socket.sent[probeIndex].id,
                error: { message: 'Method busy', code: -32000 },
            }),
        });
        await tick();

        await advance(5_000); // past the probe window: an answered probe never tears down
        expect(TimeoutWebSocket.instances).toHaveLength(1);
        expect(client.getConnectionGeneration()).toBe(generationBefore);
        expect(client.isConnected()).toBe(true);
    });

    it('a late onclose of the dead socket does not disturb the fresh one', async () => {
        const { client, socket } = await verifiedClient();
        const falses: number[] = [];
        client.setConnectionChangeCallback(connected => {
            if (!connected) falses.push(Date.now());
        });

        const read = (client as any).call('system_health', []);
        const readError = read.catch((error: Error) => error);
        await waitForSent(socket, 5);
        await advance(30_000);
        await advance(5_000); // silent probe → teardown
        await readError;
        const fallsAfterTeardown = falses.length;

        const next = (client as any).call('system_health', []);
        await tick();
        const fresh = TimeoutWebSocket.instances[1];
        fresh.readyState = TimeoutWebSocket.OPEN;
        fresh.onopen?.();
        await tick();
        await completeHandshake(fresh, finney.expectedGenesisHash);
        await waitForSent(fresh, 5);

        // The old socket finally reports its close while the new one has a call in flight.
        socket.onclose?.({ reason: 'very late' });
        await tick();

        expect(falses.length).toBe(fallsAfterTeardown); // no second notify(false)
        fresh.respond(4, { isSyncing: false });
        await expect(next).resolves.toEqual({ isSyncing: false }); // still pending, not rejected
    });
});
