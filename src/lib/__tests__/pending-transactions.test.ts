import {
    PENDING_TX_BLOCK_WINDOW,
    isPendingTransactionExpired,
    followsSignedEra,
    lastLandingBlock,
    isPendingRoute,
    parsePendingTransactions,
    pendingTransactionsKey,
    shownUnder,
    verdictLayersOfEntry,
    type PendingTransaction,
} from '../pending-transactions';
import { captureNetworkCacheScope } from '../network-cache-scope';

const entry = (overrides: Partial<PendingTransaction> = {}): PendingTransaction => ({
    id: 'hash-1',
    kind: 'swap',
    address: '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj',
    extrinsicHash: '0xhash',
    blockNumberAtSubmit: 1000,
    summary: {
        operation: 'stake',
        sourceLabel: 'TAO',
        destLabel: 'Root',
        amountRao: '1000000000',
        outputRao: '1000000000',
    },
    submittedAt: 1,
    ...overrides,
});

describe('parsePendingTransactions', () => {
    it('reads a well-formed journal', () => {
        expect(parsePendingTransactions([entry()])).toHaveLength(1);
    });

    it('drops entries that are not usable rather than throwing at start-up', () => {
        const stored = [
            entry(),
            null,
            'nonsense',
            { ...entry(), extrinsicHash: undefined },
            { ...entry(), blockNumberAtSubmit: 'soon' },
            { ...entry(), kind: 'stake' },
        ];
        expect(parsePendingTransactions(stored)).toHaveLength(1);
    });

    it('reads a transfer as well as a swap', () => {
        expect(parsePendingTransactions([entry({ kind: 'send' })])).toEqual([
            entry({ kind: 'send' }),
        ]);
    });

    it('keeps a basket buy across a restart, and drops a kind it does not know', () => {
        expect(parsePendingTransactions([entry({ kind: 'basket' })])).toEqual([
            entry({ kind: 'basket' }),
        ]);
        expect(
            parsePendingTransactions([{ ...entry(), kind: 'mystery' } as unknown as object])
        ).toEqual([]);
    });

    it('keeps a lock and its exact alpha amount across a journal restart', () => {
        const lock = entry({
            kind: 'lock',
            summary: {
                operation: 'lock stake',
                sourceLabel: 'Main',
                destLabel: 'Chutes',
                amountRao: '18446744073709551615',
                amountUnit: 'α',
                outputRao: null,
            },
        });
        expect(parsePendingTransactions(JSON.parse(JSON.stringify([lock])))).toEqual([lock]);
    });

    it('treats anything that is not a list as an empty journal', () => {
        expect(parsePendingTransactions(null)).toEqual([]);
        expect(parsePendingTransactions({})).toEqual([]);
        expect(parsePendingTransactions(undefined)).toEqual([]);
    });
});

describe('isPendingTransactionExpired', () => {
    it('is not expired inside the mortal window', () => {
        expect(isPendingTransactionExpired(entry(), 1000)).toBe(false);
        expect(isPendingTransactionExpired(entry(), 1000 + PENDING_TX_BLOCK_WINDOW)).toBe(false);
    });

    it('expires once the window and its margin have passed', () => {
        expect(isPendingTransactionExpired(entry(), 1000 + PENDING_TX_BLOCK_WINDOW + 100)).toBe(
            true
        );
    });
});

describe('pendingTransactionsKey', () => {
    it('is scoped so one network cannot surface another network transactions', () => {
        const scope = captureNetworkCacheScope();
        const key = pendingTransactionsKey(scope);
        expect(key).toContain('pending-tx');
        expect(key).not.toBe('pending-tx:v1');
    });
});

/**
 * An encrypted swap settles in a couple of minutes; a plain one has sixteen. Keeping both
 * open for the longer window would re-scan for something that cannot appear, and delay
 * the bad news by the difference.
 */
describe('how long an entry stays open', () => {
    const base = {
        id: 'a',
        kind: 'swap' as const,
        address: 'account',
        extrinsicHash: '0xtrade',
        blockNumberAtSubmit: 1000,
        submittedAt: 0,
        summary: {
            operation: 'buy',
            sourceLabel: 'TAO',
            destLabel: 'SN7',
            amountRao: '1',
            outputRao: null,
        },
    };

    it('gives a plain swap its full mortal era', () => {
        expect(isPendingTransactionExpired(base, 1000 + 80)).toBe(false);
        expect(isPendingTransactionExpired(base, 1000 + 81)).toBe(true);
    });

    it('closes an encrypted swap as soon as its courier is dead', () => {
        const shielded = { ...base, wrapperHash: '0xcourier' };
        expect(isPendingTransactionExpired(shielded, 1000 + 13)).toBe(false);
        expect(isPendingTransactionExpired(shielded, 1000 + 14)).toBe(true);
        // Well before the plain window, which is the whole point.
        expect(isPendingTransactionExpired(shielded, 1000 + 20)).toBe(true);
        expect(isPendingTransactionExpired(base, 1000 + 20)).toBe(false);
    });

    it('retains legacy external swaps without guessing their signed era', () => {
        // Older entries carry no signed bounds. A short courier window cannot establish
        // their inner expiry, even if the payload was built long before approval.
        const relayed = { ...base, shielded: true };
        expect(isPendingTransactionExpired(relayed, 1000 + 13)).toBe(false);
        expect(isPendingTransactionExpired(relayed, 1000 + 14)).toBe(false);
        expect(isPendingTransactionExpired(relayed, 100_000)).toBe(false);
    });

    it('keeps reading entries written before encrypted swaps existed', () => {
        const { wrapperHash, ...withoutField } = { ...base, wrapperHash: undefined };
        expect(parsePendingTransactions([withoutField])).toEqual([withoutField]);
    });

    it('drops an entry whose courier hash is not a hash', () => {
        expect(parsePendingTransactions([{ ...base, wrapperHash: 7 }])).toEqual([]);
    });
});

