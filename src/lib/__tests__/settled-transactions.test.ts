/**
 * The settled store: what Activity lists. A verdict's record is written by
 * `settlePendingTransaction` in the same breath as the journal removal, idempotent by
 * transaction hash; a take-back of something never published writes nothing.
 */
let mockStored: Record<string, string> = {};
let mockWriteFailureMarker: string | null = null;

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            await Promise.resolve();
            if (mockWriteFailureMarker !== null && key.includes(mockWriteFailureMarker))
                throw new Error('Storage unavailable');
            mockStored[key] = value;
        }),
        getItem: jest.fn(async (key: string) => {
            await Promise.resolve();
            return mockStored[key] ?? null;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStored[key];
        }),
        getAllKeys: jest.fn(async () => Object.keys(mockStored)),
    },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    appendPendingTransaction,
    pendingTransactionsKey,
    purgeAccountPendingTransactions,
    readNonceReservations,
    readPendingTransactions,
    removePendingTransaction,
    reserveNonce,
    settlePendingTransaction,
    type PendingTransaction,
} from '../pending-transactions';
import {
    SETTLED_TRANSACTIONS_KEPT,
    appendSettledTransaction,
    purgeSettledTransactionsForAccount,
    readSettledTransactions,
    settledTransactionsKey,
    subscribeToSettledTransactions,
    type SettledTransaction,
} from '../settled-transactions';
import type { NetworkCacheScope } from '../network-cache-scope';

const SENDER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const scope: NetworkCacheScope = {
    generation: 1,
    genesisHash: '0xgenesis',
    backendIdentity: 'https://api.test',
    customSessionId: null,
    persistence: 'persistent',
};

const entry = (id: string, extra: Partial<PendingTransaction> = {}): PendingTransaction => ({
    id,
    kind: 'send',
    address: SENDER,
    extrinsicHash: id,
    blockNumberAtSubmit: 100,
    submittedAt: 1_700_000_000_000,
    summary: {
        operation: 'transfer',
        sourceLabel: 'Main',
        destLabel: '5Dkh…x2Pq',
        amountRao: '1500000000',
        amountUnit: 'τ',
        outputRao: null,
        recipient: '5Recipient',
    },
    ...extra,
});

const record = (hash: string, extra: Partial<SettledTransaction> = {}): SettledTransaction => ({
    id: hash,
    kind: 'send',
    address: SENDER,
    actsFor: SENDER,
    extrinsicHash: hash,
    verdict: 'confirmed',
    summary: entry(hash).summary,
    submittedAt: 1_700_000_000_000,
    ...extra,
});

beforeEach(() => {
    mockStored = {};
    mockWriteFailureMarker = null;
});

describe('settlePendingTransaction', () => {
    it('writes the verdict record and removes the journal entry', async () => {
        await appendPendingTransaction(entry('0xaaa'), scope);
        await settlePendingTransaction(
            '0xaaa',
            { verdict: 'did_not_happen', reason: 'The chain refused it.', blockNumber: 123 },
            scope
        );
        expect(await readPendingTransactions(scope)).toEqual([]);
        const settled = await readSettledTransactions(scope);
        expect(settled).toHaveLength(1);
        expect(settled[0]).toMatchObject({
            extrinsicHash: '0xaaa',
            verdict: 'did_not_happen',
            reason: 'The chain refused it.',
            blockNumber: 123,
            actsFor: SENDER,
            submittedAt: 1_700_000_000_000,
        });
        // The row carries what the journal knew, the recipient included.
        expect(settled[0].summary.recipient).toBe('5Recipient');
    });

    it('records nothing for a take-back of something never published', async () => {
        await appendPendingTransaction(entry('0xbbb'), scope);
        await removePendingTransaction('0xbbb', scope);
        expect(await readSettledTransactions(scope)).toEqual([]);
    });

    it('keeps one record per transaction hash, the later verdict winning', async () => {
        await appendPendingTransaction(entry('0xccc'), scope);
        await settlePendingTransaction('0xccc', { verdict: 'unknown' }, scope);
        // The resume pass reaches the real verdict later: the same hash, one record.
        await appendPendingTransaction(entry('0xccc'), scope);
        await settlePendingTransaction('0xccc', { verdict: 'confirmed' }, scope);
        const settled = await readSettledTransactions(scope);
        expect(settled).toHaveLength(1);
        expect(settled[0].verdict).toBe('confirmed');
    });

    it('still removes the journal entry when the record cannot be written', async () => {
        await appendPendingTransaction(entry('0xddd'), scope);
        mockWriteFailureMarker = ':settled-tx:';
        await settlePendingTransaction('0xddd', { verdict: 'confirmed' }, scope);
        mockWriteFailureMarker = null;
        expect(await readPendingTransactions(scope)).toEqual([]);
        expect(await readSettledTransactions(scope)).toEqual([]);
    });

    it('shows a routed entry under the account it acted for', async () => {
        const routed = entry('0xeee', {
            route: {
                v: 1,
                target: '0x9876543210987654321098765432109876543210987654321098765432109876',
                leaf: '0x1234567890123456789012345678901234567890123456789012345678901234',
                hops: 1,
                stage: 'submit',
                layers: ['proxy'],
            },
        });
        await appendPendingTransaction(routed, scope);
        await settlePendingTransaction('0xeee', { verdict: 'confirmed' }, scope);
        const [settledRecord] = await readSettledTransactions(scope);
        expect(settledRecord.actsFor).not.toBe(routed.address);
        expect(settledRecord.address).toBe(routed.address);
    });
});

