let mockStored: Record<string, string> = {};
let mockWriteFailure: string | null = null;
let mockScopeActive = true;

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            // A real write takes a turn of the loop, which is where two racing
            // read-modify-writes can overtake each other.
            await Promise.resolve();
            if (key === mockWriteFailure) throw new Error('Storage unavailable');
            mockStored[key] = value;
        }),
        getItem: jest.fn(async (key: string) => {
            await Promise.resolve();
            return mockStored[key] ?? null;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStored[key];
        }),
    },
}));

jest.mock('../network-cache-scope', () => ({
    ...jest.requireActual('../network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: 'genesis', generation: 0 }),
    genesisCacheKey: (_scope: unknown, ...parts: unknown[]) => parts.join(':'),
    isNetworkCacheScopeActive: () => mockScopeActive,
}));

const mockClient = {
    assertLedgerPayloadCurrent: jest.fn(async () => undefined),
    getAccountNonce: jest.fn(async () => 8),
    getBlockNumber: async () => 100,
};
jest.mock('../subtensor-client-owner', () => ({ getActiveSubtensorClient: () => mockClient }));

import {
    appendPendingTransaction,
    readPendingTransactions,
    removePendingTransaction,
    settlePendingTransaction,
    readNonceReservations,
    nonceReservationsKey,
    pendingTransactionsKey,
    blocksUntilAccountSettles,
    lastLandingBlock,
    subscribeToUnsettledVerdicts,
    subscribeToPendingTransactions,
    pendingItemsInFlight,
    settlingSentence,
    isPendingItemHeld,
    AccountSettlingError,
    type PendingTransaction,
} from '../pending-transactions';
import { createLedgerTransactionOwner } from '../ledger-transaction-request';
import { publicKeyOf } from '../proxy-relations';
import { ledgerProgressLabel, type LedgerProgress } from '@/src/types/ledger';
import type { TransactionPayload } from '@/src/types/wallet';

const entry: PendingTransaction = {
    id: '0xhash',
    kind: 'swap',
    address: '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj',
    extrinsicHash: '0xhash',
    blockNumberAtSubmit: 1000,
    submittedAt: 1,
    summary: {
        operation: 'stake',
        sourceLabel: 'TAO',
        destLabel: 'Root',
        amountRao: '1000000000',
        outputRao: null,
    },
};

beforeEach(() => {
    mockStored = {};
    mockWriteFailure = null;
    mockScopeActive = true;
    mockClient.getAccountNonce.mockReset().mockResolvedValue(8);
    mockClient.assertLedgerPayloadCurrent.mockReset().mockResolvedValue(undefined);
});

describe('settling a Ledger publication', () => {
    const payload = { nonce: '0x8', blockNumber: '0x64', era: '0x4400' } as TransactionPayload;
    const begin = (
        conditions?: () => Promise<void>,
        progress: (p: LedgerProgress | 'preparing' | null) => void = jest.fn()
    ) =>
        createLedgerTransactionOwner(
            () => ({
                wallet: {
                    activeWallet: {
                        id: 'ledger',
                        source: 'ledger',
                        address: entry.address,
                        label: 'Ledger 1',
                        createdAt: '2026-10-06',
                    },
                    captureLedgerOperation: () => ({
                        signal: new AbortController().signal,
                        isCurrent: () => true,
                        cancel: jest.fn(),
                    }),
                    isAccountActive: () => true,
                },
                journal: {
                    record: appendPendingTransaction,
                    remove: (id, scope) => removePendingTransaction(id, scope),
                    settle: (id, settlement, scope) =>
                        settlePendingTransaction(id, settlement, scope),
                    notifyHandedOff: jest.fn(),
                },
                activity: {
                    beginTransaction: () => Symbol('send'),
                    updateTransaction: jest.fn(),
                    finishTransaction: jest.fn(),
                },
            }),
            progress
        ).begin('ledger', conditions, { kind: entry.kind, summary: entry.summary })!;
    const record = { extrinsicHash: entry.extrinsicHash, blockNumberAtSubmit: 100 };

    it('checks business conditions once before signing and once at publication, with truthful progress', async () => {
        const conditions = jest.fn(async () => {});
        const progress = jest.fn();
        const request = begin(conditions, progress);
        let release!: () => void;
        const signed = request.sign(payload, async (_payload, options) => {
            options?.onProgress?.('approve-transaction');
            await new Promise<void>(resolve => {
                release = resolve;
            });
            return '0xsigned';
        });
        for (let i = 0; i < 30 && !release; i++) await Promise.resolve();
        expect(ledgerProgressLabel(progress.mock.lastCall![0], 'signing')).toBe(
            'Approve on Ledger'
        );
        release();
        await signed;
        expect(conditions).toHaveBeenCalledTimes(1);
        expect(ledgerProgressLabel(progress.mock.lastCall![0], 'signing')).toBe(
            'Validating signed transaction…'
        );
        for (const phase of [
            'relay_encrypting',
            'signing_wrapper',
            'relay_submitting',
            'submitting',
            'accepted',
            'verifying',
        ])
            expect(ledgerProgressLabel(progress.mock.lastCall![0], phase)).toBeUndefined();
        await request.publish(payload, async () => 'accepted', undefined, record);
        expect(conditions).toHaveBeenCalledTimes(2);
        expect(mockClient.assertLedgerPayloadCurrent).toHaveBeenCalledTimes(1);
        expect(progress.mock.lastCall![0]).toBeNull();
        request.finish();
    });

    it.each(['conditions', 'nonce', 'freshness', 'cancel'])(
        'blocks publication after a post-sign %s change and removes unhanded recovery data',
        async change => {
            let valid = true;
            const conditions = jest.fn(async () => {
                if (!valid) throw new Error('Review changed');
            });
            const request = begin(conditions);
            await request.sign(payload, async () => '0xsigned');
            if (change === 'conditions') valid = false;
            if (change === 'nonce') mockClient.getAccountNonce.mockResolvedValue(9);
            if (change === 'freshness')
                mockClient.assertLedgerPayloadCurrent.mockRejectedValue(new Error('Stale chain'));
            if (change === 'cancel') request.cancel();
            const dispatch = jest.fn(async () => 'accepted');
            await expect(request.publish(payload, dispatch, undefined, record)).rejects.toThrow();
            expect(dispatch).not.toHaveBeenCalled();
            expect(await readPendingTransactions()).toEqual([]);
            expect(await readNonceReservations()).toEqual([]);
            request.finish();
        }
    );

    it.each(['nonce', 'era'])(
        'rejects a %s change during deferred publication conditions',
        async change => {
            const conditions = jest.fn(async () => {});
            const request = begin(conditions);
            await request.sign(payload, async () => '0xsigned');
            const order: string[] = [];
            let nonce = 8;
            let expired = false;
            let entered!: () => void;
            const started = new Promise<void>(resolve => {
                entered = resolve;
            });
            let release!: () => void;
            const held = new Promise<void>(resolve => {
                release = resolve;
            });
            conditions.mockImplementation(async () => {
                order.push('conditions:start');
                entered();
                await held;
                order.push('conditions:done');
            });
            mockClient.assertLedgerPayloadCurrent.mockImplementation(async () => {
                order.push('freshness');
                if (expired) throw new Error('Ledger transaction era expired');
            });
            mockClient.getAccountNonce.mockImplementation(async () => {
                order.push('nonce');
                return nonce;
            });
            const dispatch = jest.fn(async () => 'accepted');
            const work = request.publish(payload, dispatch, undefined, record);
            await started;
            if (change === 'nonce') nonce = 9;
            else expired = true;
            release();
            await expect(work).rejects.toThrow(
                change === 'nonce' ? 'nonce changed' : 'era expired'
            );
            expect(order).toEqual([
                'conditions:start',
                'conditions:done',
                'freshness',
                ...(change === 'nonce' ? ['nonce'] : []),
            ]);
            expect(dispatch).not.toHaveBeenCalled();
            expect(await readPendingTransactions()).toEqual([]);
            expect(await readNonceReservations()).toEqual([]);
            request.finish();
        }
    );

    it.each(['journal', 'inactive journal', 'nonce'])(
        'keeps a known verdict when clearing %s fails, without losing remaining recovery data',
        async failure => {
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
            const log = jest.spyOn(console, 'error').mockImplementation(() => {});
            const retry = jest.fn();
            const unsubscribe = subscribeToUnsettledVerdicts(retry);
            const request = begin();
            try {
                await request.publish(payload, async () => 'accepted', undefined, record);
                mockScopeActive = failure !== 'inactive journal';
                mockWriteFailure =
                    failure === 'nonce' ? nonceReservationsKey() : pendingTransactionsKey();
                await expect(request.settle()).resolves.toBeUndefined();
                expect(await readPendingTransactions()).toHaveLength(failure === 'nonce' ? 0 : 1);
                expect(await readNonceReservations()).toHaveLength(1);
                expect(retry).toHaveBeenCalledTimes(failure === 'journal' ? 1 : 0);
                mockWriteFailure = null;
                if (failure === 'nonce') {
                    await expect(
                        blocksUntilAccountSettles(entry.address, {
                            accountNonce: async () => 9,
                            headBlockNumber: async () => 101,
                        })
                    ).resolves.toBe(0);
                } else await request.settle();
                expect(await readPendingTransactions()).toEqual([]);
                expect(await readNonceReservations()).toEqual([]);
            } finally {
                request.finish();
                unsubscribe();
                warn.mockRestore();
                log.mockRestore();
            }
        }
    );

    it('still rejects a failed durable intent before handoff and never dispatches', async () => {
        const log = jest.spyOn(console, 'error').mockImplementation(() => {});
        const request = begin();
        const dispatch = jest.fn(async () => 'accepted');
        mockWriteFailure = pendingTransactionsKey();
        try {
            await expect(request.publish(payload, dispatch, undefined, record)).rejects.toThrow(
                'Storage unavailable'
            );
            expect(dispatch).not.toHaveBeenCalled();
        } finally {
            request.finish();
            log.mockRestore();
        }
    });
});

describe('writing the journal', () => {
    it('does not lose one write to another over the same key', async () => {
        // Both are read-modify-write over one key: unserialized, the second read sees the
        // list before the first write and the earlier entry vanishes.
        const other = { ...entry, id: '0xother', extrinsicHash: '0xother' };
        await Promise.all([appendPendingTransaction(entry), appendPendingTransaction(other)]);
        expect((await readPendingTransactions()).map(item => item.id).sort()).toEqual([
            '0xhash',
            '0xother',
        ]);
    });

    it('removes an entry that was written a moment earlier', async () => {
        await appendPendingTransaction(entry);
        await removePendingTransaction(entry.id);
        expect(await readPendingTransactions()).toEqual([]);
    });
});

describe('journal mutation read failures', () => {
    it.each(['append', 'remove'])(
        'does not overwrite earlier recovery records after a failed %s read',
        async mutation => {
            const storage = require('@react-native-async-storage/async-storage').default;
            const log = jest.spyOn(console, 'error').mockImplementation(() => {});
            const existing = { ...entry, id: '0xearlier', extrinsicHash: '0xearlier' };
            await appendPendingTransaction(existing);
            const before = mockStored[pendingTransactionsKey()];
            storage.setItem.mockClear();
            storage.getItem.mockRejectedValueOnce(new Error('Read unavailable'));
            try {
                await expect(
                    mutation === 'append'
                        ? appendPendingTransaction(entry)
                        : removePendingTransaction(existing.id)
                ).rejects.toThrow('Read unavailable');
                expect(storage.setItem).not.toHaveBeenCalled();
                expect(mockStored[pendingTransactionsKey()]).toBe(before);
                expect((await readPendingTransactions()).map(item => item.id)).toEqual([
                    '0xearlier',
                ]);
            } finally {
                log.mockRestore();
            }
        }
    );
});

describe('a field a later build adds to a journal entry', () => {
    // Routed sends ride the existing kinds with an extra field: an older build reading the
    // journal must carry it through its own writes, not strip it.
    it('survives another entry being appended and removed', async () => {
        const routed = { ...entry, id: '0xrouted', route: { hops: 2 } } as PendingTransaction;
        await appendPendingTransaction(routed);
        await appendPendingTransaction({ ...entry, id: '0xother', extrinsicHash: '0xother' });
        await removePendingTransaction('0xother');
        expect(await readPendingTransactions()).toEqual([routed]);
    });
});

describe('a strict read of the journal', () => {
    it('throws on a read that failed or a journal that is not a list, where a plain read is empty', async () => {
        const storage = require('@react-native-async-storage/async-storage').default;
        const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            storage.getItem.mockRejectedValueOnce(new Error('Read unavailable'));
            await expect(readPendingTransactions(undefined, { strict: true })).rejects.toThrow(
                'Read unavailable'
            );
            storage.getItem.mockRejectedValueOnce(new Error('Read unavailable'));
            await expect(readPendingTransactions()).resolves.toEqual([]);
            mockStored[pendingTransactionsKey()] = '{not json';
            await expect(readPendingTransactions(undefined, { strict: true })).rejects.toThrow();
            mockStored[pendingTransactionsKey()] = JSON.stringify({ entries: [] });
            await expect(readPendingTransactions(undefined, { strict: true })).rejects.toThrow(
                'could not be read'
            );
            delete mockStored[pendingTransactionsKey()];
            await expect(readPendingTransactions(undefined, { strict: true })).resolves.toEqual([]);
        } finally {
            log.mockRestore();
        }
    });
});

