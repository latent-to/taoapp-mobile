import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { hexToU8a } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import type { PinnedStateReader, PublicKeyHex } from '../proxy-relations';
import { scanForProxies, ScanCancelledError } from '../proxy-scan';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { key } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const metadata = subtensorMetadata479();
const storage = createSubtensorStorageCodec(metadata);
const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));
const ss58 = (publicKey: PublicKeyHex) => encodeAddress(hexToU8a(publicKey), 42);

const PHONE = key('scan phone');
const MULTISIG = key('scan multisig');
const A = key('scan a');
const B = key('scan b');
const C = key('scan c');
const STRANGER = key('scan stranger');

/** A chain whose proxy lists are these, and a reader over it that counts its pages. */
function readerOf(lists: Record<PublicKeyHex, { delegate: PublicKeyHex; type: string }[]>) {
    const values = new Map<string, string>();
    for (const [real, relations] of Object.entries(lists)) {
        values.set(
            storage.key('Proxy', 'Proxies', ss58(real)),
            builder.buildStorage('Proxy', 'Proxies').value.enc([
                relations.map(relation => ({
                    delegate: ss58(relation.delegate),
                    proxy_type: { type: relation.type, value: undefined },
                    delay: 0,
                })),
                93_000_000n,
            ]) as unknown as string
        );
    }
    const pages: string[] = [];
    const reader: PinnedStateReader = {
        genesisHash: `0x${'2f'.repeat(32)}`,
        blockHash: `0x${'ab'.repeat(32)}`,
        specVersion: 479,
        blockNumber: 9_000_000,
        storage,
        getStorageBatch: async keys =>
            new Map(keys.map(entry => [entry, values.get(entry) ?? null])),
        getKeysPaged: async (prefix, count, start) => {
            pages.push(start);
            return [...values.keys()]
                .filter(entry => entry.startsWith(prefix) && entry > start)
                .sort()
                .slice(0, count);
        },
    };
    return { reader, pages };
}

const ALL = () => true;

const chain = {
    [A]: [{ delegate: PHONE, type: 'Staking' }],
    [B]: [{ delegate: A, type: 'Any' }],
    [C]: [{ delegate: MULTISIG, type: 'NonTransfer' }],
    [STRANGER]: [{ delegate: key('elsewhere'), type: 'Any' }],
};

describe('find my proxies: one pass over every proxy list', () => {
    it('offers what this device can act for, nearest first, through its keys and multisigs', async () => {
        const { reader, pages } = readerOf(chain);
        const result = await scanForProxies(reader, {
            from: [PHONE, MULTISIG],
            usable: ALL,
            pageSize: 2,
        });
        expect(result.complete).toBe(true);
        expect(result.blockHash).toBe(reader.blockHash);
        expect(result.offers.map(offer => [offer.real, offer.hops, offer.via.proxyType])).toEqual(
            expect.arrayContaining([
                [A, 1, 'Staking'],
                [C, 1, 'NonTransfer'],
                [B, 2, 'Any'],
            ])
        );
        expect(result.offers).toHaveLength(3);
        // Four lists, two to a page: three pages, the last one short.
        expect(pages).toHaveLength(3);
    });

    it('says how far it got, and stops between pages when asked', async () => {
        const { reader } = readerOf(chain);
        const progress: number[] = [];
        const controller = new AbortController();
        await expect(
            scanForProxies(reader, {
                from: [PHONE],
                usable: ALL,
                pageSize: 1,
                signal: controller.signal,
                onProgress: ({ accounts }) => {
                    progress.push(accounts);
                    if (accounts === 2) controller.abort();
                },
            })
        ).rejects.toBeInstanceOf(ScanCancelledError);
        expect(progress).toEqual([1, 2]);
    });

    it('a search stopped before it began reads nothing', async () => {
        const { reader, pages } = readerOf(chain);
        const controller = new AbortController();
        controller.abort();
        await expect(
            scanForProxies(reader, { from: [PHONE], usable: ALL, signal: controller.signal })
        ).rejects.toBeInstanceOf(ScanCancelledError);
        expect(pages).toEqual([]);
    });

    it('a page budget that runs out says the list may be incomplete', async () => {
        const { reader } = readerOf(chain);
        const result = await scanForProxies(reader, {
            from: [PHONE],
            usable: ALL,
            pageSize: 1,
            maxPages: 2,
        });
        expect(result.complete).toBe(false);
    });

    it('an account reached twice is offered once, at the nearer depth; own keys never', async () => {
        const { reader } = readerOf({
            [A]: [{ delegate: PHONE, type: 'Staking' }],
            [B]: [
                { delegate: A, type: 'Any' },
                { delegate: PHONE, type: 'Transfer' },
            ],
            [PHONE]: [{ delegate: B, type: 'Any' }],
        });
        const { offers } = await scanForProxies(reader, { from: [PHONE], usable: ALL });
        expect(offers.map(offer => [offer.real, offer.hops])).toEqual(
            expect.arrayContaining([
                [A, 1],
                [B, 1],
            ])
        );
        expect(offers).toHaveLength(2);
    });

    it('a relation of a type that allows nothing is never offered, nor walked through', async () => {
        const { reader } = readerOf(chain);
        const { offers } = await scanForProxies(reader, {
            from: [PHONE, MULTISIG],
            usable: type => type !== 'Staking',
        });
        // A is reached only through Staking, and B only through A.
        expect(offers.map(offer => offer.real)).toEqual([C]);
    });

    it('asks for the next page while this page’s lists are read', async () => {
        const { reader } = readerOf(chain);
        const order: string[] = [];
        const piped: PinnedStateReader = {
            ...reader,
            getKeysPaged: async (prefix, count, start) => {
                order.push('keys');
                return reader.getKeysPaged(prefix, count, start);
            },
            getStorageBatch: async keys => {
                order.push('lists');
                // Held a moment: the next page's keys are asked for before it answers.
                await new Promise(resolve => setTimeout(resolve, 5));
                return reader.getStorageBatch(keys);
            },
        };
        const sequential = await scanForProxies(reader, {
            from: [PHONE, MULTISIG],
            usable: ALL,
            pageSize: 2,
        });
        const result = await scanForProxies(piped, {
            from: [PHONE, MULTISIG],
            usable: ALL,
            pageSize: 2,
        });
        expect(result).toEqual(sequential);
        expect(order.slice(0, 3)).toEqual(['keys', 'keys', 'lists']);
    });

    it('a reader that fails mid-way fails the scan: nothing half-read is offered', async () => {
        const { reader } = readerOf(chain);
        let calls = 0;
        const failing = {
            ...reader,
            getKeysPaged: async (prefix: string, count: number, start: string) => {
                if (++calls === 2) throw new Error('WebSocket connection lost');
                return reader.getKeysPaged(prefix, count, start);
            },
        };
        await expect(
            scanForProxies(failing, { from: [PHONE], usable: ALL, pageSize: 1 })
        ).rejects.toThrow('connection lost');
    });
});
