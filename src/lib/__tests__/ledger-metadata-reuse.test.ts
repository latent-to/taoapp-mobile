import { u8aToHex } from '@polkadot/util';
import { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';
import { assertLedgerPreparedTransaction } from '@/src/lib/ledger-transaction';
import {
    buildSubtensorSigningData,
    SUBTENSOR_SIGNED_EXTENSIONS,
} from '@/src/lib/subtensor-signed-extensions';
import type { TransactionPayload } from '@/src/types/wallet';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn() }));
// Isolate expensive metadata compilation; payload ownership and the client's live guards stay real.
jest.mock('@/src/lib/ledger-transaction', () => ({
    ...jest.requireActual('@/src/lib/ledger-transaction'),
    decodeLedgerMetadataEnvelope: () => new Uint8Array(),
    createLedgerMetadata: (_bytes: Uint8Array, runtime: unknown) => ({
        runtime,
        metadataHex: '0x',
        metadataHash: '0x' + '11'.repeat(32),
        validateCall: () => {},
        getProof: () => new Uint8Array(),
    }),
}));
const payload: TransactionPayload = {
    address: '5CqTdCcXCC7kv1Nwq2sCeJUNVqxbBPXjMAUXrbhRJtrUiyPP',
    genesisHash: '0x' + '22'.repeat(32),
    blockHash: '0x' + '33'.repeat(32),
    blockNumber: '0x40',
    era: '0x0500',
    nonce: '0x0',
    tip: '0x0',
    specVersion: '0x1',
    transactionVersion: '0x1',
    signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
    version: 4,
    withSignedTransaction: true,
    method: '0x0000',
};
function fixture() {
    const client = new SubtensorWSClient() as any;
    client.verifiedGenesisHash = payload.genesisHash;
    client.connectionGeneration = 1;
    client.ensureConnected = async () => {};
    client.ensureMetadataLoaded = async () => {};
    client.getRuntimeVersion = async () => ({
        specName: 'node-subtensor',
        specVersion: 1,
        transactionVersion: 1,
    });
    client.runtimeMetadata = jest.fn(async () => 'metadata');
    client.getBlockNumberForHash = async () => 64;
    client.call = async () => payload.blockHash;
    client.getBlockInfo = jest.fn(async () => ({ blockNumber: 64 }));
    return client;
}
it('reuses metadata without reusing request authority', async () => {
    const client = fixture();
    const abort = new AbortController();
    const first = await client.prepareLedgerTransaction(payload, { signal: abort.signal });
    const compiled = client.ledgerMetadata.compiled;
    const second = await client.prepareLedgerTransaction(payload);
    expect(client.ledgerMetadata.compiled).toBe(compiled);
    expect(second).not.toBe(first);
    expect(second.blobHex).toBe(first.blobHex);
    abort.abort();
    expect(() => assertLedgerPreparedTransaction(first, first.payload)).toThrow();
    expect(() => assertLedgerPreparedTransaction(second, second.payload)).not.toThrow();
    client.getBlockInfo.mockResolvedValue({ blockNumber: 128 });
    await expect(client.prepareLedgerTransaction(payload)).rejects.toThrow('era expired');
});
it('prepares a site’s payload as mode1 with the app’s digest: the device signs no mode0', async () => {
    const client = fixture();
    const sitePayload: TransactionPayload = {
        ...payload,
        withSignedTransaction: true,
        mode: 0,
        metadataHash: null,
    };
    const prepared = await client.prepareLedgerSiteTransaction(sitePayload);
    // The call, nonce, era and tip are the site's; the metadata mode is the app's own.
    expect(prepared.payload.mode).toBe(1);
    expect(typeof prepared.payload.metadataHash).toBe('string');
    expect(prepared.payload.method).toBe(sitePayload.method);
    expect(prepared.payload.nonce).toBe(sitePayload.nonce);
    expect(prepared.payload.era).toBe(sitePayload.era);
    expect(prepared.payload.tip).toBe(sitePayload.tip);
    expect(prepared.blobHex).toBe(
        u8aToHex(buildSubtensorSigningData(prepared.payload).signingPayload)
    );
    expect(prepared.blobHex).not.toBe(
        u8aToHex(buildSubtensorSigningData(sitePayload).signingPayload)
    );
    // A mode1 payload is no site payload; without wST the device's answer cannot reach the
    // site, so the request is refused before anything is prepared.
    await expect(client.prepareLedgerSiteTransaction({ ...sitePayload, mode: 1 })).rejects.toThrow(
        'Invalid Ledger payload'
    );
    await expect(
        client.prepareLedgerSiteTransaction({ ...sitePayload, withSignedTransaction: false })
    ).rejects.toThrow('Invalid Ledger payload');
});

