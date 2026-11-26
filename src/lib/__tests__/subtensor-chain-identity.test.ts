import { SocketClosedError, SubtensorWSClient } from '../subtensor-ws-client';
import { TAO_NETWORK_PROFILES, getTaoNetworkEndpointUrls } from '@/src/config/tao-network';

class IdentityWebSocket {
    static readonly OPEN = 1;
    static instances: IdentityWebSocket[] = [];
    readyState = 0;
    sent: Array<{ id: number; method: string; params: unknown[] }> = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((event: { reason?: string }) => void) | null = null;

    constructor(readonly url: string) {
        IdentityWebSocket.instances.push(this);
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
const waitForSent = async (socket: IdentityWebSocket, count: number) => {
    for (let attempt = 0; attempt < 20 && socket.sent.length < count; attempt++) await tick();
    expect(socket.sent.length).toBeGreaterThanOrEqual(count);
};

async function completeHandshake(socket: IdentityWebSocket, genesisHash: string) {
    await waitForSent(socket, 1);
    expect(socket.sent[0]).toMatchObject({ method: 'chain_getBlockHash', params: [0] });
    socket.respond(0, genesisHash);
    await waitForSent(socket, 2);
    expect(socket.sent[1]).toMatchObject({ method: 'chain_getHeader' });
    socket.respond(1, { number: '0x10' });
    await waitForSent(socket, 3);
    socket.respond(2, '0xhead');
    await waitForSent(socket, 4);
    expect(socket.sent[3]).toMatchObject({
        method: 'state_getRuntimeVersion',
        params: ['0xhead'],
    });
    socket.respond(3, { specVersion: 447, transactionVersion: 1 });
}

describe('Subtensor verified chain identity', () => {
    const original = globalThis.WebSocket;
    const finney = TAO_NETWORK_PROFILES.finney;

    beforeEach(() => {
        IdentityWebSocket.instances = [];
        globalThis.WebSocket = IdentityWebSocket as unknown as typeof WebSocket;
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
        globalThis.WebSocket = original;
        jest.restoreAllMocks();
    });

    it('keeps the exact live and historical endpoint order inside the selected profile', () => {
        expect(getTaoNetworkEndpointUrls(finney, 'live')).toEqual([
            'wss://lite.sub.latent.to:443',
            'wss://entrypoint-finney.opentensor.ai:443',
            'wss://archive-paritydb.sub.latent.to',
            'wss://archive.sub.latent.to:443',
            'wss://archive.chain.opentensor.ai:443',
        ]);
        expect(getTaoNetworkEndpointUrls(finney, 'historical')).toEqual([
            'wss://archive-paritydb.sub.latent.to',
            'wss://archive.sub.latent.to:443',
            'wss://archive.chain.opentensor.ai:443',
        ]);
    });

    it('does not release an application RPC before genesis, head, and runtime are verified', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://one'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connecting = client.connect();
        const socket = IdentityWebSocket.instances[0];
        socket.readyState = IdentityWebSocket.OPEN;
        socket.onopen?.();
        await tick();
        const applicationCall = (client as any).call('system_health', []);
        await tick();
        expect(socket.sent.map(message => message.method)).toEqual(['chain_getBlockHash']);

        await completeHandshake(socket, finney.expectedGenesisHash);
        await connecting;
        await tick();
        expect(socket.sent[4].method).toBe('system_health');
        socket.respond(4, { isSyncing: false });
        await expect(applicationCall).resolves.toEqual({ isSyncing: false });
        expect(client.getVerifiedGenesisHash()).toBe(finney.expectedGenesisHash);
    });

    it('seeds a subscriber added after verified client promotion with connected state', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://one'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connecting = client.connect();
        const socket = IdentityWebSocket.instances[0];
        socket.readyState = IdentityWebSocket.OPEN;
        socket.onopen?.();
        await completeHandshake(socket, finney.expectedGenesisHash);
        await connecting;

        const connectionChanges = jest.fn();
        client.setConnectionChangeCallback(connectionChanges);

        expect(connectionChanges).toHaveBeenCalledTimes(1);
        expect(connectionChanges).toHaveBeenCalledWith(true);
    });

    it('rejects a mismatched endpoint without sending the waiting application RPC', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://wrong'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connecting = client.connect();
        const socket = IdentityWebSocket.instances[0];
        socket.readyState = IdentityWebSocket.OPEN;
        socket.onopen?.();
        await tick();
        const applicationCall = (client as any).call('system_health', []);
        socket.respond(0, TAO_NETWORK_PROFILES.testnet.expectedGenesisHash);
        await expect(connecting).rejects.toThrow('genesis mismatch');
        await expect(applicationCall).rejects.toThrow('genesis mismatch');
        expect(socket.sent.map(message => message.method)).toEqual(['chain_getBlockHash']);
        expect(client.isConnected()).toBe(false);
    });

