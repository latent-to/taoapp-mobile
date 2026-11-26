/**
 * Whether an account has a transaction whose outcome is not known yet: the routed hold's own
 * rule (`routedEntryHolds`, pinned against the predicate it was lifted from), asked of any
 * signature (`accountBusy`).
 */
let mockStored: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStored[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStored[key] ?? null),
        removeItem: jest.fn(async (key: string) => {
            delete mockStored[key];
        }),
    },
}));

jest.mock('../network-cache-scope', () => ({
    ...jest.requireActual('../network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: 'genesis', generation: 0 }),
    genesisCacheKey: (_scope: unknown, ...parts: unknown[]) => parts.join(':'),
}));

import { encodeAddress } from '@polkadot/util-crypto';
import { publicKeyOf } from '../proxy-relations';
import {
    AccountSettlingError,
    SignatureCheckFailedError,
    appendPendingTransaction,
    blocksUntilAccountSettles,
    isPendingRoute,
    isPendingTransactionExpired,
    lastLandingBlock,
    ownEntryHolds,
    reserveNonce,
    routedEntryHolds,
    type PendingTransaction,
} from '../pending-transactions';
import { accountBusy, assertAccountFree } from '../routed-signing';

const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const TARGET = address(1);
const LEAF = address(2);
const OTHER = address(3);
const RELAY = address(4);

function entry(
    from: string,
    options: { route?: string | null; bounded?: boolean; submitAt?: number } = {}
): PendingTransaction {
    const submitAt = options.submitAt ?? 100;
    return {
        id: `${from}:${options.route ?? 'own'}:${submitAt}:${options.bounded ?? true}`,
        kind: 'send',
        address: from,
        extrinsicHash: '0xabc',
        blockNumberAtSubmit: submitAt,
        submittedAt: 0,
        summary: {
            operation: 'Send',
            sourceLabel: 'a',
            destLabel: 'b',
            amountRao: '1',
            outputRao: null,
        },
        ...(options.bounded === false
            ? {}
            : {
                  signedValidity: {
                      version: 1,
                      firstValidBlock: submitAt,
                      lastValidBlock: submitAt + 63,
                  },
              }),
        ...(options.route
            ? {
                  route: {
                      v: 1,
                      target: options.route,
                      leaf: from,
                      hops: 1,
                      stage: 'submit',
                      layers: ['proxy'],
                  },
              }
            : {}),
    } as PendingTransaction;
}

/** The predicate as it stood inline in `holdRoutedStage`, frozen. */
function frozenHold(
    entries: readonly PendingTransaction[],
    head: number,
    leafKey: string,
    targetKey: string
): boolean {
    const sameKey = (value: string, key: string) => {
        try {
            return publicKeyOf(value) === key;
        } catch {
            return false;
        }
    };
    return entries.some(
        item =>
            ((isPendingRoute(item.route) &&
                (sameKey(item.address, leafKey) || sameKey(item.route.target, targetKey))) ||
                (sameKey(item.address, targetKey) && lastLandingBlock(item) !== null)) &&
            !isPendingTransactionExpired(item, head)
    );
}

const chainAt = (head: number, nonce = 7) => ({
    accountNonce: jest.fn(async () => nonce),
    headBlockNumber: jest.fn(async () => head),
});

beforeEach(() => {
    mockStored = {};
});

describe('routedEntryHolds', () => {
    it('is the predicate holdRoutedStage held inline, over every shape of entry', () => {
        const signers = [TARGET, LEAF, OTHER, 'not-an-address'];
        const routes = [null, TARGET, OTHER, 'not-an-address'];
        const leafKey = publicKeyOf(LEAF);
        const targetKey = publicKeyOf(TARGET);
        for (const from of signers) {
            for (const route of routes) {
                for (const bounded of [true, false]) {
                    for (const head of [120, 200]) {
                        const entries = [entry(from, { route, bounded })];
                        expect(routedEntryHolds(entries, head, leafKey, targetKey)).toBe(
                            frozenHold(entries, head, leafKey, targetKey)
                        );
                    }
                }
            }
        }
    });

    it('holds an own entry only while it is bounded and can still land', () => {
        const key = publicKeyOf(TARGET);
        expect(ownEntryHolds([entry(TARGET)], 150, key)).toBe(true);
        expect(ownEntryHolds([entry(TARGET)], 400, key)).toBe(false);
        expect(ownEntryHolds([entry(TARGET, { bounded: false })], 150, key)).toBe(false);
        expect(ownEntryHolds([entry(OTHER)], 150, key)).toBe(false);
    });
});

describe('blocksUntilAccountSettles', () => {
    it('matches no entry for an address it cannot read, as before', async () => {
        await appendPendingTransaction(entry(LEAF, { route: TARGET }));
        await expect(blocksUntilAccountSettles('not-an-address', chainAt(120))).resolves.toBe(0);
    });
});

describe('accountBusy', () => {
    it('is free with nothing in the journal', async () => {
        await expect(
            accountBusy({ targets: [TARGET], leaf: null }, chainAt(120))
        ).resolves.toMatchObject({ busy: false, blocks: null });
    });

    it('holds an own transaction the node has already counted in its pool', async () => {
        // The pool counts it: the next nonce has moved on, and no booking would hold it.
        await appendPendingTransaction(entry(TARGET));
        await expect(
            accountBusy({ targets: [TARGET], leaf: null }, chainAt(120, 8))
        ).resolves.toEqual({ busy: true, blocks: null, address: TARGET });
    });

    it('lets an own transaction go once it can no longer land', async () => {
        await appendPendingTransaction(entry(TARGET));
        await expect(
            accountBusy({ targets: [TARGET], leaf: null }, chainAt(400))
        ).resolves.toMatchObject({ busy: false, blocks: null });
    });

    it('holds a relay that pays beside the account', async () => {
        await appendPendingTransaction(entry(RELAY));
        await expect(
            accountBusy({ targets: [TARGET, RELAY], leaf: null }, chainAt(120))
        ).resolves.toEqual({ busy: true, blocks: null, address: RELAY });
    });

    it('holds the account while a routed entry acts for it, with its wait', async () => {
        await appendPendingTransaction(entry(LEAF, { route: TARGET }));
        const busy = await accountBusy({ targets: [TARGET], leaf: null }, chainAt(120));
        expect(busy.busy).toBe(true);
        expect(busy.blocks).toBe(44);
    });

    it('holds a leaf with a booking of its own', async () => {
        await reserveNonce({ address: LEAF, nonce: 7, lastValidBlock: 130 });
        await expect(accountBusy({ targets: [TARGET], leaf: LEAF }, chainAt(120))).resolves.toEqual(
            { busy: true, blocks: 11, address: LEAF }
        );
    });

    it('does not count an unrelated account', async () => {
        await appendPendingTransaction(entry(OTHER));
        await expect(
            accountBusy({ targets: [TARGET], leaf: LEAF }, chainAt(120))
        ).resolves.toMatchObject({ busy: false, blocks: null });
    });

    it('stops a signature with the account that waits, or a failed read', async () => {
        await reserveNonce({ address: RELAY, nonce: 7, lastValidBlock: 130 });
        const refused = await assertAccountFree(
            { targets: [TARGET, RELAY], leaf: null },
            chainAt(120)
        ).catch(error => error);
        expect(refused).toBeInstanceOf(AccountSettlingError);
        expect(refused).toMatchObject({ blocks: 11, address: RELAY });
        expect(refused.message).toBe(
            'The last transaction from the relay account is still being checked on chain. Try again in about 3 min.'
        );
        const broken = {
            accountNonce: jest.fn(async () => {
                throw new Error('socket closed');
            }),
            headBlockNumber: jest.fn(async () => 120),
        };
        await expect(
            assertAccountFree({ targets: [TARGET, RELAY], leaf: null }, broken)
        ).rejects.toBeInstanceOf(SignatureCheckFailedError);
    });
});