it.each(['metadata', 'connection', 'runtime-reset'])(
    'invalidates reuse after %s changes',
    async change => {
        const client = fixture();
        const first = await client.prepareLedgerTransaction(payload);
        const compiled = client.ledgerMetadata.compiled;
        if (change === 'metadata') client.runtimeMetadata.mockResolvedValue('other-metadata');
        else if (change === 'connection') client.connectionGeneration++;
        else client.invalidateRuntimeCaches();
        await client.prepareLedgerTransaction(payload);
        expect(client.ledgerMetadata.compiled).not.toBe(compiled);
        if (change !== 'metadata')
            expect(() => assertLedgerPreparedTransaction(first, first.payload)).toThrow();
    }
);
it.each(['cancel', 'runtime-reset'])(
    'rejects %s between the final checkpoint and cache publication',
    async change => {
        const client = fixture();
        let current = true;
        client.assertLedgerPayloadCurrent = () => {
            queueMicrotask(() =>
                queueMicrotask(() => {
                    if (change === 'cancel') current = false;
                    else client.invalidateRuntimeCaches();
                })
            );
            return Promise.resolve();
        };
        await expect(
            client.prepareLedgerTransaction(payload, { isCurrent: () => current })
        ).rejects.toThrow();
        expect(client.ledgerMetadata).toBeNull();
    }
);

it('prices exact Ledger fee bytes from the one fee probe, without metadata, proof or freshness reads', async () => {
    const client = fixture();
    client.ensureMetadataLoaded = async () => ({
        signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
    });
    client.getAccountNonce = async () => 0;
    client.getRouteCodec = async () => ({ encodeHex: () => payload.method });
    // Priced on one finalized block, by that block's runtime.
    client.getBlockNumberForHash = async () => 64;
    client.runtimeAtBlock = async () => client.getRuntimeVersion();
    const result = client.registry
        .createType(
            '{"weight":{"refTime":"Compact<u64>","proofSize":"Compact<u64>"},"class":"u8","partialFee":"u128"}',
            { weight: { refTime: 1, proofSize: 1 }, class: 0, partialFee: 1234567890123456789n }
        )
        .toHex();
    const calls: unknown[][] = [];
    client.call = async (...args: unknown[]) => {
        calls.push(args);
        return args[0] === 'state_call' ? result : payload.blockHash;
    };
    const prepare = jest.spyOn(client, 'prepareLedgerTransaction');
    const current = jest.spyOn(client, 'assertLedgerPayloadCurrent');
    const probe = jest.spyOn(client, 'buildFeeProbePayload');
    expect(await client.estimateFeeRao(payload.address, {} as never, 'ledger')).toBe(
        1234567890123456789n
    );
    expect(prepare).not.toHaveBeenCalled();
    expect(client.runtimeMetadata).not.toHaveBeenCalled();
    // A fee is no signature: priced as a standard one is (measured equal), no device check.
    expect(current).not.toHaveBeenCalled();
    expect(client.getBlockInfo).not.toHaveBeenCalled();
    expect(client.ledgerMetadata).toBeNull();
    // The digest is absent from extrinsic bytes. Compare the complete query argument
    // with a real mode1 shape, including ed25519 discriminant and LE length suffix.
    const built = (await probe.mock.results[0].value) as { payload: TransactionPayload };
    expect(built.payload.era).not.toBe('0x00');
    // Which block the era is anchored at, and the genesis named, never change the probe's length
    // — the one thing in it the fee reads.
    const lengthOf = (patch: Partial<TransactionPayload>) =>
        client.buildProbeExtrinsic(payload.address, { ...built.payload, ...patch }, 'ledger')
            .length;
    expect(lengthOf({ era: client.calculateMortalEra(9_000_000, 64) })).toBe(lengthOf({}));
    expect(lengthOf({ blockHash: `0x${'77'.repeat(32)}` })).toBe(lengthOf({}));
    const expected = client.buildProbeExtrinsic(payload.address, {
        ...built.payload,
        mode: 1,
        metadataHash: '0x' + 'ab'.repeat(32),
    });
    const bytes = Buffer.from(expected);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(bytes.length);
    expect(calls.find(([rpc]) => rpc === 'state_call')).toEqual([
        'state_call',
        [
            'TransactionPaymentApi_query_info',
            '0x' + Buffer.concat([bytes, length]).toString('hex'),
            // At the block whose runtime encoded it.
            payload.blockHash,
        ],
    ]);
});