    it('clears stale identity and repeats the full handshake on reconnect', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://one'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const firstConnect = client.connect();
        const first = IdentityWebSocket.instances[0];
        first.readyState = IdentityWebSocket.OPEN;
        first.onopen?.();
        await completeHandshake(first, finney.expectedGenesisHash);
        await firstConnect;
        const generation = client.getConnectionGeneration();

        first.readyState = 3;
        const reconnecting = client.connect();
        expect(client.getVerifiedGenesisHash()).toBeNull();
        const second = IdentityWebSocket.instances[1];
        second.readyState = IdentityWebSocket.OPEN;
        second.onopen?.();
        await waitForSent(second, 1);
        const applicationCall = (client as any).call('system_health', []);
        await tick();
        expect(second.sent.map(message => message.method)).toEqual(['chain_getBlockHash']);
        await completeHandshake(second, finney.expectedGenesisHash);
        await reconnecting;
        await waitForSent(second, 5);
        second.respond(4, { isSyncing: false });
        await expect(applicationCall).resolves.toEqual({ isSyncing: false });
        expect(client.getConnectionGeneration()).toBe(generation + 2);
    });

    it('discovers one custom genesis and fails closed when that endpoint drifts on reconnect', async () => {
        const endpoint = 'ws://private-device-host:9944';
        const discoveredGenesis = `0x${'11'.repeat(32)}`;
        const client = new SubtensorWSClient({
            endpoints: [endpoint],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const firstConnect = client.connect();
        const first = IdentityWebSocket.instances[0];
        first.readyState = IdentityWebSocket.OPEN;
        first.onopen?.();
        await completeHandshake(first, discoveredGenesis);
        await firstConnect;

        expect(client.getVerifiedGenesisHash()).toBe(discoveredGenesis);
        expect(client.getSessionGenesisHash()).toBe(discoveredGenesis);
        expect(JSON.stringify((console.log as jest.Mock).mock.calls)).not.toContain(endpoint);

        client.disconnect();
        const reconnecting = client.connect();
        const second = IdentityWebSocket.instances[1];
        second.readyState = IdentityWebSocket.OPEN;
        second.onopen?.();
        await waitForSent(second, 1);
        second.respond(0, finney.expectedGenesisHash);

        await expect(reconnecting).rejects.toThrow('genesis changed');
        expect(second.sent.map(message => message.method)).toEqual(['chain_getBlockHash']);
        expect(IdentityWebSocket.instances).toHaveLength(2);
        expect(client.getVerifiedGenesisHash()).toBeNull();
        expect(client.getSessionGenesisHash()).toBe(discoveredGenesis);
    });

    it('redacts the entered custom endpoint from transport-construction failures', async () => {
        const endpoint = 'ws://private-device-host:9944/secret-path';
        class FailingWebSocket {
            static readonly OPEN = 1;
            constructor(url: string) {
                throw new Error(`Native WebSocket rejected ${url}`);
            }
        }
        globalThis.WebSocket = FailingWebSocket as unknown as typeof WebSocket;
        const client = new SubtensorWSClient({
            endpoints: [endpoint],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });

        let failure: Error | null = null;
        try {
            await client.connect();
        } catch (error) {
            failure = error as Error;
        }

        expect(failure?.message).toBe('Native WebSocket rejected [custom endpoint]');
        expect(JSON.stringify((console.log as jest.Mock).mock.calls)).not.toContain(endpoint);
    });

    it('cancels a connecting socket so a late open cannot publish it', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://slow', 'wss://must-not-start'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connecting = client.connect();
        const socket = IdentityWebSocket.instances[0];
        client.disconnect();
        socket.readyState = IdentityWebSocket.OPEN;
        socket.onopen?.();
        await expect(connecting).rejects.toThrow('cancelled');
        expect(IdentityWebSocket.instances).toHaveLength(1);
        expect(client.isConnected()).toBe(false);
        expect(client.getVerifiedGenesisHash()).toBeNull();
    });

    it('does not publish or fall back when disconnected after handshake but before publication', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://first', 'wss://must-not-start'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connectionChanges = jest.fn();
        client.setConnectionChangeCallback(connectionChanges);
        const connectToEndpoint = (client as any).connectToEndpoint.bind(client);
        (client as any).connectToEndpoint = async (endpoint: string) => {
            await connectToEndpoint(endpoint);
            client.disconnect();
        };

        const connecting = client.connect();
        const socket = IdentityWebSocket.instances[0];
        socket.readyState = IdentityWebSocket.OPEN;
        socket.onopen?.();
        await completeHandshake(socket, finney.expectedGenesisHash);

        await expect(connecting).rejects.toThrow('cancelled');
        expect(IdentityWebSocket.instances).toHaveLength(1);
        expect(connectionChanges).not.toHaveBeenCalledWith(true);
        expect(client.isConnected()).toBe(false);
    });

    it('cleans handshake requests when a socket closes and starts the next endpoint cleanly', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://first', 'wss://second'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connecting = client.connect();
        const first = IdentityWebSocket.instances[0];
        first.readyState = IdentityWebSocket.OPEN;
        first.onopen?.();
        await waitForSent(first, 1);
        first.readyState = 3;
        first.onclose?.({ reason: 'dropped' });
        await tick();
        expect((client as any).pendingRequests.size).toBe(0);
        expect((client as any).ws).toBeNull();

        const second = IdentityWebSocket.instances[1];
        expect(second.url).toBe('wss://second');
        second.readyState = IdentityWebSocket.OPEN;
        second.onopen?.();
        await completeHandshake(second, finney.expectedGenesisHash);
        await connecting;
        expect(client.isConnected()).toBe(true);
    });

    it('cleans handshake requests when identity verification times out', async () => {
        jest.useFakeTimers();
        try {
            const client = new SubtensorWSClient({
                endpoints: ['wss://timeout'],
                expectedGenesisHash: finney.expectedGenesisHash,
            });
            const connecting = client.connect();
            const socket = IdentityWebSocket.instances[0];
            socket.readyState = IdentityWebSocket.OPEN;
            socket.onopen?.();
            jest.advanceTimersByTime(15_000);
            await expect(connecting).rejects.toThrow('Connection timeout');
            expect((client as any).pendingRequests.size).toBe(0);
            expect((client as any).ws).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });

    it('allows transport reconnects but permanently rejects work after owner retirement', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['wss://one'],
            expectedGenesisHash: finney.expectedGenesisHash,
        });
        const connecting = client.connect();
        const socket = IdentityWebSocket.instances[0];
        socket.readyState = IdentityWebSocket.OPEN;
        socket.onopen?.();
        await completeHandshake(socket, finney.expectedGenesisHash);
        await connecting;

        client.disconnect();
        const reconnecting = client.connect();
        const reconnected = IdentityWebSocket.instances[1];
        reconnected.readyState = IdentityWebSocket.OPEN;
        reconnected.onopen?.();
        await completeHandshake(reconnected, finney.expectedGenesisHash);
        await reconnecting;

        const disconnect = jest.spyOn(client, 'disconnect');
        client.retire();
        client.retire();
        expect(disconnect).toHaveBeenCalledTimes(1);
        await expect(client.connect()).rejects.toThrow('retired');
        await expect((client as any).call('system_health')).rejects.toThrow('retired');
        expect(IdentityWebSocket.instances).toHaveLength(2);
    });

    describe('a request the socket closed under', () => {
        async function connected() {
            const client = new SubtensorWSClient({
                endpoints: ['wss://one'],
                expectedGenesisHash: finney.expectedGenesisHash,
            });
            const connecting = client.connect();
            const socket = IdentityWebSocket.instances[0];
            socket.readyState = IdentityWebSocket.OPEN;
            socket.onopen?.();
            await completeHandshake(socket, finney.expectedGenesisHash);
            await connecting;
            return { client, socket };
        }

        it('is rejected as a closed socket, with the message it always had', async () => {
            const { client, socket } = await connected();
            const read = (client as any).call('state_getStorage', ['0xkey']);
            await tick();
            socket.readyState = 3;
            socket.onclose?.({ reason: 'Stream end encountered' });

            const failure = await read.catch((error: unknown) => error);
            expect(failure).toBeInstanceOf(SocketClosedError);
            expect((failure as Error).message).toBe('WebSocket connection closed');
        });

        it('is rejected as a closed socket when the next request finds it dead first', async () => {
            const { client, socket } = await connected();
            const first = (client as any).call('state_call', ['X', '0x']);
            await tick();
            // Dead, and not yet said so: the next request finds it before its close event.
            socket.readyState = 3;
            void (client as any).call('state_getStorage', ['0xkey']).catch(() => undefined);

            const failure = await first.catch((error: unknown) => error);
            expect(failure).toBeInstanceOf(SocketClosedError);
            expect((failure as Error).message).toBe('WebSocket connection is being reverified');
            client.disconnect();
        });

        it('is not a closed socket when we let the connection go ourselves', async () => {
            const { client } = await connected();
            const read = (client as any).call('state_getStorage', ['0xkey']);
            await tick();
            client.disconnect();

            const failure = await read.catch((error: unknown) => error);
            expect(failure).toBeInstanceOf(Error);
            expect(failure).not.toBeInstanceOf(SocketClosedError);
            expect((failure as Error).message).toBe('Client disconnected');
        });
    });
});