describe('the direct path behind a routed signature for the same account', () => {
    // The target signs with its own key; a routed entry signed by a leaf acts for it.
    const TARGET = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
    const OTHER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const routed = (target: string): PendingTransaction => ({
        ...entry,
        id: '0xrouted',
        extrinsicHash: '0xrouted',
        address: OTHER,
        signedValidity: { version: 1, firstValidBlock: 90, lastValidBlock: 153 },
        route: {
            v: 1,
            target: publicKeyOf(target),
            leaf: publicKeyOf(OTHER),
            hops: 1,
            stage: 'submit',
            layers: ['proxy'],
        },
    });
    const chainAt = (head: number) => ({
        accountNonce: async () => 0,
        headBlockNumber: async () => head,
    });

    it('waits while the routed entry can still land, to the end of its era', async () => {
        await appendPendingTransaction(routed(TARGET));
        await expect(blocksUntilAccountSettles(TARGET, chainAt(100))).resolves.toBe(54);
    });

    it('lets the account sign once that era is past, and for another target at once', async () => {
        await appendPendingTransaction(routed(TARGET));
        await expect(blocksUntilAccountSettles(TARGET, chainAt(154))).resolves.toBe(0);
        await expect(blocksUntilAccountSettles(OTHER, chainAt(100))).resolves.toBe(0);
    });

    it('waits on a shielded routed swap too, to the end of its wrapper’s window', async () => {
        const shielded: PendingTransaction = {
            ...routed(TARGET),
            signedValidity: undefined,
            wrapperHash: '0xwrapper',
            shielded: true,
            blockNumberAtSubmit: 100,
        };
        await appendPendingTransaction(shielded);
        const last = lastLandingBlock(shielded)!;
        expect(last).toBeGreaterThan(100);
        await expect(blocksUntilAccountSettles(TARGET, chainAt(100))).resolves.toBe(last - 99);
        await expect(blocksUntilAccountSettles(TARGET, chainAt(last + 1))).resolves.toBe(0);
    });

    it('does not stop the own key for good when the journal cannot be read', async () => {
        mockStored[pendingTransactionsKey()] = '{"not":"a list"}';
        await expect(blocksUntilAccountSettles(TARGET, chainAt(100))).resolves.toBe(0);
    });

    it('reads past a damaged route instead of failing every account', async () => {
        await appendPendingTransaction({
            ...routed(TARGET),
            id: '0xdamaged',
            route: { ...routed(TARGET).route!, target: '0x1234' },
        });
        await appendPendingTransaction(routed(TARGET));
        await expect(blocksUntilAccountSettles(OTHER, chainAt(100))).resolves.toBe(0);
        await expect(blocksUntilAccountSettles(TARGET, chainAt(100))).resolves.toBe(54);
    });

    it('takes the later of a booking and a routed entry', async () => {
        await appendPendingTransaction(routed(TARGET));
        mockStored[nonceReservationsKey()] = JSON.stringify([
            { address: TARGET, nonce: 0, lastValidBlock: 400 },
        ]);
        await expect(blocksUntilAccountSettles(TARGET, chainAt(100))).resolves.toBe(301);
    });
});