it.each(['genesis', 'connection', 'runtime'])(
    'drops a fee answered after its %s changed during the quote',
    async change => {
        const client = fixture();
        client.ensureMetadataLoaded = async () => ({
            signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
        });
        client.getAccountNonce = async () => 0;
        client.getRouteCodec = async () => ({ encodeHex: () => payload.method });
        client.getBlockNumberForHash = async () => 64;
        client.runtimeAtBlock = async () => client.getRuntimeVersion();
        const answer = client.registry
            .createType(
                '{"weight":{"refTime":"Compact<u64>","proofSize":"Compact<u64>"},"class":"u8","partialFee":"u128"}',
                { weight: { refTime: 1, proofSize: 1 }, class: 0, partialFee: 5n }
            )
            .toHex();
        client.call = async (rpc: string) => {
            if (rpc !== 'state_call') return payload.blockHash;
            if (change === 'genesis') client.verifiedGenesisHash = '0x' + '44'.repeat(32);
            if (change === 'connection') client.connectionGeneration++;
            if (change === 'runtime') {
                // The node now pushes another runtime, its head stream alive.
                client.finalizedHead = {
                    hash: payload.blockHash,
                    number: 64,
                    at: Date.now(),
                    generation: client.connectionGeneration,
                };
                client.runtimePushed = {
                    specVersion: 2,
                    transactionVersion: 1,
                    generation: client.connectionGeneration,
                };
            }
            return answer;
        };
        expect(await client.estimateFeeRao(payload.address, {} as never, 'ledger')).toBeNull();
    }
);

it.each([
    ['anchor', 'era'],
    ['anchor', 'runtime'],
    ['canonical', 'era'],
    ['canonical', 'runtime'],
])('rejects %s checkpoint wait followed by %s drift', async (checkpoint, change) => {
    const client = fixture();
    let head = 64;
    let specVersion = 1;
    let release!: () => void;
    const held = new Promise<void>(resolve => {
        release = resolve;
    });
    client.getBlockNumberForHash = async () => {
        if (checkpoint === 'anchor') await held;
        return 64;
    };
    client.call = async () => {
        if (checkpoint === 'canonical') await held;
        return payload.blockHash;
    };
    client.getBlockInfo.mockImplementation(async () => ({ blockNumber: head }));
    client.getRuntimeVersion = async () => ({
        specName: 'node-subtensor',
        specVersion,
        transactionVersion: 1,
    });
    const work = client.assertLedgerPayloadCurrent(payload);
    // The checkpoint is still in flight while the live state advances. Returning
    // the head/runtime captured before this delay would authorize a stale payload.
    if (change === 'era') head = 128;
    else specVersion = 2;
    release();
    await expect(work).rejects.toThrow(change === 'era' ? 'era expired' : 'runtime changed');
});
