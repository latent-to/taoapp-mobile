/**
 * A swap's fee, part by part, as the details sheet and the review list it.
 *
 * The estimator knows the parts by kind and payer (`fee.ts`); this names them for the
 * reader and, when two accounts split the bill, says who pays which line. Built from the
 * same fields for the live estimate and the frozen review, so the two cannot describe one
 * trade's cost differently.
 */
import type { CostLine } from '../route-costs';
import type { CostRowKind } from '../route-cost-rows';
import type { SwapFeeComponent } from './fee';
import { formatFeeAmount } from '../fee-breakdown';
import type { PublicKeyHex } from '../proxy-relations';
import type { HelpTopicId } from '../help-topics';

const COST_LABELS: Record<SwapFeeComponent['kind'], string> = {
    network: 'Network fee',
    relay_charge: 'TAOApp relay fee',
    wrapper: 'Encryption fee',
};

/** Each part's own explanation, so a costs list never shows a figure it cannot explain. */
const COST_HELP: Record<SwapFeeComponent['kind'], HelpTopicId> = {
    network: 'swap-network-fee',
    relay_charge: 'swap-relay-charge',
    wrapper: 'swap-envelope-fee',
};

export interface SwapCostRow {
    readonly label: string;
    readonly value: string;
    readonly help?: HelpTopicId;
    /** Who pays this line, when it is not the trading account alone. */
    readonly note?: string;
    /** A route's rows say what each is (`routeCostRows`); a swap's own are all fees. */
    readonly kind?: CostRowKind;
    /** A route's cost the account may be short of when it is taken (`routeCostRows`). */
    readonly warning?: HelpTopicId;
    /** The account a route's payer row names (`routeCostRows`). */
    readonly account?: PublicKeyHex;
}

/**
 * The costs card's lines: each fee in plain words with its (?), and — only when two
 * accounts split the bill — which account pays that line, right under its name. One
 * list that sums to the total; nothing else in the card to add up.
 */
export function swapCostRows(
    components: readonly SwapFeeComponent[],
    names: SwapFeePayerNames
): SwapCostRow[] {
    const payerName = (payer: SwapFeeComponent['payer']) =>
        payer === 'relay_account' ? (names.relayAccount ?? 'Relay account') : names.trader;
    const split = new Set(components.map(part => part.payer)).size > 1;
    return components.map(part => ({
        label: COST_LABELS[part.kind],
        // In τ alone: the sheet states every figure in τ (2026-10-27).
        value: formatFeeAmount(part.amountRao),
        help: COST_HELP[part.kind],
        note: split ? `Paid by ${payerName(part.payer)}` : undefined,
    }));
}

export interface SwapFeePayerNames {
    /** The trading account, as the app names it. */
    readonly trader: string;
    /** The relay account, when one pays; its name, or null when it is not known. */
    readonly relayAccount: string | null;
}

/** The fee lines of a swap signed through a route: what each account on it pays. */
const ROUTED_FEES = new Set<CostLine['kind']>(['fee', 'envelope-fee']);

/** What a routed swap's fees add up to, in rao: its card's total, never a deposit. */
export function routedFeeTotalRao(lines: readonly CostLine[]): bigint {
    return lines
        .filter(line => ROUTED_FEES.has(line.kind))
        .reduce((sum, line) => sum + line.rao, 0n);
}
