/**
 * What a signature costs, said one way in every review: Send, Swap, the site sheet,
 * the account operations and Pending all list a route's costs from this one builder — no host
 * keeps a table of labels of its own.
 *
 * Labels are nouns; each fee says when it is paid ("Fee now · announcement", "Fee later · when
 * it runs") and each deposit, behind its (?), what holds it and until when. The payer is named
 * per line when the fees fall on different accounts; when one account pays every fee, it is
 * named once, on a last "Paid from" row. A total sums fees only — every network fee is in τ,
 * deposits and refunds are never added to it — and appears only with two fee lines or more. All
 * figures stay rao (`bigint`) until they are words (Amount Invariant).
 */
import { formatFeeAmount } from './fee-breakdown';
import type { HelpTopicId } from './help-topics';
import type { PublicKeyHex } from './proxy-relations';
import type { StageKind } from './route-calls';
import { sameCostSource, type CostLine, type CostWarning } from './route-costs';

/** What a row is, so a host that frames its own total (Swap's card) can tell them apart. */
export type CostRowKind = 'amount' | 'fee' | 'deposit' | 'refund' | 'total' | 'payer';

export interface CostRow {
    readonly label: string;
    readonly value: string;
    readonly help?: HelpTopicId;
    /** Who pays it, when the label alone does not say. */
    readonly note?: string;
    /** A cost the account may be short of when it is taken: the (!) beside its label. */
    readonly warning?: HelpTopicId;
    readonly kind: CostRowKind;
    /** The account a payer row names, drawn as every account in a line is (identicon, name). */
    readonly account?: PublicKeyHex;
}

const FEES = new Set<CostLine['kind']>(['fee', 'envelope-fee']);

/** Each deposit's label and the topic that says when it comes back. */
const DEPOSITS: Partial<
    Record<CostLine['kind'], { readonly label: string; readonly help: HelpTopicId }>
> = {
    'announcement-deposit': { label: 'Announcement deposit', help: 'announcement-deposit' },
    'multisig-deposit': { label: 'Multisig deposit', help: 'multisig-deposit' },
    'proxy-deposit': { label: 'Proxy deposit', help: 'proxy-deposit' },
    'pure-deposit': { label: 'Pure proxy deposit', help: 'pure-deposit' },
};