describe('what the Pending pages read of the journal', () => {
    it('tells every write, so the pages read the journal again', async () => {
        const told = jest.fn();
        const stop = subscribeToPendingTransactions(told);
        await appendPendingTransaction({ ...entry, id: 'told', pendingItem: 'op:ms:0xabc' });
        await removePendingTransaction('told');
        stop();
        await appendPendingTransaction({ ...entry, id: 'after' });
        expect(told).toHaveBeenCalledTimes(2);
    });

    it('names the items an action was sent for, and nothing for an entry made elsewhere', async () => {
        await appendPendingTransaction({ ...entry, id: 'a', pendingItem: 'op:ms:0xabc' });
        await appendPendingTransaction({ ...entry, id: 'b' });
        expect([...pendingItemsInFlight(await readPendingTransactions())]).toEqual(['op:ms:0xabc']);
    });

    it('says a held account in the words the signature says, with the account named', () => {
        expect(new AccountSettlingError(3).message).toBe(settlingSentence(3, 'this account'));
        expect(settlingSentence(3, 'Alice')).toBe(
            'The last transaction from Alice is still being checked on chain. Try again in about 36 s.'
        );
        expect(settlingSentence(10, 'Alice')).toBe(
            'The last transaction from Alice is still being checked on chain. Try again in about 2 min.'
        );
    });
});

