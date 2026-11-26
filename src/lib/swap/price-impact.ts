/**
 * Price impact: how far the pool moves the price against the trade, compared with the
 * spot price the user is looking at.
 *
 * Impact is advisory. It is never the execution guard — that is the limit price. Showing
 * it matters because a large impact is the signal that the limit price is about to
 * matter.
 *
 * Formula ported from the browser extension's `price-impact.ts`.
 */

import {
    planLegPrices,
    quoteHasDestImpact,
    quoteHasSourceImpact,
    type QuotePlan,
} from './quote-plan';
import { RAO_PER_TAO, formatSwapAmount, isolateUnit } from './amount';
import type { SpotPriceSource } from './spot-prices';
import { TAO_SYMBOL } from '../format-utils';

/**
 * Bands the UI colours by — the extension's four (`getPriceImpactTone`), so a trade reads
 * the same colour in both. A product choice, not a chain rule.
 */
export type PriceImpactSeverity = 'success' | 'caution' | 'warning' | 'danger';

export interface PriceImpact {
    /** Signed percentage; positive means the trade gets less than spot would suggest. */
    percent: number;
    /** Ready-to-render text, including the `<0.01%` case. */
    label: string;
    severity: PriceImpactSeverity;
}

export function priceImpactSeverity(percent: number): PriceImpactSeverity {
    const magnitude = Math.abs(percent);
    if (magnitude < 0.5) return 'success';
    if (magnitude < 1) return 'caution';
    if (magnitude <= 5) return 'warning';
    return 'danger';
}

function formatPercent(percent: number): string {
    const magnitude = Math.abs(percent);
    if (magnitude < 0.01) return '<0.01%';
    if (magnitude < 0.1) return `${percent.toFixed(3)}%`;
    return `${percent.toFixed(2)}%`;
}

/**
 * Compare the simulated output against what the spot price alone would have produced.
 *
 * Returns `null` rather than a zero when the inputs cannot support a figure — a missing
 * price must read as "unknown", never as "no impact".
 */
export function calcPriceImpact(args: {
    actualOutputRao: bigint;
    inputRao: bigint;
    /** TAO rao per whole alpha. */
    spotPriceRao: bigint;
    /** True when selling alpha for TAO, which inverts how spot is applied. */
    isSelling: boolean;
}): PriceImpact | null {
    const { actualOutputRao: actual, inputRao: input, spotPriceRao: spot } = args;
    if (input <= 0n || actual <= 0n || spot <= 0n) return null;

    // What spot alone would have given, as an exact fraction of rao: selling multiplies by
    // the price, buying divides by it. Only the percentage shown is a float.
    const [expectedN, expectedD] = args.isSelling
        ? [input * spot, RAO_PER_TAO]
        : [input * RAO_PER_TAO, spot];
    if (expectedN <= 0n) return null;
    // expected / actual − 1, in millionths of a percent, then to a figure for the screen.
    const scale = 100_000_000n;
    const percent =
        Number((expectedN * scale) / (expectedD * actual) - scale) / Number(scale / 100n);
    if (!Number.isFinite(percent)) return null;

    return { percent, label: formatPercent(percent), severity: priceImpactSeverity(percent) };
}

/** One opening line of the details' price card: a traded token and its price in τ. */
export interface SwapPriceRow {
    readonly key: 'source' | 'dest' | 'rate';
    /** The token whose price this is, by the name the pair header already uses. */
    readonly label: string;
    /** "0.0542 τ" — the pool's spot price, the figure every other list in the app quotes. */
    readonly value: string;
    /**
     * False when this price is not the pool's, read now: the chain's from before, or the
     * backend's. The row then wears the warning. Absent on rows frozen before it existed —
     * which says nothing either way.
     */
    readonly live?: boolean;
}

