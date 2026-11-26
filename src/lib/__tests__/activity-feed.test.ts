/** Activity's one list: the two stores merged, settled records winning, newest first. */
import { activityGlyph, activityRows, activityRowsOf } from '../activity-feed';
import { activityBadge, activityTitle, lockOperation, storyOfEntry } from '../transaction-copy';
import type { PendingTransaction } from '../pending-transactions';
import type { SettledTransaction } from '../settled-transactions';

const entry = (
    id: string,
    submittedAt: number,
    extra: Partial<PendingTransaction> = {}
): PendingTransaction => ({
    id,
    kind: 'send',
    address: '5Sender',
    extrinsicHash: id,
    blockNumberAtSubmit: 100,
    submittedAt,
    summary: {
        operation: 'transfer',
        sourceLabel: 'Main',
        destLabel: '5Dkh…x2Pq',
        amountRao: '1500000000',
        amountUnit: 'τ',
        outputRao: null,
    },
    ...extra,
});

const record = (
    hash: string,
    submittedAt: number,
    extra: Partial<SettledTransaction> = {}
): SettledTransaction => ({
    id: hash,
    kind: 'send',
    address: '5Sender',
    actsFor: '5Sender',
    extrinsicHash: hash,
    verdict: 'confirmed',
    summary: entry(hash, submittedAt).summary,
    submittedAt,
    ...extra,
});

describe('activityRows', () => {
    it('merges both stores newest first, in-flight rows among the settled', () => {
        const rows = activityRows(
            [entry('0xmid', 200)],
            [record('0xold', 100), record('0xnew', 300)]
        );
        expect(
            rows.map(row => (row.state === 'checking' ? row.entry.id : row.record.extrinsicHash))
        ).toEqual(['0xnew', '0xmid', '0xold']);
    });

    it('lets the settled record win when a crash left the transaction in both stores', () => {
        const rows = activityRows([entry('0xboth', 200)], [record('0xboth', 200)]);
        expect(rows).toHaveLength(1);
        expect(rows[0].state).toBe('settled');
    });
});

describe('the row words and marks', () => {
    it('titles a row by what it is, never by how it ended', () => {
        expect(activityTitle(storyOfEntry(entry('0x', 1)))).toBe('Transfer 1.5 τ');
        expect(activityTitle(storyOfEntry({ ...entry('0x', 1), accountChange: 'add-proxy' }))).toBe(
            'Add proxy'
        );
    });

    it('titles a lock by its amount, and one with none by what it did', () => {
        const lock = (operation: string, amountRao: string | null) =>
            activityTitle(
                storyOfEntry({
                    ...entry('0x', 1),
                    kind: 'lock',
                    summary: {
                        operation,
                        sourceLabel: 'omron',
                        destLabel: 'Opentensor',
                        amountRao,
                        amountUnit: 'β',
                        outputRao: null,
                    },
                })
            );
        expect(lock(lockOperation(undefined), '1000000000')).toBe('Lock 1 β');
        expect(lock(lockOperation('move'), null)).toBe('Move lock');
        expect(lock(lockOperation('mode'), null)).toBe('Switch lock mode');
        expect(lock(lockOperation('move-mode'), null)).toBe('Move lock and switch mode');
        expect(activityGlyph('lock', undefined)).toBe('locked-stake');
    });

    it('wears one uppercase word per verdict, in the four existing tones', () => {
        expect(activityBadge('confirmed')).toEqual({ label: 'CONFIRMED', variant: 'success' });
        // FAILED, not REFUSED: refused means nothing was signed or sent (the site contract).
        expect(activityBadge('did_not_happen')).toEqual({ label: 'FAILED', variant: 'error' });
        // UNCONFIRMED, not UNKNOWN: the chain was not heard, which is not a fact about it.
        expect(activityBadge('unknown')).toEqual({ label: 'UNCONFIRMED', variant: 'warning' });
        expect(activityBadge('opened')).toEqual({ label: 'OPENED', variant: 'accent' });
        expect(activityBadge('approved')).toEqual({ label: 'APPROVED', variant: 'accent' });
        expect(activityBadge('announced')).toEqual({ label: 'ANNOUNCED', variant: 'accent' });
    });

    it('marks a past transfer as a movement and an operation by what it did', () => {
        expect(activityGlyph('send', undefined)).toBe('sent');
        expect(activityGlyph('send', 'add-proxy')).toBe('proxy-create');
        expect(activityGlyph('identity', 'approve-operation')).toBe('multisig');
        expect(activityGlyph('swap', undefined)).toBe('swap');
    });
});

describe('activityRowsOf: a form’s own Activity beside it', () => {
    const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const rows = activityRows(
        [
            entry('0xaliceSwapChecking', 400, { kind: 'swap', address: ALICE }),
            entry('0xbobSend', 350, { address: BOB }),
        ],
        [
            record('0xaliceSend', 300, { address: ALICE, actsFor: ALICE }),
            record('0xaliceSwap', 200, { kind: 'swap', address: ALICE, actsFor: ALICE }),
            record('0xaliceLock', 100, { kind: 'lock', address: ALICE, actsFor: ALICE }),
        ]
    );
    const hashes = (list: ReturnType<typeof activityRowsOf>) =>
        list.map(row => (row.state === 'checking' ? row.entry.id : row.record.extrinsicHash));

    it('lists only the form’s kind, for the account in view, newest first', () => {
        expect(hashes(activityRowsOf(rows, ['swap'], ALICE))).toEqual([
            '0xaliceSwapChecking',
            '0xaliceSwap',
        ]);
        expect(hashes(activityRowsOf(rows, ['send'], ALICE))).toEqual(['0xaliceSend']);
        expect(hashes(activityRowsOf(rows, ['send'], BOB))).toEqual(['0xbobSend']);
    });

    it('lists nothing with no account in view', () => {
        expect(activityRowsOf(rows, ['swap'], null)).toEqual([]);
    });
});
