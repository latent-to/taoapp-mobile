/**
 * Which accounts Portfolio keeps under one folded "Dust accounts" row at the bottom of its list:
 * an account whose whole worth — free TAO plus every holding, in rao — is dust by the wallet's
 * own rule (`isDustHolding`). An account still loading, one that could not be read, and one with
 * a holding that has no price are never dust: what cannot be valued is not a small amount.
 */
import type { AccountRow } from './accounts-overview';
import { isDustHolding } from './holdings-valuation';

export function isDustAccount(row: AccountRow, minStakeRao: bigint | null): boolean {
    if (row.kind !== 'ready') return false;
    const worthRao = row.valuation.totalRao;
    if (worthRao === null) return false;
    // The rule judges by TAO worth alone; an account's holdings are no single alpha figure,
    // so its worth stands in for both.
    return isDustHolding({ alphaRao: worthRao, taoValueRao: worthRao }, minStakeRao);
}

export type PortfolioListItem<T> =
    | { readonly kind: 'account'; readonly account: T }
    | { readonly kind: 'dust-group'; readonly count: number };

/**
 * Portfolio's list, in order: every account that is not dust, then — when there is dust — the
 * group row, and the dust accounts after it while the group is open.
 */
export function portfolioListItems<T extends { readonly row: AccountRow }>(
    accounts: readonly T[],
    minStakeRao: bigint | null,
    dustOpen: boolean
): PortfolioListItem<T>[] {
    const items: PortfolioListItem<T>[] = [];
    const dust: T[] = [];
    for (const account of accounts) {
        if (isDustAccount(account.row, minStakeRao)) dust.push(account);
        else items.push({ kind: 'account', account });
    }
    if (dust.length === 0) return items;
    items.push({ kind: 'dust-group', count: dust.length });
    if (dustOpen) for (const account of dust) items.push({ kind: 'account', account });
    return items;
}