describe('the settled store', () => {
    it('caps the list at the most recent records', async () => {
        for (let at = 0; at < SETTLED_TRANSACTIONS_KEPT + 5; at++) {
            await appendSettledTransaction(record(`0x${at}`), scope);
        }
        const settled = await readSettledTransactions(scope);
        expect(settled).toHaveLength(SETTLED_TRANSACTIONS_KEPT);
        expect(settled[0].extrinsicHash).toBe('0x5');
        expect(settled[settled.length - 1].extrinsicHash).toBe(
            `0x${SETTLED_TRANSACTIONS_KEPT + 4}`
        );
    });

    it('tells its listeners about every write', async () => {
        const heard: (string | undefined)[] = [];
        const unsubscribe = subscribeToSettledTransactions(written =>
            heard.push(written?.extrinsicHash)
        );
        try {
            await appendSettledTransaction(record('0xfff'), scope);
        } finally {
            unsubscribe();
        }
        expect(heard).toEqual(['0xfff']);
    });

    it('drops malformed rows instead of throwing', async () => {
        await AsyncStorage.setItem(
            settledTransactionsKey(scope),
            JSON.stringify([record('0xok'), { id: 'broken' }, 42])
        );
        const settled = await readSettledTransactions(scope);
        expect(settled.map(item => item.extrinsicHash)).toEqual(['0xok']);
    });

    it('purges a removed account from every network list, by the account acted for', async () => {
        await appendSettledTransaction(record('0xmine'), scope);
        await appendSettledTransaction(
            record('0xothers', { actsFor: OTHER, address: OTHER }),
            scope
        );
        await purgeSettledTransactionsForAccount(SENDER, 'durable');
        const settled = await readSettledTransactions(scope);
        expect(settled.map(item => item.extrinsicHash)).toEqual(['0xothers']);
    });
});

describe('a history that cannot be read', () => {
    it('is not written over by the next record', async () => {
        await appendSettledTransaction(record('0xold'), scope);
        jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('database is locked'));
        await expect(appendSettledTransaction(record('0xnew'), scope)).rejects.toThrow();
        const kept = await readSettledTransactions(scope);
        expect(kept.map(item => item.extrinsicHash)).toEqual(['0xold']);
    });
});

describe('purgeAccountPendingTransactions', () => {
    it('removes a leaving account’s journal entries by the account acted for', async () => {
        await appendPendingTransaction(entry('0xgone'), scope);
        await appendPendingTransaction(entry('0xkept', { address: OTHER }), scope);
        // The ids it dropped come back, so their scheduled receipts can be taken back.
        expect(await purgeAccountPendingTransactions(SENDER, 'durable')).toEqual(['0xgone']);
        const kept = await readPendingTransactions(scope);
        expect(kept.map(item => item.id)).toEqual(['0xkept']);
        expect(await AsyncStorage.getItem(pendingTransactionsKey(scope))).not.toBeNull();
    });

    it('leaves the account’s nonce bookings to the chain: the trade signed can still land', async () => {
        const booking = { address: SENDER, nonce: 4, lastValidBlock: 120 };
        await reserveNonce(booking, scope);
        await purgeAccountPendingTransactions(SENDER, 'durable');
        // Added back before that block, the account must not sign nonce 4 a second time.
        expect(await readNonceReservations(scope)).toEqual([booking]);
    });
});
