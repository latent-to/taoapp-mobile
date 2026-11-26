/**
 * The three figures the position sheet leads with, as decisions: loading, a value, or
 * unavailable — never a fake zero. The sheet renders; this decides.
 */
import type { FiatMeta } from './fiat-currencies';
import { formatPortfolioNumber } from './format-utils';
import type { Ratio } from './swap/rational';
import type { HoldingSubnet } from './holdings-valuation';
import { formatRaoFixedDown } from './swap/amount';
import { netuidSide } from './swap/sides';
import { holdingWorthText, sideUsdRate } from './swap/usd-mode';

export type SheetFigure = 'loading' | 'value' | 'unavailable';

export interface PositionSheetFigures {
    stake: Exclude<SheetFigure, 'unavailable'>;
    tao: SheetFigure;
    /** 'hidden' only where the network has no USD price at all. */
    usd: SheetFigure | 'hidden';
    /** Whether the position can be priced in TAO at all — Root always can. */
    valuationAvailable: boolean;
}

export function positionSheetFigures(input: {
    portfolioLoading: boolean;
    totalAlphaRao: bigint;
    isRoot: boolean;
    /** TAO rao per whole alpha; undefined when the subnet's price is unknown. */
    priceRao: bigint | undefined;
    networkHasUsd: boolean;
    /** This network's USD fetch has answered — with a price or with an error. */
    usdSettled: boolean;
    usdUsable: boolean;
}): PositionSheetFigures {
    const stakeLoading = input.portfolioLoading && input.totalAlphaRao === 0n;
    const valuationAvailable =
        input.isRoot || (input.priceRao !== undefined && input.priceRao > 0n);
    const tao: SheetFigure = stakeLoading
        ? 'loading'
        : valuationAvailable
          ? 'value'
          : 'unavailable';
    let usd: PositionSheetFigures['usd'];
    if (!input.networkHasUsd) usd = 'hidden';
    // Gating on settled, not on a price having arrived, keeps a dead feed from
    // showing a skeleton forever.
    else if (stakeLoading || !input.usdSettled) usd = 'loading';
    // A transient feed failure keeps the row and says so, instead of dropping it.
    else usd = input.usdUsable && valuationAvailable ? 'value' : 'unavailable';
    return { stake: stakeLoading ? 'loading' : 'value', tao, usd, valuationAvailable };
}

export interface PositionSheetAmounts {
    /** The stake in its own unit, four places. */
    readonly stake: string;
    /** Its worth in τ, four places; null without a price. */
    readonly tao: string | null;
    /** Its worth in the chosen fiat, sign included; null without a price or a rate. */
    readonly usd: string | null;
}

/**
 * The sheet's figures, straight from rao and rounded down — the same worth the wallet row
 * shows for this holding, so tapping a row never opens a sheet that disagrees with it.
 */
export function positionSheetAmounts(input: {
    readonly netuid: number;
    /** The holding as the list values it; null once nothing is held (sold while open). */
    readonly holding: HoldingSubnet | null;
    readonly priceRao: bigint | undefined;
    readonly taoUsdPrice: number;
    readonly fx: Ratio | null;
    readonly fiat: FiatMeta;
}): PositionSheetAmounts {
    const alphaRao = input.holding?.alphaRao ?? 0n;
    // Nothing held is worth nothing — known, unlike a holding with no price.
    const taoValueRao = input.holding === null ? 0n : input.holding.taoValueRao;
    const side = netuidSide(input.netuid);
    const usdRate = sideUsdRate(
        side,
        input.priceRao === undefined ? {} : { [String(input.netuid)]: input.priceRao },
        input.taoUsdPrice,
        input.fx
    );
    return {
        stake: formatRaoFixedDown(alphaRao, 4),
        tao: taoValueRao === null ? null : formatRaoFixedDown(taoValueRao, 4),
        // The fiat reading the wallet row and the swap pickers give the same holding.
        usd:
            usdRate === null
                ? null
                : holdingWorthText({
                      side,
                      rao: alphaRao,
                      usdRate,
                      fiat: input.fiat,
                      priceRao: input.priceRao,
                  }),
    };
}

/**
 * The position chart's headline. While a finger is on the line, the moment under it — a
 * float from the history, an estimate rounded to nearest at the live figure's precision. Otherwise the live figure in the chosen
 * unit, stated from rao; "—" where it is unknown, never "$0.00" or a blank.
 */
export function positionChartHeadline(input: {
    readonly hasData: boolean;
    /** The value under a finger on the line, or null. */
    readonly scrubbedValue: number | null;
    readonly mode: 'stake' | 'tao' | 'usd';
    readonly usdAvailable: boolean;
    readonly valuationAvailable: boolean;
    readonly stakeText: string;
    readonly taoText: string | null;
    readonly usdText: string | null;
    readonly stakeUnit: string;
    readonly fiat: FiatMeta;
}): string {
    if (!input.hasData) return '—';
    const usdShown = input.mode === 'usd';
    const unitSuffix = usdShown ? '' : ` ${input.mode === 'stake' ? input.stakeUnit : 'τ'}`;
    if (input.scrubbedValue !== null) {
        // The live figure's shape — four places, or minor units — so scrubbing never
        // reshapes it.
        return (
            formatPortfolioNumber(
                input.scrubbedValue,
                usdShown ? input.fiat : false,
                usdShown ? input.fiat.minorUnits : 4
            ) + unitSuffix
        );
    }
    if (usdShown && !input.usdAvailable) return '—';
    if (input.mode !== 'stake' && !input.valuationAvailable) return '—';
    const text = usdShown
        ? input.usdText
        : input.mode === 'stake'
          ? input.stakeText
          : input.taoText;
    return text === null ? '—' : text + unitSuffix;
}
