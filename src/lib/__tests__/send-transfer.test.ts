import { compactToU8a } from '@polkadot/util';
import {
    resolveSendForm,
    leavesRecipientBelowMinimum,
    mustStayRao,
    spendableRao,
    transferFeeKey,
} from '../send-transfer';

const ED = 500n;
const balances = (free: bigint, reserved = 0n, frozen = 0n) => ({ free, reserved, frozen });

describe('what must stay in an account', () => {
    it('is the existential deposit until locks beyond the reserve pass it, to the rao', () => {
        expect(mustStayRao(balances(10_000n), ED)).toBe(ED);
        // Exactly the deposit, and one rao past it.
        expect(mustStayRao(balances(10_000n, 0n, ED), ED)).toBe(ED);
        expect(mustStayRao(balances(10_000n, 0n, ED + 1n), ED)).toBe(ED + 1n);
        // The reserve covers the lock first.
        expect(mustStayRao(balances(10_000n, 1_000n, 1_000n + ED + 1n), ED)).toBe(ED + 1n);
        expect(mustStayRao(balances(10_000n, 5_000n, 3_000n), ED)).toBe(ED);
    });

    it('does not depend on what the account holds', () => {
        expect(mustStayRao(balances(0n), ED)).toBe(ED);
    });
});

describe('what an account can send', () => {
    it('keeps the existential deposit, or what locks keep beyond the reserve, whichever is more', () => {
        // Nothing locked: all but the existential deposit.
        expect(spendableRao(balances(10_000n), ED)).toBe(9_500n);
        // A lock larger than the deposit keeps its own amount.
        expect(spendableRao(balances(10_000n, 0n, 3_000n), ED)).toBe(7_000n);
        // The reserve already covers part of the lock: only the rest stays in free.
        expect(spendableRao(balances(10_000n, 2_000n, 3_000n), ED)).toBe(9_000n);
        // A reserve covering the whole lock leaves only the deposit.
        expect(spendableRao(balances(10_000n, 5_000n, 3_000n), ED)).toBe(9_500n);
        // Never negative.
        expect(spendableRao(balances(400n), ED)).toBe(0n);
        expect(spendableRao(balances(10_000n, 0n, 20_000n), ED)).toBe(0n);
    });

    it('agrees with the formula on large balances, to the rao', () => {
        // An oracle written the long way: free − max(ED, max(0, frozen − reserved)), ≥ 0.
        const oracle = (free: bigint, reserved: bigint, frozen: bigint, ed: bigint) => {
            let beyond = frozen - reserved;
            if (beyond < 0n) beyond = 0n;
            const keep = beyond > ed ? beyond : ed;
            const rest = free - keep;
            return rest < 0n ? 0n : rest;
        };
        const cases: Array<[bigint, bigint, bigint, bigint]> = [
            [2n ** 63n - 1n, 0n, 0n, 500n],
            [2n ** 53n + 1n, 7n, 2n ** 40n, 500n],
            [123_456_789_012_345n, 1n, 123_456_789_012_346n, 1n],
            [1_000_000_000n, 999_999_999n, 1_000_000_000n, 500n],
        ];
        for (const [free, reserved, frozen, ed] of cases) {
            expect(spendableRao(balances(free, reserved, frozen), ed)).toBe(
                oracle(free, reserved, frozen, ed)
            );
        }
    });
});

describe('the network fee of a transfer', () => {
    it('is priced for the largest amount the account can send, once per encoded length', () => {
        const key = (spendable: bigint) =>
            transferFeeKey({ networkGeneration: 3, sender: '5Alice', spendableRao: spendable });
        // A balance moving within one encoded length keeps the price; crossing one reprices.
        expect(key(2n ** 30n)).toBe(key(2n ** 31n));
        expect(key(2n ** 30n - 1n)).not.toBe(key(2n ** 30n));
        expect(compactToU8a(2n ** 30n - 1n).length).toBeLessThan(compactToU8a(2n ** 30n).length);
        // Another network or sender is another price.
        expect(
            transferFeeKey({ networkGeneration: 4, sender: '5Alice', spendableRao: 2n ** 30n })
        ).not.toBe(key(2n ** 30n));
        expect(
            transferFeeKey({ networkGeneration: 3, sender: '5Bob', spendableRao: 2n ** 30n })
        ).not.toBe(key(2n ** 30n));
    });

    it('never grows as the amount shrinks: the encoded length only falls', () => {
        const lengths = [0n, 63n, 64n, 16_383n, 16_384n, 2n ** 30n, 2n ** 40n, 2n ** 63n].map(
            value => compactToU8a(value).length
        );
        expect([...lengths].sort((a, b) => a - b)).toEqual(lengths);
    });
});

describe('what a recipient must end up holding', () => {
    it('refuses an amount that leaves a new account below the existential deposit', () => {
        const check = (recipientFreeRao: bigint, amountRao: bigint) =>
            leavesRecipientBelowMinimum({ recipientFreeRao, amountRao, existentialDepositRao: ED });
        expect(check(0n, 499n)).toBe(true);
        expect(check(0n, 500n)).toBe(false);
        // An account that holds some already needs only the rest.
        expect(check(200n, 300n)).toBe(false);
        expect(check(200n, 299n)).toBe(true);
        // An existing account takes any amount; nothing typed is no refusal.
        expect(check(10_000n, 1n)).toBe(false);
        expect(check(0n, 0n)).toBe(false);
    });
});

