/**
 * The signing payload is built on one runtime only: its version is read from the node
 * before and after everything else the payload takes, the payload carries the version read
 * before with that version's metadata, and a runtime that moved in between refuses — the read
 * after is what holds the call's encoding to the same runtime. No hint or cache ever stands in for these two reads — a cached version once let the
 * old encoder sign bytes for an upgraded runtime.
 */
import { SubtensorWSClient } from '../subtensor-ws-client';

const GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
const SIGNER = '5GTZtWVdLT8CQB2nidJszn6THFMDcnNf9udta4mrNJnDpkuX';
const remark = { moduleName: 'System', callName: 'remark', args: { remark: '0x6869' } };

function instrument(versions: { specVersion: number; transactionVersion: number }[]) {
    const client = new SubtensorWSClient();
    const internal = client as any;
    const order: string[] = [];
    internal.ensureConnected = jest.fn(async () => undefined);
    internal.verifiedGenesisHash = GENESIS;
    internal.connectionGeneration = 1;
    internal.getRuntimeVersion = jest.fn(async () => {
        const next = versions.shift();
        if (!next) throw new Error('runtime read more than twice');
        order.push(`runtime ${next.specVersion}`);
        return next;
    });
    internal.ensureMetadataLoaded = jest.fn(async (spec: number) => {
        order.push(`metadata ${spec}`);
        return { specVersion: spec, signedExtensions: ['CheckNonce'] };
    });
    internal.getBlockInfo = jest.fn(async () => {
        order.push('block');
        return { blockHash: `0x${'ab'.repeat(32)}`, blockNumber: 100 };
    });
    internal.getAccountNonce = jest.fn(async () => {
        order.push('nonce');
        return 7;
    });
    internal.encodeCallAsHex = jest.fn(async () => {
        order.push('encode');
        return '0x00006869';
    });
    internal.invalidateRuntimeCaches = jest.fn();
    return { client, internal, order };
}

describe('the signing payload and the runtime it is built on', () => {
    it('reads the runtime from the node before and after, and carries the one read before', async () => {
        const { client, internal, order } = instrument([
            { specVersion: 480, transactionVersion: 1 },
            { specVersion: 480, transactionVersion: 1 },
        ]);
        const payload = await client.buildTransactionPayload(SIGNER, remark);
        expect(payload.specVersion).toBe('0x1e0');
        expect(payload.transactionVersion).toBe('0x1');
        expect(internal.getRuntimeVersion).toHaveBeenCalledTimes(2);
        // Read with no block named: the node's own current runtime, never a remembered one.
        expect(
            internal.getRuntimeVersion.mock.calls.every((args: unknown[]) => args.length === 0)
        ).toBe(true);
        // The metadata is the version read before.
        expect(internal.ensureMetadataLoaded).toHaveBeenCalledWith(480);
        // The second read comes after everything else the payload takes.
        expect(order[0]).toBe('runtime 480');
        expect(order[order.length - 1]).toBe('runtime 480');
        expect(order.slice(1, -1)).toEqual(
            expect.arrayContaining(['metadata 480', 'block', 'nonce', 'encode'])
        );
    });

    it('encodes with the runtime read before, and asks nothing more of loaded metadata', async () => {
        const { client, internal } = instrument([
            { specVersion: 480, transactionVersion: 1 },
            { specVersion: 480, transactionVersion: 1 },
        ]);
        await client.buildTransactionPayload(SIGNER, remark);
        expect(internal.encodeCallAsHex).toHaveBeenCalledWith(remark, 480);
        // Three round trips: the runtime, the block and the nonce beside each other, the runtime.
        expect(internal.getRuntimeVersion).toHaveBeenCalledTimes(2);
    });

    it('never follows a runtime hint that lags the node: the routed check then refuses', async () => {
        const { client, internal } = instrument([
            { specVersion: 480, transactionVersion: 1 },
            { specVersion: 480, transactionVersion: 1 },
        ]);
        // The pushed runtime still says 479; the node says 480.
        internal.runtimeHint = () => ({ specVersion: 479, transactionVersion: 1 });
        const payload = await client.buildTransactionPayload(SIGNER, remark);
        // A plan made on 479 meets a payload of 480: `signRoutedStage` refuses it as "not the one
        // that was checked" (routed-signing.test: a payload other than the one judged in its
        // runtime).
        expect(payload.specVersion).toBe('0x1e0');
        expect(internal.ensureMetadataLoaded).toHaveBeenCalledWith(480);
    });

    it('loaded metadata for a spec just read is returned without asking the node', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        const cached = { specVersion: 480, signedExtensions: [] };
        internal.cachedMetadata = cached;
        internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: 480 }));
        await expect(internal.ensureMetadataLoadedNow(480)).resolves.toBe(cached);
        expect(internal.getRuntimeVersion).not.toHaveBeenCalled();
        // Without a spec named, it is the node's own runtime that is asked.
        await expect(internal.ensureMetadataLoadedNow()).resolves.toBe(cached);
        expect(internal.getRuntimeVersion).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['spec', { specVersion: 481, transactionVersion: 1 }],
        ['transaction version', { specVersion: 480, transactionVersion: 2 }],
    ])('refuses when the runtime %s moves while it is built', async (_what, after) => {
        const { client, internal } = instrument([
            { specVersion: 480, transactionVersion: 1 },
            after,
        ]);
        await expect(client.buildTransactionPayload(SIGNER, remark)).rejects.toThrow(
            /runtime changed while building transaction payload/
        );
        expect(internal.invalidateRuntimeCaches).toHaveBeenCalledTimes(1);
    });
});

describe('the fee probe', () => {
    function probing(nonce: number) {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        internal.verifiedGenesisHash = GENESIS;
        internal.connectionGeneration = 1;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 480,
            transactionVersion: 1,
        }));
        internal.ensureMetadataLoaded = jest.fn(async () => ({ signedExtensions: ['CheckNonce'] }));
        internal.getAccountNonce = jest.fn(async () => nonce);
        internal.getRouteCodec = jest.fn(async () => ({ encodeHex: () => '0x00006869' }));
        internal.getFinalizedBlockHash = jest.fn(async () => `0x${'cd'.repeat(32)}`);
        internal.getBlockNumberForHash = jest.fn(async () => 100);
        internal.getBlockInfo = jest.fn(async () => {
            throw new Error('a fee reads no block');
        });
        return { client, internal };
    }

    it.each([0, 63, 64, 16_384])(
        'prices nonce %i as a signature would take it, on a mortal era',
        async nonce => {
            const { internal } = probing(nonce);
            const probe = await internal.buildFeeProbePayload(SIGNER, remark, 64);
            // The account's next nonce: its compact length is in the fee (63 → 64 adds a byte).
            expect(probe.payload.nonce).toBe(`0x${nonce.toString(16)}`);
            expect(internal.getAccountNonce).toHaveBeenCalledWith(SIGNER);
            // Mortal: an immortal era is a byte shorter, and its fee a rao lower.
            expect(probe.payload.era).not.toBe('0x00');
            expect(probe.payload.era).toMatch(/^0x[0-9a-f]{4}$/);
            expect(probe.payload.specVersion).toBe('0x1e0');
            // Priced at the finalized block whose runtime encoded it.
            expect(probe.blockHash).toBe(`0x${'cd'.repeat(32)}`);
            expect(internal.getRuntimeVersion).toHaveBeenCalledWith(`0x${'cd'.repeat(32)}`);
            expect(internal.getBlockInfo).not.toHaveBeenCalled();
        }
    );
});