/** A selected subnet's spot, independent of the trade route or entered amount. */
export function subnetSpotPrice(
    netuid: number,
    prices: Readonly<Record<string, bigint>>,
    sources: Readonly<Record<string, SpotPriceSource>>
): Pick<SwapPriceRow, 'value' | 'live'> | null {
    const priceRao = prices[String(netuid)];
    if (priceRao === undefined || priceRao <= 0n) return null;
    return {
        value: `${formatSwapAmount(Number(priceRao) / 1e9)} ${isolateUnit(TAO_SYMBOL)}`,
        live: sources[String(netuid)] === 'live',
    };
}

/**
 * The Price card opens with each traded alpha's own price in τ — how the ecosystem
 * quotes a subnet everywhere else. A τ side has no row: its price is the unit itself.
 * A missing price contributes no row rather than a dash — the impact rows carry
 * the card while prices load.
 *
 * The rate closes the list, and only for a pair of two subnets: what one unit sold
 * buys of the unit bought — the two τ prices divided, source over destination. A pair
 * with a τ side already states its rate as the subnet's own price row (the ecosystem
 * prices everything in τ), and a Rate line there would say one figure twice. Spot,
 * never the quote: the quote's own drift is the impact rows' story.
 */
export function swapPriceRows(args: {
    plan: QuotePlan;
    /** The same spot map the quote and the impact are measured against, in rao. */
    prices: Readonly<Record<string, bigint>>;
    /** Where each of those prices came from. */
    sources: Readonly<Record<string, SpotPriceSource>>;
    sourceName: string;
    destName: string;
    /** The symbols amounts are counted in — τ for the TAO side, the subnet's own else. */
    sourceSymbol: string;
    destSymbol: string;
}): SwapPriceRow[] {
    if (args.plan.kind !== 'legs') return [];
    const rows: SwapPriceRow[] = [];
    const push = (key: 'source' | 'dest', netuid: number | null, label: string) => {
        if (netuid === null) return;
        const price = subnetSpotPrice(netuid, args.prices, args.sources);
        if (price) rows.push({ key, label, ...price });
    };
    push('source', args.plan.source, args.sourceName);
    push('dest', args.plan.dest, args.destName);
    const { sourcePriceRao, destPriceRao } = planLegPrices(args.plan, args.prices);
    if (
        args.plan.source !== null &&
        args.plan.dest !== null &&
        sourcePriceRao > 0n &&
        destPriceRao > 0n
    ) {
        rows.push({
            key: 'rate',
            label: 'Rate',
            value: `1 ${isolateUnit(args.sourceSymbol)} = ${formatSwapAmount(
                Number(sourcePriceRao) / Number(destPriceRao)
            )} ${isolateUnit(args.destSymbol)}`,
        });
    }
    return rows;
}

/** One line of the details' price card: which pool, how far it moves, in which band. */
export interface PriceImpactRow {
    readonly key: 'source' | 'dest';
    readonly label: string;
    readonly value: string;
    readonly severity?: PriceImpactSeverity;
}

/**
 * The price impact lines for a trade, the live sheet's and the frozen review's alike.
 *
 * Which pools are crossed comes from the plan — the route — not from which figures landed,
 * so a figure that could not be read does not turn "Source price impact" into "Price
 * impact". Named as the extension names them. `settled`: the quote behind the figures has
 * landed; before that a missing figure is on its way ("…"), after it, it is unknown ("—").
 */
export function priceImpactRows(args: {
    plan: QuotePlan;
    source: PriceImpact | null;
    dest: PriceImpact | null;
    settled: boolean;
}): PriceImpactRow[] {
    const hasSource = quoteHasSourceImpact(args.plan);
    const hasDest = quoteHasDestImpact(args.plan);
    const both = hasSource && hasDest;
    const row = (key: 'source' | 'dest', label: string, impact: PriceImpact | null) => ({
        key,
        label,
        value: impact?.label ?? (args.settled ? '—' : '…'),
        severity: impact?.severity,
    });
    const rows: PriceImpactRow[] = [];
    if (hasSource)
        rows.push(row('source', both ? 'Source price impact' : 'Price impact', args.source));
    if (hasDest) rows.push(row('dest', both ? 'Dest. price impact' : 'Price impact', args.dest));
    return rows;
}
