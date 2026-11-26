/**
 * Slippage: how far the price may move against the trade, as a percentage. The one
 * lever — the chain-side limit price is always derived from it at quote time.
 *
 * Which direction the guard points is a property of the route, not a user choice: buying
 * guards against the price rising (a ceiling), selling against it falling (a floor). The
 * descriptor carries that, together with the rate the percentage is measured from.
 */
import { isolateUnit } from './amount';
import { routeSupportsLimitPrice, type SwapRoute } from './route';
import { ROOT_NETUID, type SwapOperation } from './types';
import { TAO_SYMBOL } from '../format-utils';

export const DEFAULT_SLIPPAGE_PERCENT = 0.3;
/** The guard's whole range: wilder is not protection. */
export const MIN_SLIPPAGE_PERCENT = 0.1;
export const MAX_SLIPPAGE_PERCENT = 5;
export const SLIPPAGE_DECIMALS = 2;
/**
 * The track's detents — the quick answers, with the default among them. They stand at
 * even intervals along the track (the slider's anchored scale), so the everyday tenths
 * read apart and the wild end keeps its distance.
 */
export const SLIPPAGE_PRESETS = [0.1, 0.3, 0.5, 1, 5] as const;

const ALPHA_SYMBOL = 'α';

/** A percentage from anywhere untrusted — storage, chiefly — held to the band. */
export function clampSlippagePercent(percent: number): number | null {
    if (!Number.isFinite(percent)) return null;
    if (percent < MIN_SLIPPAGE_PERCENT || percent > MAX_SLIPPAGE_PERCENT) return null;
    return percent;
}

export type LimitPriceDirection = 'ceiling' | 'floor';

export interface LimitPriceDescriptor {
    /** False when the route carries no price guard — the control is hidden, not disabled. */
    available: boolean;
    /** The rate the percentage is measured against; null when no price is known yet. */
    currentRate: number | null;
    direction: LimitPriceDirection;
    /**
     * Unit the guard price is quoted in, for the display suffix. Each symbol is fenced
     * off (FSI…PDI) where the label is built: a subnet symbol may be a right-to-left
     * letter, and left bare it drags the slash and the figures around it into its own
     * order wherever the label is printed.
     */
    unitLabel: string;
}

const UNAVAILABLE: LimitPriceDescriptor = {
    available: false,
    currentRate: null,
    direction: 'ceiling',
    unitLabel: isolateUnit(TAO_SYMBOL),
};

/** The guard's unit as a fraction, every symbol in its own bidi fence. */
function unitFraction(over: string, under: string): string {
    return `${isolateUnit(over)}/${isolateUnit(under)}`;
}

export interface LimitPriceDescriptorInput {
    route: SwapRoute;
    operation: SwapOperation;
    selectedNetuid: number | null;
    destNetuid: number | null;
    /** Alpha price per netuid, in TAO. */
    alphaPrices: Readonly<Record<string, number>>;
    selectedTokenSymbol?: string;
    destTokenSymbol?: string;
}

export function getLimitPriceDescriptor(input: LimitPriceDescriptorInput): LimitPriceDescriptor {
    if (!routeSupportsLimitPrice(input.route)) return UNAVAILABLE;

    const { operation, selectedNetuid, destNetuid, alphaPrices } = input;
    const sourceSymbol = input.selectedTokenSymbol || ALPHA_SYMBOL;
    const destSymbol = input.destTokenSymbol || ALPHA_SYMBOL;

    if (operation === 'stake') {
        return {
            available: true,
            currentRate: alphaPrices[String(selectedNetuid)] ?? null,
            direction: 'ceiling',
            unitLabel: unitFraction(TAO_SYMBOL, sourceSymbol),
        };
    }

    if (operation === 'unstake') {
        return {
            available: true,
            currentRate: alphaPrices[String(selectedNetuid)] ?? null,
            direction: 'floor',
            unitLabel: unitFraction(TAO_SYMBOL, sourceSymbol),
        };
    }

    // Swap. Root on either side reduces it to a one-sided trade.
    if (selectedNetuid === ROOT_NETUID) {
        // Signed as `swap_stake_limit`, whose guard for a Root origin is destination
        // alpha per TAO — a floor, the inverse of the buy ceiling a stake would set
        // (see `calcLimitPriceSwapFromRoot`). Stating it as τ/α here would make the
        // hand-entered limit sign the reciprocal of what the sheet shows.
        const destPrice = alphaPrices[String(destNetuid)];
        return {
            available: true,
            currentRate: destPrice && destPrice > 0 ? 1 / destPrice : null,
            direction: 'floor',
            unitLabel: unitFraction(destSymbol, TAO_SYMBOL),
        };
    }

    if (destNetuid === ROOT_NETUID) {
        return {
            available: true,
            currentRate: alphaPrices[String(selectedNetuid)] ?? null,
            direction: 'floor',
            unitLabel: unitFraction(TAO_SYMBOL, sourceSymbol),
        };
    }

    const sourcePrice = alphaPrices[String(selectedNetuid)];
    const destPrice = alphaPrices[String(destNetuid)];
    return {
        available: true,
        currentRate: sourcePrice && destPrice && destPrice > 0 ? sourcePrice / destPrice : null,
        direction: 'floor',
        unitLabel: unitFraction(destSymbol, sourceSymbol),
    };
}

/** The guard price a percentage becomes, on the side the route protects. */
export function deviationPercentToRate(
    percent: number,
    currentRate: number,
    direction: LimitPriceDirection
): number {
    return direction === 'ceiling'
        ? currentRate * (1 + percent / 100)
        : currentRate * (1 - percent / 100);
}
