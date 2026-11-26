/**
 * The portfolio across accounts, as decisions: which accounts are read, what each row
 * says, and what the whole adds up to. Every figure is the wallet's own valuation
 * (holdings-valuation) in rao; the provider only reads and keeps.
 */
import { valueHoldings, type HoldingsValuation } from './holdings-valuation';
import type { BasketValue } from './root-claim';
import type { SpotPrices } from './swap/spot-prices';
import type { StakeInfo } from './subtensor-ws-client';
import { isShownInPortfolio, type StoredWallet } from '@/src/types/wallet';

/**
 * At most this many account reads at once: three RPCs each (stakes, balance, baskets) on
 * the app's one socket — nine in flight, about the eight the two-read snapshot kept.
 */
export const OVERVIEW_READ_CONCURRENCY = 3;
/** In step with the wallet's own refresh. */
export const OVERVIEW_REFRESH_MS = 120_000;

/** What was read for one account, and when. */
export interface AccountSnapshot {
    readonly stakeInfo: readonly StakeInfo[];
    readonly unstakedRao: bigint;
    /** What the root baskets would pay on a claim; null when they could not be read. */
    readonly basket: BasketValue | null;
    readonly observedAt: number | null;
    /** The last good copy from the cache, not yet read live on this network. */
    readonly kept?: boolean;
}

/**
 * The accounts the overview reads itself: every account shown in the portfolio except the
 * active one, which the wallet page already reads. Sorted, so the list is a stable key.
 */
export function overviewReadAddresses(
    wallets: readonly Pick<StoredWallet, 'address' | 'hiddenFromPortfolio'>[],
    activeAddress: string | null
): string[] {
    return [
        ...new Set(
            wallets
                .filter(wallet => isShownInPortfolio(wallet) && wallet.address !== activeAddress)
                .map(wallet => wallet.address)
        ),
    ].sort();
}

/** Runs `task` over every item, never more than `limit` at once. Settles every item. */
export async function forEachLimited<T>(
    items: readonly T[],
    limit: number,
    task: (item: T) => Promise<void>
): Promise<void> {
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const item = items[next++];
            try {
                await task(item);
            } catch {
                // One account failing never stops the others; the task records its own fate.
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export type AccountRow =
    | { readonly kind: 'loading' }
    /** Not read and nothing kept: the row offers Retry. */
    | { readonly kind: 'failed' }
    | {
          readonly kind: 'ready';
          /** What was read, and when: the free balance and the read time come from here. */
          readonly snapshot: AccountSnapshot;
          readonly valuation: HoldingsValuation;
      };

export function accountRow(input: {
    readonly snapshot: AccountSnapshot | null;
    readonly failed: boolean;
    readonly spot: SpotPrices;
    readonly minStakeRao: bigint | null;
    readonly chainPricesObservedAt: number | null;
    readonly screenerObservedAt: number | null;
}): AccountRow {
    if (input.snapshot === null) return input.failed ? { kind: 'failed' } : { kind: 'loading' };
    return {
        kind: 'ready',
        snapshot: input.snapshot,
        valuation: valueHoldings({
            unstakedRao: input.snapshot.unstakedRao,
            stakes: input.snapshot.stakeInfo,
            basketRao: input.snapshot.basket?.redeemableRao ?? null,
            spot: input.spot,
            minStakeRao: input.minStakeRao,
            chainPricesObservedAt: input.chainPricesObservedAt,
            screenerObservedAt: input.screenerObservedAt,
            walletObservedAt: input.snapshot.observedAt,
        }),
    };
}

export type PortfolioTotal =
    /** Some account has not answered yet: no figure, not a partial one. */
    | { readonly kind: 'loading' }
    | {
          readonly kind: 'ready';
          /** Every account, whole; null when any holding has no price or any account failed. */
          readonly totalRao: bigint | null;
          /** What is known: every priced holding of every account that answered. */
          readonly knownRao: bigint;
      };

/** The whole portfolio, summed in rao — never from the figures shown per row. */
export function portfolioTotal(rows: readonly AccountRow[]): PortfolioTotal {
    if (rows.some(row => row.kind === 'loading')) return { kind: 'loading' };
    let knownRao = 0n;
    let whole = true;
    for (const row of rows) {
        if (row.kind === 'failed') {
            whole = false;
            continue;
        }
        if (row.kind !== 'ready') continue;
        knownRao += row.valuation.knownRao;
        if (row.valuation.totalRao === null) whole = false;
    }
    return { kind: 'ready', totalRao: whole ? knownRao : null, knownRao };
}

/**
 * Whether the portfolio page can be shown yet (AGENTS.md, the loading rule): with a last good
 * copy of any account it opens at once on those figures and fills in; with none it waits
 * behind the loading state until every account has answered, live or failed.
 */
export function portfolioPageReady(rows: readonly AccountRow[]): boolean {
    return (
        rows.some(row => row.kind === 'ready' && row.snapshot.kept === true) ||
        rows.every(row => row.kind !== 'loading')
    );
}
