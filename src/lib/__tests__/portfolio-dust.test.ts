/**
 * Portfolio's dust rule, pinned in rao against the wallet's own threshold: an account is dust
 * when its whole worth is below the chain's minimum stake (or the display floor while that is
 * unknown), never when it cannot be valued.
 */
import { portfolioTotal, type AccountRow } from '@/src/lib/accounts-overview';
import { MIN_VISIBLE_STAKE_RAO } from '@/src/lib/holdings-valuation';
import { isDustAccount, portfolioListItems } from '@/src/lib/portfolio-dust';

const ready = (totalRao: bigint | null, knownRao = totalRao ?? 0n): AccountRow =>
    ({ kind: 'ready', snapshot: {}, valuation: { totalRao, knownRao } }) as unknown as AccountRow;

const MIN_STAKE = 500_000_000n;

describe('a dust account', () => {
    it('is not dust exactly at the minimum stake, and is one rao below it', () => {
        expect(isDustAccount(ready(MIN_STAKE), MIN_STAKE)).toBe(false);
        expect(isDustAccount(ready(MIN_STAKE - 1n), MIN_STAKE)).toBe(true);
        expect(isDustAccount(ready(MIN_STAKE + 1n), MIN_STAKE)).toBe(false);
        expect(isDustAccount(ready(0n), MIN_STAKE)).toBe(true);
    });

    it.each([null, 0n])('falls back to the display floor while the minimum is %p', minStake => {
        expect(isDustAccount(ready(MIN_VISIBLE_STAKE_RAO), minStake)).toBe(false);
        expect(isDustAccount(ready(MIN_VISIBLE_STAKE_RAO - 1n), minStake)).toBe(true);
        expect(isDustAccount(ready(0n), minStake)).toBe(true);
    });

    it('is never an account that cannot be valued: unpriced, loading or not read', () => {
        // A holding without a price leaves the whole worth unknown, however little is known.
        expect(isDustAccount(ready(null, 1n), MIN_STAKE)).toBe(false);
        expect(isDustAccount({ kind: 'loading' }, MIN_STAKE)).toBe(false);
        expect(isDustAccount({ kind: 'failed' }, MIN_STAKE)).toBe(false);
    });
});

describe('the accounts Portfolio lists', () => {
    const accounts = [
        { id: 'whale', row: ready(10n * MIN_STAKE) },
        { id: 'crumb', row: ready(MIN_STAKE - 1n) },
        { id: 'edge', row: ready(MIN_STAKE) },
        { id: 'unpriced', row: ready(null, 3n) },
        { id: 'loading', row: { kind: 'loading' } as AccountRow },
        { id: 'failed', row: { kind: 'failed' } as AccountRow },
        { id: 'empty', row: ready(0n) },
    ];
    const ids = (open: boolean, list = accounts) =>
        portfolioListItems(list, MIN_STAKE, open).map(item =>
            item.kind === 'account' ? item.account.id : `group ${item.count}`
        );

    it('keeps the dust out of the list, under one folded group row at its bottom', () => {
        expect(ids(false)).toEqual(['whale', 'edge', 'unpriced', 'loading', 'failed', 'group 2']);
    });

    it('lists the dust after the group row while it is open, in the order given', () => {
        expect(ids(true)).toEqual([
            'whale',
            'edge',
            'unpriced',
            'loading',
            'failed',
            'group 2',
            'crumb',
            'empty',
        ]);
    });

    it('draws no group row without dust, and only the group row when all is dust', () => {
        const kept = accounts.filter(item => !['crumb', 'empty'].includes(item.id));
        expect(ids(false, kept)).toEqual(ids(true, kept));
        expect(ids(false, kept)).not.toContainEqual(expect.stringMatching(/^group/));
        const dust = accounts.filter(item => ['crumb', 'empty'].includes(item.id));
        expect(ids(false, dust)).toEqual(['group 2']);
    });

    it('holds every account exactly once when open, so the sum over the list is the sum', () => {
        const listed = portfolioListItems(accounts, MIN_STAKE, true).flatMap(item =>
            item.kind === 'account' ? [item.account] : []
        );
        expect([...listed].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
            [...accounts].sort((a, b) => a.id.localeCompare(b.id))
        );
        const priced = (list: typeof accounts) =>
            portfolioTotal(list.filter(item => item.row.kind === 'ready').map(item => item.row));
        expect(priced(listed)).toEqual(priced(accounts));
        expect(priced(accounts)).toEqual({
            kind: 'ready',
            totalRao: null,
            knownRao: 10n * MIN_STAKE + (MIN_STAKE - 1n) + MIN_STAKE + 3n,
        });
    });
});