describe('an item whose action landed', () => {
    const acted = { ...entry, id: 'acted', pendingItem: 'ann:real:delegate:0xabc:7' };

    it('stays held at the head the verdict was read at, until a read reaches it', async () => {
        await appendPendingTransaction(acted);
        let resolveHead: (head: number) => void = () => undefined;
        const head = new Promise<number>(resolve => {
            resolveHead = resolve;
        });
        const removing = removePendingTransaction('acted', undefined, () => head);
        // While the head is read the item is already held, never free for a moment.
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        expect(isPendingItemHeld(acted.pendingItem, Number.MAX_SAFE_INTEGER - 1)).toBe(true);
        resolveHead(1234);
        await removing;
        // Held by a read short of the head; let go — and forgotten — by one that reaches it.
        expect(isPendingItemHeld(acted.pendingItem, 1233)).toBe(true);
        expect(isPendingItemHeld(acted.pendingItem, 1234)).toBe(false);
        expect(isPendingItemHeld(acted.pendingItem, 0)).toBe(false);
        expect(await readPendingTransactions()).toEqual([]);
    });

    it('is held to its latest landing block when the head cannot be read', async () => {
        const bounded = {
            ...acted,
            id: 'bounded',
            kind: 'send' as const,
            pendingItem: 'op:ms:0xdef',
            signedValidity: { version: 1 as const, firstValidBlock: 100, lastValidBlock: 163 },
        };
        await appendPendingTransaction(bounded);
        await removePendingTransaction('bounded', undefined, () =>
            Promise.reject(new Error('down'))
        );
        expect(isPendingItemHeld('op:ms:0xdef', 162)).toBe(true);
        expect(isPendingItemHeld('op:ms:0xdef', 163)).toBe(false);
    });

    it('is not held when nothing landed, nor when the entry acted on no item', async () => {
        await appendPendingTransaction({ ...acted, id: 'refused', pendingItem: 'op:ms:0x111' });
        await removePendingTransaction('refused');
        expect(isPendingItemHeld('op:ms:0x111', 0)).toBe(false);
        await appendPendingTransaction({ ...entry, id: 'plain' });
        await removePendingTransaction('plain', undefined, async () => 99);
        expect(isPendingItemHeld('plain', 0)).toBe(false);
    });
});

describe('a held item whose head could not be read in time', () => {
    it('falls back to its latest landing block when the reader throws at once', async () => {
        const sync = {
            ...entry,
            id: 'sync',
            kind: 'send' as const,
            pendingItem: 'op:ms:0x222',
            signedValidity: { version: 1 as const, firstValidBlock: 10, lastValidBlock: 73 },
        };
        await appendPendingTransaction(sync);
        await removePendingTransaction('sync', undefined, () => {
            throw new Error('no client');
        });
        expect(isPendingItemHeld('op:ms:0x222', 72)).toBe(true);
        expect(isPendingItemHeld('op:ms:0x222', 73)).toBe(false);
    });
});