describe('where the Send form stands', () => {
    const base = {
        blockedBy: null,
        balance: 'ready',
        recipient: 'ready',
        amountRao: 1_000n,
        fee: 'ready',
        exceedsBalance: false,
        recipientShortfallRao: null,
        formatRao: (rao: bigint) => `${rao} rao`,
    } as const;
    const issueOf = (state: ReturnType<typeof resolveSendForm>) =>
        state.status === 'blocked' ? state.issue : null;

    it('is ready only when everything is filled in, read and right', () => {
        expect(resolveSendForm(base)).toEqual({ status: 'ready' });
    });

    it('is only pending, never blocked, while something is still to be filled in or read', () => {
        // What is still to be filled in is a to-do; what is on its way, a wait — both plain.
        const cases = [
            [{ recipient: 'none' }, 'Enter a recipient', 'todo'],
            [{ recipient: 'loading' }, 'Checking recipient…', 'wait'],
            [{ amountRao: 0n }, 'Enter an amount', 'todo'],
            [{ balance: 'loading' }, 'Loading balances…', 'wait'],
            [{ fee: 'loading' }, 'Estimating fee…', 'wait'],
        ] as const;
        for (const [over, label, cause] of cases) {
            expect(resolveSendForm({ ...base, ...over })).toEqual({
                status: 'pending',
                label,
                cause,
            });
        }
    });

    it('names an error even while the rest is unfinished, the account first', () => {
        // Nothing typed, no recipient: the watch account is still named.
        expect(
            issueOf(
                resolveSendForm({
                    ...base,
                    blockedBy: 'view_only',
                    recipient: 'none',
                    amountRao: 0n,
                    exceedsBalance: true,
                })
            )
        ).toMatchObject({ reason: 'view_only', label: 'Watch-only account', field: null });
        // One that acts through others and has no route here says so, not watch-only (§7.8).
        expect(
            issueOf(
                resolveSendForm({
                    ...base,
                    blockedBy: 'view_only',
                    noAccessLabel: 'No access on Testnet',
                    amountRao: 0n,
                })
            )
        ).toMatchObject({ reason: 'view_only', label: 'No access on Testnet' });
        // A watched account whose route could not be read is not called watch-only.
        expect(
            issueOf(resolveSendForm({ ...base, blockedBy: 'route_unread', amountRao: 0n }))
        ).toMatchObject({ reason: 'route_unread', label: 'Could not read the route', field: null });
        // A wrong address with no amount yet.
        expect(
            issueOf(resolveSendForm({ ...base, recipient: 'invalid', amountRao: 0n }))
        ).toMatchObject({
            reason: 'invalid_recipient',
            field: 'recipient',
        });
    });

    it('blames the amount when the amount is the cure, and only once one is typed', () => {
        expect(issueOf(resolveSendForm({ ...base, exceedsBalance: true }))).toMatchObject({
            reason: 'insufficient_balance',
            field: 'amount',
        });
        expect(issueOf(resolveSendForm({ ...base, recipientShortfallRao: 500n }))).toMatchObject({
            reason: 'recipient_minimum',
            label: 'New account · at least 500 rao',
            field: 'amount',
        });
        expect(resolveSendForm({ ...base, amountRao: 0n, exceedsBalance: true }).status).toBe(
            'pending'
        );
    });

    it('offers to ask again when a read failed', () => {
        expect(issueOf(resolveSendForm({ ...base, balance: 'unavailable' }))?.retryable).toBe(true);
        expect(issueOf(resolveSendForm({ ...base, recipient: 'unavailable' }))?.retryable).toBe(
            true
        );
        expect(issueOf(resolveSendForm({ ...base, fee: 'unknown' }))).toMatchObject({
            reason: 'fee_unknown',
            retryable: true,
        });
        expect(issueOf(resolveSendForm({ ...base, exceedsBalance: true }))?.retryable).toBe(false);
    });
});

describe('a transfer through a route', () => {
    const base = {
        blockedBy: null,
        balance: 'ready',
        recipient: 'ready',
        amountRao: 1_000n,
        fee: 'ready',
        exceedsBalance: false,
        recipientShortfallRao: null,
        formatRao: (rao: bigint) => `${rao} rao`,
    } as const;

    it("is stopped by its route's refusal, said by the slider's word alone", () => {
        const state = resolveSendForm({
            ...base,
            routeIssue: { word: 'Route not allowed', retryable: false },
        });
        expect(state).toEqual({
            status: 'blocked',
            issue: {
                reason: 'route_unavailable',
                label: 'Route not allowed',
                field: null,
                retryable: false,
            },
        });
        expect(
            resolveSendForm({
                ...base,
                amountRao: 0n,
                routeIssue: { word: 'x', retryable: true },
            })
        ).toEqual({ status: 'pending', label: 'Enter an amount', cause: 'todo' });
    });

    it('names the amount before the route when the amount is what is wrong', () => {
        const state = resolveSendForm({
            ...base,
            exceedsBalance: true,
            routeIssue: { word: 'x', retryable: true },
        });
        expect(state.status === 'blocked' && state.issue.reason).toBe('insufficient_balance');
    });
});

describe('a watched account whose route is being proven', () => {
    const base = {
        blockedBy: null,
        balance: 'ready',
        recipient: 'ready',
        amountRao: 1_000n,
        fee: 'ready',
        exceedsBalance: false,
        recipientShortfallRao: null,
        formatRao: (rao: bigint) => `${rao} rao`,
    } as const;

    it('waits rather than calls itself watch-only', () => {
        expect(resolveSendForm({ ...base, checkingAccess: true })).toEqual({
            status: 'pending',
            label: 'Checking access…',
            cause: 'wait',
        });
    });

    it('says the amount alone is short when the fee is another account’s', () => {
        const state = resolveSendForm({
            ...base,
            exceedsBalance: true,
            insufficientLabel: 'Not enough TAO',
        });
        expect(state.status === 'blocked' && state.issue.label).toBe('Not enough TAO');
    });
});
