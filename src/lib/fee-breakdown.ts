/**
 * The fee figure an operation shows before it is signed — on the swap, the "Transaction
 * details" row.
 *
 * The operation works the figures out; this only decides what state the figure is in and
 * what it reads. Pure, and free of any one operation's rules, so every case is checkable
 * here.
 */
import { TAO_SYMBOL } from './format-utils';
import { groupThousands } from './group-thousands';
import { raoToTaoString } from './swap/amount';

/**
 * - `idle`: there is nothing to price yet — no row at all.
 * - `loading`: being priced, for the operation on screen now.
 * - `error`: could not be priced. Never shown as zero.
 * - `ready`: priced.
 */
export type FeeBreakdownState = 'idle' | 'loading' | 'error' | 'ready';

export function resolveFeeBreakdownState(args: {
    /** There is an operation with an amount to price. */
    applicable: boolean;
    /** The estimate for the operation on screen has not landed yet. */
    loading: boolean;
    totalRao: bigint | null;
}): FeeBreakdownState {
    if (!args.applicable) return 'idle';
    if (args.loading) return 'loading';
    return args.totalRao === null ? 'error' : 'ready';
}

/**
 * A fee to the rao — every place the chain keeps, trailing zeros trimmed. A cost is shown
 * as it will be charged: cut to fewer places it would read less than what leaves the
 * account.
 */
export function formatFeeAmount(rao: bigint): string {
    return `${groupThousands(raoToTaoString(rao))} ${TAO_SYMBOL}`;
}

/** The row's figure. A real zero is a figure; an unknown fee is not, and never reads as one. */
export function feeBreakdownValue(state: FeeBreakdownState, totalRao: bigint | null): string {
    if (state === 'loading') return 'Estimating…';
    if (state === 'ready' && totalRao !== null) return formatFeeAmount(totalRao);
    return 'Unavailable';
}