describe('Send signed-era expiry', () => {
    const send = entry({
        kind: 'send',
        blockNumberAtSubmit: 1030,
        signedValidity: { version: 1, firstValidBlock: 1000, lastValidBlock: 1063 },
    });
    it('uses inclusive signed bounds instead of a window after publication', () => {
        expect(isPendingTransactionExpired(send, 1063)).toBe(false);
        expect(isPendingTransactionExpired(send, 1064)).toBe(true);
    });
    it('never invents a negative verdict from missing or corrupt signed bounds', () => {
        expect(isPendingTransactionExpired({ ...send, signedValidity: undefined }, 99999)).toBe(
            false
        );
        expect(
            isPendingTransactionExpired(
                {
                    ...send,
                    signedValidity: { version: 1, firstValidBlock: 1000, lastValidBlock: 999 },
                },
                99999
            )
        ).toBe(false);
    });
});

describe('a routed entry keeps the window its own signature set', () => {
    const validity = { version: 1 as const, firstValidBlock: 1000, lastValidBlock: 1063 };
    const routed = entry({
        signedValidity: validity,
        route: { v: 1, target: '0xt', leaf: '0xl', hops: 1, stage: 'submit', layers: ['proxy'] },
    });

    it('is open to its last valid block and expired just after, whatever the default margin', () => {
        expect(isPendingTransactionExpired(routed, 1063)).toBe(false);
        expect(isPendingTransactionExpired(routed, 1064)).toBe(true);
        // Without a route or a signed era, a swap would still be inside its default window.
        expect(
            isPendingTransactionExpired(
                { ...routed, route: undefined, signedValidity: undefined },
                1064
            )
        ).toBe(false);
    });

    it('a plain swap written before it was sent lives by the era it was signed with', () => {
        const plain = { ...routed, route: undefined };
        expect(lastLandingBlock(plain)).toBe(1063);
        expect(isPendingTransactionExpired(plain, 1063)).toBe(false);
        expect(isPendingTransactionExpired(plain, 1064)).toBe(true);
        expect(followsSignedEra(plain)).toBe(true);
        // Never by its first valid block plus a guess: the scan starts where the era does.
        expect(followsSignedEra({ ...plain, signedValidity: undefined })).toBe(false);
    });

    it('with its own verdict layers, keeps its whole signed era as a routed entry does', () => {
        const own = { ...routed, route: undefined, verdictLayers: ['proxy' as const] };
        expect(isPendingTransactionExpired(own, 1063)).toBe(false);
        expect(isPendingTransactionExpired(own, 1064)).toBe(true);
    });

    it('is judged by its route’s layers, or by its own; any it cannot read are none', () => {
        expect(verdictLayersOfEntry(routed)).toEqual(['proxy']);
        expect(verdictLayersOfEntry({ verdictLayers: ['proxy'] })).toEqual(['proxy']);
        expect(
            verdictLayersOfEntry({ verdictLayers: ['proxy', 'teleport' as never] })
        ).toBeUndefined();
        expect(verdictLayersOfEntry({ verdictLayers: [] })).toBeUndefined();
        expect(verdictLayersOfEntry({})).toBeUndefined();
    });

    it('is shown under the account it acts for; the leaf keeps its booking', () => {
        const target = `0x${'11'.repeat(32)}`;
        const signed = entry({
            signedValidity: validity,
            address: '5Leaf',
            route: { v: 1, target, leaf: '0xl', hops: 1, stage: 'submit', layers: ['proxy'] },
        });
        expect(shownUnder(signed)).toBe('5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd');
        expect(shownUnder({ ...signed, route: undefined })).toBe('5Leaf');
        // A route this build cannot read is shown as it was booked.
        expect(shownUnder({ ...signed, route: { ...signed.route!, v: 2 } as never })).toBe('5Leaf');
    });

    it('reads a verdict only from a route it can read; any other entry is kept, not judged', () => {
        expect(isPendingRoute(routed.route)).toBe(true);
        const broken = [
            null,
            { ...routed.route, v: 2 },
            { ...routed.route, hops: 0 },
            { ...routed.route, stage: 'approve' },
            { ...routed.route, layers: [] },
            { ...routed.route, layers: ['proxy', 'batch_all'] },
            { ...routed.route, layers: undefined },
        ];
        for (const route of broken) {
            expect(isPendingRoute(route)).toBe(false);
            // A later build's entry rides through this build's writes.
            expect(parsePendingTransactions([{ ...routed, route }])).toHaveLength(1);
        }
    });
});
