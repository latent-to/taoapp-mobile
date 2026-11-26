import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { publicKeyOf, type PinnedStateReader, type PublicKeyHex } from '../proxy-relations';
import { deriveMultisigAddress } from '../wallet-recovery';
import { collectRouteSnapshot } from '../route-snapshot';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { key, ss58 } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const metadata = subtensorMetadata479();
const storage = createSubtensorStorageCodec(metadata);
const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));
const proxiesValue = builder.buildStorage('Proxy', 'Proxies').value;

const TARGET = key('target');
const A = key('a');
const B = key('b');
const C = key('c');
const D = key('d');
const SIGNER = key('signer');

/** A chain where each real lists its delegates (all Any, delay 0). */
function chainReader(graph: Record<PublicKeyHex, PublicKeyHex[]>, consents: string[] = []) {
    const values = new Map<string, string>();
    for (const [real, delegates] of Object.entries(graph)) {
        values.set(
            storage.key('Proxy', 'Proxies', ss58(real)),
            proxiesValue.enc([
                delegates.map(delegate => ({
                    delegate: ss58(delegate),
                    proxy_type: { type: 'Any', value: undefined },
                    delay: 0,
                })),
                60_000_000n + 33_000_000n * BigInt(delegates.length),
            ]) as unknown as string
        );
    }
    for (const pair of consents) {
        const [real, delegate] = pair.split(':');
        values.set(storage.key('Proxy', 'RealPaysFeeConsentV1', ss58(real), ss58(delegate)), '0x');
    }
    const asked: string[][] = [];
    const reader: PinnedStateReader = {
        genesisHash: `0x${'2f'.repeat(32)}`,
        blockHash: `0x${'cd'.repeat(32)}`,
        specVersion: 479,
        blockNumber: 9_000_000,
        storage,
        getStorageBatch: async keys => {
            asked.push([...keys]);
            return new Map(keys.map(entry => [entry, values.get(entry) ?? null]));
        },
        getKeysPaged: async () => [],
    };
    return { reader, asked };
}

describe('collectRouteSnapshot: the chain around one account, on one block', () => {
    it('walks proxies hop by hop and reads announcements, consents and guards for all it met', async () => {
        const { reader } = chainReader({ [TARGET]: [A], [A]: [B], [B]: [C] }, [`${TARGET}:${A}`]);
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
        });
        expect(snapshot.blockHash).toBe(reader.blockHash);
        // C sits three hops out: read too, since a delegate of C would be the fourth hop.
        expect([...snapshot.proxies.keys()].sort()).toEqual([TARGET, A, B, C].sort());
        expect(snapshot.proxies.get(C)!.relations).toEqual([]);
        expect(snapshot.proxies.get(TARGET)!.relations).toEqual([
            { delegate: A, proxyType: 'Any', delay: 0 },
        ]);
        expect([...snapshot.consents]).toEqual([
            [`${TARGET}:${A}`, true],
            [`${A}:${B}`, false],
            [`${B}:${C}`, false],
        ]);
        expect(snapshot).toMatchObject({ target: TARGET, specVersion: 479, maxHops: 4 });
        expect([...snapshot.guards.coldkeySwap.keys()].sort()).toEqual([TARGET, A, B, C].sort());
        expect(snapshot.truncated).toBe(false);
    });

    it('reaches multisig signatories from the definitions held, and walks on from them', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([SIGNER, A], 2));
        const { reader } = chainReader({ [SIGNER]: [D] });
        const snapshot = await collectRouteSnapshot(reader, {
            target: multisig,
            multisigs: new Map([[multisig, { signatories: [SIGNER, A], threshold: 2 }]]),
        });
        expect([...snapshot.guards.coldkeySwap.keys()].sort()).toEqual(
            [multisig, SIGNER, A, D].sort()
        );
        expect(snapshot.proxies.get(SIGNER)!.relations[0].delegate).toBe(D);
    });

    it('reads no further than the hop cap: accounts four hops out are listed, not read', async () => {
        const chain = [TARGET, key('1'), key('2'), key('3'), key('4'), key('5')];
        const graph = Object.fromEntries(
            chain.slice(0, -1).map((real, at) => [real, [chain[at + 1]]])
        );
        const { reader } = chainReader(graph);
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
        });
        expect([...snapshot.proxies.keys()]).toEqual(chain.slice(0, 4));
        expect(snapshot.guards.coldkeySwap.has(chain[4])).toBe(true);
        expect(snapshot.guards.coldkeySwap.has(chain[5])).toBe(false);
        const capped = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            maxHops: 9,
        });
        expect(capped.proxies.size).toBe(4);
    });

    it('stops at its node budget and says so', async () => {
        const fan = Array.from({ length: 10 }, (_, at) => key(`fan ${at}`));
        const { reader } = chainReader({ [TARGET]: fan });
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            nodeBudget: 4,
        });
        expect(snapshot.truncated).toBe(true);
        expect(snapshot.guards.coldkeySwap.size).toBe(4);
        const whole = await collectRouteSnapshot(reader, { target: TARGET, multisigs: new Map() });
        expect(whole.truncated).toBe(false);
    });

    it('a cycle is read once per account', async () => {
        const { reader, asked } = chainReader({ [TARGET]: [A], [A]: [TARGET, B], [B]: [A] });
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
        });
        expect([...snapshot.proxies.keys()].sort()).toEqual([TARGET, A, B].sort());
        const proxyReads = asked
            .flat()
            .filter(entry => entry.startsWith(storage.key('Proxy', 'Proxies').slice(0, 66)));
        expect(new Set(proxyReads).size).toBe(proxyReads.length);
        expect(proxyReads).toHaveLength(3);
    });
});

