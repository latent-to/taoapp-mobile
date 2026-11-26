import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { Binary, decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { readAccountProxyState } from '../proxy-account-state';
import type { PinnedStateReader, PublicKeyHex } from '../proxy-relations';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { key, ss58 } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const metadata = subtensorMetadata479();
const storage = createSubtensorStorageCodec(metadata);
const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));

const REAL = key('state real');
const OTHER_REAL = key('state other real');
const A = key('state delegate a');
const B = key('state delegate b');
const C = key('state delegate c');

function readerOf(
    delegates: PublicKeyHex[],
    announcements: Record<PublicKeyHex, PublicKeyHex[]>
): PinnedStateReader {
    const values = new Map<string, string>();
    values.set(
        storage.key('Proxy', 'Proxies', ss58(REAL)),
        builder.buildStorage('Proxy', 'Proxies').value.enc([
            delegates.map(delegate => ({
                delegate: ss58(delegate),
                proxy_type: { type: 'Any', value: undefined },
                delay: 0,
            })),
            93_000_000n,
        ]) as unknown as string
    );
    for (const [delegate, reals] of Object.entries(announcements)) {
        values.set(
            storage.key('Proxy', 'Announcements', ss58(delegate)),
            builder.buildStorage('Proxy', 'Announcements').value.enc([
                reals.map((real, at) => ({
                    real: ss58(real),
                    call_hash: Binary.fromHex(`0x${String(at + 1).padStart(64, '0')}`),
                    height: 10,
                })),
                5_000_000n,
            ]) as unknown as string
        );
    }
    return {
        genesisHash: `0x${'2f'.repeat(32)}`,
        blockHash: `0x${'cd'.repeat(32)}`,
        blockNumber: 1_000,
        specVersion: 479,
        storage,
        getStorageBatch: async keys =>
            new Map(keys.map(entry => [entry, values.get(entry) ?? null])),
        getKeysPaged: async () => [],
    };
}

const chain = {
    getFinalizedBlockHash: jest.fn(),
    pinnedStateReader: jest.fn(),
    getProxyFilterTable: jest.fn(async () => null),
};

describe("an account's proxy picture", () => {
    it('counts the announcements open against it by the delegate that made them', async () => {
        const reader = readerOf([A, B, C], {
            [A]: [REAL, OTHER_REAL, REAL],
            [B]: [OTHER_REAL],
        });
        const state = await readAccountProxyState(chain as never, ss58(REAL), reader);
        expect(state.openAnnouncements).toBe(2);
        expect([...state.openAnnouncementsBy]).toEqual([[A, 2]]);
        // Each one too, as the chain holds it: what a refusal links to.
        expect(state.announcementsOpen).toEqual([
            { delegate: A, callHash: `0x${'1'.padStart(64, '0')}`, height: 10 },
            { delegate: A, callHash: `0x${'3'.padStart(64, '0')}`, height: 10 },
        ]);
    });
});
