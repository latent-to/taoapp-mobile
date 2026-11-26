/**
 * The two readings of a wallet row, straight from rao: the reading in the page's money and
 * the other one under it, so the row keeps its height. Worth rounds down like the holding it
 * values (AGENTS.md, the amount invariant); "—" where there is no price to value it with.
 */
import {
    balancePartsFromRao,
    formatBalanceParts,
    splitBalanceAmount,
    type BalanceParts,
} from '@/src/lib/format-utils';
import type { AccountRow } from '@/src/lib/accounts-overview';
import type { HoldingSubnet } from '@/src/lib/holdings-valuation';
import { positionLabel, type PositionLabelSource } from '@/src/lib/position-label';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { netuidSide } from '@/src/lib/swap/sides';
import type { FiatMeta } from '@/src/lib/fiat-currencies';
import { holdingWorthText, sideUsdRate, type UsdRate } from '@/src/lib/swap/usd-mode';
import type { Ratio } from '@/src/lib/swap/rational';

export interface HoldingFigures {
    /** The reading in the currency now selected. */
    readonly value: string;
    /** The other reading. */
    readonly secondary: string;
}

/** Free TAO and Root: held in TAO, read in τ or $, and switching swaps the two lines. */
export function taoHoldingFigures(
    rao: bigint,
    taoUsdRate: UsdRate | null,
    isUsd: boolean,
    fiat: FiatMeta
): HoldingFigures {
    return {
        value: formatBalanceParts(balancePartsFromRao(rao, taoUsdRate, isUsd, fiat)),
        secondary: formatBalanceParts(balancePartsFromRao(rao, taoUsdRate, !isUsd, fiat)),
    };
}

/**
 * A subnet's alpha: its worth in the page's money, the alpha itself under it — counted in
 * its own token, which no toggle can restate.
 */
export function alphaHoldingFigures(args: {
    readonly netuid: number;
    readonly alphaRao: bigint;
    readonly pricesRao: Readonly<Record<string, bigint>>;
    readonly taoUsdPrice: number;
    readonly fx: Ratio | null;
    readonly fiat: FiatMeta;
    readonly isUsd: boolean;
    readonly tokenSymbol: string;
}): HoldingFigures {
    const side = netuidSide(args.netuid);
    const usdRate = args.isUsd
        ? sideUsdRate(side, args.pricesRao, args.taoUsdPrice, args.fx)
        : null;
    // No dollar rate is no dollar figure: the row never falls back to τ under a $ page.
    const value =
        args.isUsd && usdRate === null
            ? '—'
            : (holdingWorthText({
                  side,
                  rao: args.alphaRao,
                  usdRate,
                  fiat: args.fiat,
                  priceRao: args.pricesRao[String(args.netuid)],
                  decimals: 4,
              }) ?? '—');
    return { value, secondary: `${formatRaoFixedDown(args.alphaRao, 2)} ${args.tokenSymbol}` };
}

/** What can be valued when not everything can: said as such, in τ. */
function knownText(knownRao: bigint, taoUsdRate: UsdRate | null, fiat: FiatMeta): string {
    return `Known: ${formatBalanceParts(balancePartsFromRao(knownRao, taoUsdRate, false, fiat))}`;
}

/** A wallet row's readings: Root is held in TAO, every other subnet in its alpha. */
export function walletHoldingFigures(args: {
    readonly netuid: number;
    readonly alphaRao: bigint;
    readonly pricesRao: Readonly<Record<string, bigint>>;
    readonly taoUsdRate: UsdRate | null;
    readonly taoUsdPrice: number;
    readonly fx: Ratio | null;
    readonly fiat: FiatMeta;
    readonly isUsd: boolean;
    readonly tokenSymbol: string;
}): HoldingFigures {
    if (args.netuid === 0) {
        return taoHoldingFigures(args.alphaRao, args.taoUsdRate, args.isUsd, args.fiat);
    }
    return alphaHoldingFigures(args);
}

/** A moment on the balance line: both readings ride along with it. */
export interface BalanceMoment {
    readonly price: number;
    readonly tao: number;
    /** Null when the history has no honest fiat leg (no exchange rate): —, not a guess. */
    readonly usd: number | null;
}