export function routeCostRows(input: {
    readonly lines: readonly CostLine[];
    /** The kind of each stage the lines name by index; null for a review with no route. */
    readonly stages: readonly StageKind[] | null;
    readonly labelOf: (account: PublicKeyHex) => string;
    /** The host's own (?) for its network fee: a transfer's, a swap's or a site's. */
    readonly networkHelp?: HelpTopicId;
    /** Whether the intent's amount is listed among the costs (Pending, the account operations). */
    readonly withAmount?: boolean;
    /** An announcing route's wait ("1 day", `routeAnnounceWait`), said on its later fee. */
    readonly wait?: string | null;
    /** Incremental shortfalls attributed to exact cost sources. */
    readonly warnings?: readonly CostWarning[];
}): CostRow[] {
    // In τ alone, in every host: a cost is what the chain takes, and the chain counts in τ.
    const figure = formatFeeAmount;
    const fees = input.lines.filter(line => FEES.has(line.kind));
    const later = (line: CostLine) => line.phase === 'future';
    const funding = (line: CostLine) => {
        const warning = input.warnings?.find(entry => sameCostSource(entry.source, line));
        return warning
            ? {
                  warning:
                      warning.reason === 'multisig-announcement'
                          ? ('announcement-deposit-short' as const)
                          : ('run-funds-short' as const),
                  note: `Snapshot top-up for ${input.labelOf(line.account)}: ${figure(warning.rao)}`,
              }
            : {};
    };
    const payers = new Set(fees.filter(line => !later(line)).map(line => line.account));
    const onePayer = payers.size === 1 ? [...payers][0] : null;

    const feeLabel = (line: CostLine): { label: string; help?: HelpTopicId } => {
        if (line.kind === 'envelope-fee')
            return { label: 'Network fee · envelope', help: 'swap-envelope-fee' };
        if (later(line)) return { label: 'Fee later · when it runs', help: 'fee-later' };
        const stage = input.stages?.[line.stage];
        if (stage === 'announce') return { label: 'Fee now · announcement' };
        if (stage === 'open-multisig' || stage === 'open-step')
            return { label: 'Fee now · opening', help: 'fee-now-opening' };
        return { label: 'Network fee', ...(input.networkHelp ? { help: input.networkHelp } : {}) };
    };

    const rows: CostRow[] = [];
    if (input.withAmount) {
        for (const line of input.lines.filter(entry => entry.kind === 'intent-spend')) {
            rows.push({
                label: later(line) ? 'Amount later' : 'Amount',
                value: figure(line.rao),
                kind: 'amount',
                ...funding(line),
            });
        }
    }
    for (const line of fees) {
        const { label, help } = feeLabel(line);
        rows.push({
            label,
            value: figure(line.rao),
            ...(help ? { help } : {}),
            kind: 'fee',
            ...(later(line)
                ? {
                      note: input.wait
                          ? // A multisig announces at its last approval: the wait starts there.
                            input.stages?.includes('open-multisig')
                              ? `${input.wait} after the last approval, paid by whoever runs it`
                              : `After ${input.wait}, paid by whoever runs it`
                          : 'Paid by whoever runs it',
                  }
                : onePayer === null
                  ? { note: `Paid by ${input.labelOf(line.account)}` }
                  : {}),
            ...funding(line),
        });
    }
    for (const line of input.lines) {
        const deposit = DEPOSITS[line.kind];
        if (!deposit) continue;
        rows.push({
            label: later(line) ? `${deposit.label} later` : deposit.label,
            value: figure(line.rao),
            help: deposit.help,
            ...funding(line),
            kind: 'deposit',
        });
    }
    for (const line of input.lines.filter(entry => entry.kind === 'refund')) {
        rows.push({
            label: `Returned ${later(line) ? 'later ' : ''}to ${input.labelOf(line.account)}`,
            value: figure(line.rao),
            kind: 'refund',
        });
    }
    if (fees.length >= 2) {
        rows.push({
            label: 'Total fees',
            value: figure(fees.reduce((sum, line) => sum + line.rao, 0n)),
            kind: 'total',
        });
    }
    // A routed signature names the one account that pays; a direct one is paid by itself.
    if (onePayer !== null && input.stages !== null) {
        rows.push({
            label: 'Paid from',
            value: input.labelOf(onePayer),
            kind: 'payer',
            account: onePayer,
        });
    }
    return rows;
}

/**
 * What a costs card shows (Swap's): folded, what it holds — deposits and refunds stay
 * in sight, they are not fees — and the total of the fees; unfolded, every part too. A total
 * only where there are two fees or more to sum, or the card is folded (the extension's rule:
 * one fee restated as its total is the same figure twice). "Costs" once it holds a deposit or a
 * refund, else "Fees". The payer comes last, under the total.
 */
export function costCardShape<T extends { readonly kind?: CostRowKind }>(
    rows: readonly T[],
    expanded: boolean
): {
    readonly title: 'Costs' | 'Fees';
    readonly parts: readonly T[];
    readonly total: boolean;
    readonly payer: readonly T[];
} {
    const kept = rows.filter(row => row.kind !== 'total');
    const holds = kept.filter(row => row.kind === 'deposit' || row.kind === 'refund');
    const fees = kept.filter(row => (row.kind ?? 'fee') === 'fee');
    const others = kept.filter(row => row.kind === 'amount');
    return {
        title: holds.length > 0 ? 'Costs' : 'Fees',
        parts: expanded ? [...others, ...fees, ...holds] : holds,
        total: !(expanded && fees.length === 1),
        payer: kept.filter(row => row.kind === 'payer'),
    };
}