describe('collectRouteSnapshot: definitions are checked before they are walked', () => {
    it('a definition that does not derive to the account reaches nobody', async () => {
        const { reader } = chainReader({});
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map([[TARGET, { signatories: [A, B], threshold: 2 }]]),
        });
        expect([...snapshot.guards.coldkeySwap.keys()]).toEqual([TARGET]);
    });

    it('signatories in any spelling are read under their public key', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([SIGNER, A], 2));
        const { reader } = chainReader({ [SIGNER]: [D] });
        const snapshot = await collectRouteSnapshot(reader, {
            target: multisig.toUpperCase().replace('0X', '0x'),
            multisigs: new Map([
                [
                    multisig,
                    {
                        signatories: [ss58(SIGNER), A.toUpperCase().replace('0X', '0x')],
                        threshold: 2,
                    },
                ],
            ]),
        });
        expect(snapshot.target).toBe(multisig);
        expect(snapshot.proxies.get(SIGNER)!.relations[0].delegate).toBe(D);
    });
});

describe('collectRouteSnapshot: bound to its chain and its budget (doubt review, cycle 2)', () => {
    it('records the chain it read, and reads nothing for a delegate past its budget', async () => {
        const fan = Array.from({ length: 6 }, (_, at) => key(`budget ${at}`));
        const { reader, asked } = chainReader({ [TARGET]: fan });
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            nodeBudget: 3,
        });
        expect(snapshot.genesisHash).toBe(reader.genesisHash);
        expect(snapshot.truncated).toBe(true);
        const kept = [...snapshot.guards.coldkeySwap.keys()];
        expect(kept).toHaveLength(3);
        expect([...snapshot.consents.keys()].every(id => kept.includes(id.split(':')[1]))).toBe(
            true
        );
        expect([...snapshot.announcements.keys()].every(account => kept.includes(account))).toBe(
            true
        );
        const announcementPrefix = storage.key('Proxy', 'Announcements').slice(0, 66);
        // The two delegates within the budget, and the target's own as a delegate.
        expect(asked.flat().filter(entry => entry.startsWith(announcementPrefix))).toHaveLength(3);
    });

    it('reads a real’s list beside the walk when asked, never walking it', async () => {
        const { reader } = chainReader({ [TARGET]: [A], [D]: [B] });
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            alsoProxiesOf: [ss58(D)],
        });
        expect(snapshot.proxies.get(D)!.relations).toEqual([
            { delegate: B, proxyType: 'Any', delay: 0 },
        ]);
        // Read, not walked: D's delegate is no account of the snapshot.
        expect(snapshot.guards.coldkeySwap.has(B)).toBe(false);
        expect(snapshot.announcements.has(TARGET)).toBe(true);
        // D's own guards are read: an announcement for it is judged by them, never "unknown".
        expect(snapshot.guards.coldkeySwap.get(D)).toBe('none');
    });

    it('reads the fee consents of the call’s own proxies, one pair each', async () => {
        const E = key('nested real');
        const { reader, asked } = chainReader({ [TARGET]: [A] }, [`${D}:${TARGET}`]);
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            alsoProxiesOf: [ss58(D), ss58(E)],
            alsoConsentsOf: [
                { real: ss58(D), delegate: ss58(TARGET) },
                { real: ss58(E), delegate: ss58(D) },
            ],
        });
        // They continue the route's proxy chain for its fee (spec 482): read, never unknown.
        expect(snapshot.consents.get(`${D}:${TARGET}`)).toBe(true);
        expect(snapshot.consents.get(`${E}:${D}`)).toBe(false);
        // Only the pairs the call dispatches: no real against every other.
        expect(snapshot.consents.has(`${E}:${TARGET}`)).toBe(false);
        const consentPrefix = storage.key('Proxy', 'RealPaysFeeConsentV1').slice(0, 66);
        expect(asked.flat().filter(entry => entry.startsWith(consentPrefix))).toHaveLength(3);
    });

    it('reads the announcements of a delegate beside the walk: one announcing in the call, one a third key runs', async () => {
        const { reader } = chainReader({ [TARGET]: [A] });
        const snapshot = await collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            alsoAnnouncementsOf: [ss58(D)],
        });
        // Read, so its list is judged, never "unknown".
        expect(snapshot.announcements.has(D)).toBe(true);
        expect(snapshot.announcements.has(TARGET)).toBe(true);
    });

    it('walks before it is told which lists to read beside it', async () => {
        const { reader, asked } = chainReader({ [TARGET]: [A], [D]: [B] });
        let name: (accounts: readonly string[]) => void = () => undefined;
        const named = new Promise<readonly string[]>(resolve => (name = resolve));
        const collecting = collectRouteSnapshot(reader, {
            target: TARGET,
            multisigs: new Map(),
            alsoProxiesOf: named,
        });
        await new Promise(resolve => setImmediate(resolve));
        // The walk has begun on the target's own list while the names are still unknown.
        expect(asked.length).toBeGreaterThan(0);
        name([ss58(D)]);
        const snapshot = await collecting;
        expect(snapshot.proxies.get(D)!.relations).toEqual([
            { delegate: B, proxyType: 'Any', delay: 0 },
        ]);
    });

    it('a definition that can never reach its threshold is not walked', async () => {
        const multisig = publicKeyOf(deriveMultisigAddress([SIGNER, A], 3));
        const { reader } = chainReader({});
        const snapshot = await collectRouteSnapshot(reader, {
            target: multisig,
            multisigs: new Map([[multisig, { signatories: [SIGNER, A], threshold: 3 }]]),
        });
        expect([...snapshot.guards.coldkeySwap.keys()]).toEqual([multisig]);
    });
});