export interface WalletBalanceReadings {
    /** The figure the card leads with; null when there is nothing to state yet. */
    readonly headline: BalanceParts | null;
    /** The same balance in the other unit, under it. */
    readonly second: string;
    /** Some holding has no price, so the wallet has no honest total. */
    readonly unpriced: boolean;
}

/**
 * The balance card's two lines. While a finger is on the line they state that moment —
 * the same figure read at another time, a float from the history. Otherwise the wallet's
 * total from rao, rounded down; without an honest total, the part that is known, in τ.
 */
export function walletBalanceReadings(input: {
    readonly totalRao: bigint | null;
    readonly knownRao: bigint;
    /** The figures on screen belong to the account shown. */
    readonly snapshotCurrent: boolean;
    readonly moment: BalanceMoment | null;
    readonly taoUsdRate: UsdRate | null;
    readonly isUsd: boolean;
    readonly fiat: FiatMeta;
}): WalletBalanceReadings {
    const unpriced = input.snapshotCurrent && input.totalRao === null;
    if (input.moment) {
        return {
            headline: splitBalanceAmount(input.moment.price, input.isUsd, input.fiat),
            second: input.isUsd
                ? formatBalanceParts(splitBalanceAmount(input.moment.tao, false, input.fiat))
                : input.moment.usd === null
                  ? '—'
                  : formatBalanceParts(splitBalanceAmount(input.moment.usd, true, input.fiat)),
            unpriced,
        };
    }
    const totalRao = input.snapshotCurrent ? input.totalRao : null;
    if (totalRao === null) {
        return {
            headline: null,
            second: unpriced ? knownText(input.knownRao, input.taoUsdRate, input.fiat) : '—',
            unpriced,
        };
    }
    return {
        headline: balancePartsFromRao(totalRao, input.taoUsdRate, input.isUsd, input.fiat),
        second: formatBalanceParts(
            balancePartsFromRao(totalRao, input.taoUsdRate, !input.isUsd, input.fiat)
        ),
        unpriced,
    };
}

/**
 * The position a wallet row opens: named, and valued exactly as the row is — the same
 * holding and the same spot — so the sheet can never disagree with the row it came from.
 */
export function walletPositionTarget(args: {
    readonly netuid: number;
    readonly presentationSubnets: readonly ({ readonly netuid: number } & PositionLabelSource)[];
    readonly pricesRao: Readonly<Record<string, bigint>>;
    readonly holdings: readonly HoldingSubnet[];
}): {
    netuid: number;
    subnetName: string;
    priceRao: bigint | undefined;
    holding: HoldingSubnet | null;
    symbol: string;
} {
    const subnet = args.presentationSubnets.find(item => item.netuid === args.netuid);
    const label = positionLabel(args.netuid, subnet);
    return {
        netuid: args.netuid,
        subnetName: label.name,
        priceRao: args.pricesRao[String(args.netuid)],
        holding: args.holdings.find(holding => holding.netuid === args.netuid) ?? null,
        symbol: label.symbol,
    };
}

/**
 * An account's free balance and its stake, as the browser extension states them (its
 * `AccountMetricRow`): the portfolio's rows and the account's own page alike, so one account
 * never reads two stakes (2026-10-27). The stake is its positions' τ worth only — the
 * Root baskets' claim is no stake — and "—" while any position has no price, never a partial
 * figure. Each in the page's money, rounded down. Null while the row has no figures (loading,
 * or a read that failed with nothing kept).
 */
export function accountMetricFigures(
    row: AccountRow,
    taoUsdRate: UsdRate | null,
    isUsd: boolean,
    fiat: FiatMeta
): { balance: string; stake: string } | null {
    if (row.kind !== 'ready') return null;
    const positions = row.valuation.positions;
    const priced = positions.every(position => position.taoValueRao !== null);
    const stakeRao = positions.reduce((sum, position) => sum + (position.taoValueRao ?? 0n), 0n);
    const money = (rao: bigint) =>
        formatBalanceParts(balancePartsFromRao(rao, taoUsdRate, isUsd, fiat));
    return {
        balance: money(row.snapshot.unstakedRao),
        stake: priced ? money(stakeRao) : '—',
    };
}
