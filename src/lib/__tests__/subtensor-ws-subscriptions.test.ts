/**
 * The finalized head and the runtime as the node pushes them: reads take them while
 * the head stream is alive and ask the node otherwise; an upgrade is told once, whether the
 * push or a metadata load sees it first; nothing outlives its connection.
 */
import { SubtensorWSClient } from '../subtensor-ws-client';
import headers from './fixtures/chain-headers.json';

const GENESIS = `0x${'2f'.repeat(32)}`;

function connected() {
    const client = new SubtensorWSClient();
    const internal = client as any;
    internal.ws = { readyState: 1 };
    internal.verifiedGenesisHash = GENESIS;
    internal.connectionGeneration = 1;
    const subscribed: string[] = [];
    internal.sendRpc = jest.fn(async (_ws: unknown, method: string) => {
        subscribed.push(method);
        return method === 'chain_subscribeFinalizedHeads' ? 'heads' : 'runtime';
    });
    internal.call = jest.fn(async (method: string) => {
        if (method === 'chain_getFinalizedHead') return `0x${'cd'.repeat(32)}`;
        throw new Error(`Unexpected RPC: ${method}`);
    });
    // Each stream's notifications carry its own method, as a node sends them.
    const pushAs = (subscription: string, method: string, result: unknown) =>
        internal.handleResponse({ jsonrpc: '2.0', method, params: { subscription, result } });
    const push = (subscription: string, result: unknown) =>
        pushAs(
            subscription,
            subscription === 'heads' ? 'chain_finalizedHead' : 'state_runtimeVersion',
            result
        );
    return { client, internal, subscribed, push, pushAs };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

describe('what the node pushes', () => {
    it('reads the finalized head from the stream once it flows, and asks the node before', async () => {
        const { client, internal, subscribed, push } = connected();
        // Not yet pushed: asked of the node; the subscriptions start, never waited on.
        await expect(client.getFinalizedBlockHash()).resolves.toBe(`0x${'cd'.repeat(32)}`);
        await settle();
        expect(subscribed.sort()).toEqual([
            'chain_subscribeFinalizedHeads',
            'state_subscribeRuntimeVersion',
        ]);
        push('heads', headers.testnet.header);
        await expect(client.getFinalizedBlockHash()).resolves.toBe(headers.testnet.hash);
        expect(client.latestFinalized()).toEqual({
            hash: headers.testnet.hash,
            number: parseInt(headers.testnet.header.number, 16),
        });
        expect(internal.call).toHaveBeenCalledTimes(1);
    });

    it('asks the node again once the stream has gone quiet', async () => {
        const { client, internal, push } = connected();
        client.latestFinalized();
        await settle();
        push('heads', headers.testnet.header);
        const now = Date.now();
        jest.spyOn(Date, 'now').mockReturnValue(now + 31_000);
        try {
            expect(client.latestFinalized()).toBeNull();
            expect(client.runtimeHint()).toBeNull();
            await expect(client.getFinalizedBlockHash()).resolves.toBe(`0x${'cd'.repeat(32)}`);
            expect(internal.call).toHaveBeenCalledWith('chain_getFinalizedHead', []);
        } finally {
            jest.restoreAllMocks();
        }
    });

    it('gives the pushed runtime only while the head stream is alive', async () => {
        const { client, push } = connected();
        client.latestFinalized();
        await settle();
        push('runtime', { specVersion: 480, transactionVersion: 1 });
        // The runtime stream alone proves nothing: it is silent between upgrades.
        expect(client.runtimeHint()).toBeNull();
        push('heads', headers.testnet.header);
        expect(client.runtimeHint()).toEqual({ specVersion: 480, transactionVersion: 1 });
    });

    it('tells an upgrade once, whichever sees it first', async () => {
        const { client, internal, push } = connected();
        const told: number[] = [];
        client.onRuntimeChange(spec => told.push(spec));
        client.latestFinalized();
        await settle();
        // The first push only says what runs: not an upgrade.
        push('runtime', { specVersion: 479, transactionVersion: 1 });
        expect(told).toEqual([]);
        push('runtime', { specVersion: 480, transactionVersion: 1 });
        expect(told).toEqual([480]);
        // A metadata load for the same runtime afterwards tells nothing again.
        internal.noteRuntime(480);
        expect(told).toEqual([480]);
    });

    it('a block read on a newer runtime raises the hint, and tells the upgrade once', async () => {
        const { client, internal, push } = connected();
        const told: number[] = [];
        client.onRuntimeChange(spec => told.push(spec));
        client.latestFinalized();
        await settle();
        push('heads', headers.testnet.header);
        push('runtime', { specVersion: 479, transactionVersion: 1 });
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 480,
            transactionVersion: 1,
        }));
        await internal.runtimeAtBlock(`0x${'ab'.repeat(32)}`);
        expect(client.runtimeHint()).toEqual({ specVersion: 480, transactionVersion: 1 });
        // The same block again, or the stream telling it later: not told twice.
        await internal.runtimeAtBlock(`0x${'ab'.repeat(32)}`);
        push('runtime', { specVersion: 480, transactionVersion: 1 });
        expect(told).toEqual([480]);
    });

    it('forgets everything with its connection, and ignores a stale connection’s pushes', async () => {
        const { client, internal, push } = connected();
        client.latestFinalized();
        await settle();
        push('heads', headers.testnet.header);
        push('runtime', { specVersion: 480, transactionVersion: 1 });
        internal.connectionGeneration += 1;
        internal.forgetSubscriptions();
        expect(client.latestFinalized()).toBeNull();
        expect(client.runtimeHint()).toBeNull();
        push('heads', headers.finney.header);
        expect(internal.finalizedHead).toBeNull();
    });

    it('takes a notification only as the stream it names, whatever id it comes under', async () => {
        const { client, internal, pushAs } = connected();
        client.latestFinalized();
        await settle();
        // A header under the head stream's id, but named as the runtime stream's: not taken.
        pushAs('heads', 'state_runtimeVersion', headers.testnet.header);
        expect(internal.finalizedHead).toBeNull();
        pushAs('runtime', 'chain_finalizedHead', { specVersion: 480, transactionVersion: 1 });
        pushAs('heads', 'chain_finalizedHead', headers.testnet.header);
        expect(client.latestFinalized()?.hash).toBe(headers.testnet.hash);
        expect(client.runtimeHint()).toBeNull();
        // An id this client never subscribed under reaches nothing.
        pushAs('__proto__', 'chain_finalizedHead', headers.finney.header);
        expect(client.latestFinalized()?.hash).toBe(headers.testnet.hash);
    });

    it('drops an early notification that names another stream', async () => {
        const { client, internal, pushAs } = connected();
        let answer: (id: string) => void = () => undefined;
        internal.sendRpc = jest.fn(
            (_ws: unknown, method: string) =>
                new Promise(resolve => {
                    if (method === 'chain_subscribeFinalizedHeads') resolve('heads');
                    else answer = resolve;
                })
        );
        client.latestFinalized();
        await settle();
        pushAs('heads', 'chain_finalizedHead', headers.testnet.header);
        pushAs('runtime', 'chain_finalizedHead', { specVersion: 480, transactionVersion: 1 });
        answer('runtime');
        await settle();
        expect(client.runtimeHint()).toBeNull();
    });

    it('keeps a notification that comes before its subscription is known', async () => {
        const { client, internal, push } = connected();
        let answer: (id: string) => void = () => undefined;
        internal.sendRpc = jest.fn(
            (_ws: unknown, method: string) =>
                new Promise(resolve => {
                    if (method === 'chain_subscribeFinalizedHeads') resolve('heads');
                    else answer = resolve;
                })
        );
        client.latestFinalized();
        await settle();
        push('heads', headers.testnet.header);
        // The node sends the runtime in the same frame as the answer: before the id is known.
        push('runtime', { specVersion: 480, transactionVersion: 1 });
        answer('runtime');
        await settle();
        expect(client.runtimeHint()).toEqual({ specVersion: 480, transactionVersion: 1 });
    });

    it('goes on without subscriptions where the node has none', async () => {
        const { client, internal } = connected();
        internal.sendRpc = jest.fn(async () => {
            throw new Error('Method not found');
        });
        client.latestFinalized();
        await settle();
        await expect(client.getFinalizedBlockHash()).resolves.toBe(`0x${'cd'.repeat(32)}`);
        expect(client.runtimeHint()).toBeNull();
        // Asked once for this connection, never again on every read.
        client.latestFinalized();
        client.runtimeHint();
        await settle();
        expect(internal.sendRpc).toHaveBeenCalledTimes(2);
    });

    it('a node with one stream only: the other is not asked again, the one kept is not doubled', async () => {
        const { client, internal } = connected();
        internal.sendRpc = jest.fn(async (_ws: unknown, method: string) => {
            if (method === 'state_subscribeRuntimeVersion') throw new Error('Method not found');
            return 'heads';
        });
        for (let round = 0; round < 5; round++) {
            client.latestFinalized();
            await settle();
        }
        expect(internal.sendRpc).toHaveBeenCalledTimes(2);
        expect(internal.subscriptions.size).toBe(1);
    });
});
