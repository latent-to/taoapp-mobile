/**
 * What a traded amount is worth in τ, for the details sheet — which states every figure in τ,
 * whatever unit the rest of the app reads in (2026-10-27). Exact from rao: a side's τ per
 * whole token is a fraction — one for τ and Root, the pool's spot (rao per whole alpha) over
 * 10^9 for an alpha — rounded once at the places shown (Amount Invariant): a τ amount is the
 * amount itself and a held position's worth is a balance, both down; an alpha amount's worth is
 * an estimate, to nearest.
 */
import { groupThousands } from '../group-thousands';
import { RAO_PER_TAO } from './amount';
import type { Ratio } from './rational';
import { ROOT_NETUID, type SwapSide } from './types';

const ONE: Ratio = { n: 1n, d: 1n };

/** Whether this side is counted in τ itself: free TAO, or Root. */
export const isTaoSide = (side: SwapSide): boolean =>
    side.kind === 'freeTao' || side.netuid === ROOT_NETUID;

/** An alpha side's spot, τ rao per whole token, as read now; null for a τ side or none read. */
export function sidePriceRao(
    side: SwapSide,
    alphaPricesRao: Readonly<Record<string, bigint>>
): bigint | null {
    if (isTaoSide(side) || side.kind !== 'netuid') return null;
    const priceRao = alphaPricesRao[String(side.netuid)];
    return priceRao !== undefined && priceRao > 0n ? priceRao : null;
}

/** τ per whole token on a side at `priceRao` (its spot): one for a τ side; null unpriced. */
export function taoRateAt(side: SwapSide, priceRao: bigint | null | undefined): Ratio | null {
    if (isTaoSide(side)) return ONE;
    return priceRao != null && priceRao > 0n ? { n: priceRao, d: RAO_PER_TAO } : null;
}

/** τ per whole token on this side at the spot read now. */
export const sideTaoRate = (
    side: SwapSide,
    alphaPricesRao: Readonly<Record<string, bigint>>
): Ratio | null => taoRateAt(side, sidePriceRao(side, alphaPricesRao));

/** `rao` of a token at `rate` τ per token, in τ to six places, rounded once as asked. */
export function taoWorthText(rao: bigint, rate: Ratio, rounding: 'down' | 'nearest'): string {
    const decimals = 6;
    const unit = 10n ** BigInt(9 - decimals);
    const numerator = rao * rate.n;
    const denominator = rate.d * unit;
    // Down: n / d; nearest, half up: (2n + d) / 2d — all in integers.
    const units =
        rounding === 'down'
            ? numerator / denominator
            : (2n * numerator + denominator) / (2n * denominator);
    const scale = 10n ** BigInt(decimals);
    const fraction = (units % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
    const whole = groupThousands((units / scale).toString());
    return `${fraction ? `${whole}.${fraction}` : whole} τ`;
}
