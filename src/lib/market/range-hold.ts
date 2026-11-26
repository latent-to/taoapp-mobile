/**
 * A figure read for a chart range, held while the next range loads (2026-11-01): what was
 * last shown for this network stays in its place — its line quiet, its figures covered — and
 * the new range takes its place when it lands, so nothing moves. Held only on the network it was
 * read on: another network loads from nothing. A range that fails keeps the held layout too,
 * for the host to say so over it.
 */

/** What was last shown for a network: its data and the range it was read for. */
export interface RangeHeld<T, R> {
    readonly identity: string;
    readonly data: readonly T[];
    readonly range: R;
}

export interface RangeHoldView<T, R> {
    /** The last shown, kept for the next reading. */
    readonly next: RangeHeld<T, R> | null;
    /** The next range is loading over what was shown: the held data stands in for it. */
    readonly holding: boolean;
    /** The next range failed over what was shown: its layout stands, its figures do not. */
    readonly failedOver: boolean;
    /** The data on screen and the range it belongs to. */
    readonly data: readonly T[];
    readonly range: R;
}

export function rangeHold<T, R>(
    held: RangeHeld<T, R> | null,
    input: {
        readonly data: readonly T[];
        readonly status: 'ready' | 'loading' | 'failed';
        /** The network the data is read on, without its range (a range-free owner key). */
        readonly identity: string;
        readonly range: R;
    }
): RangeHoldView<T, R> {
    const next =
        input.status === 'ready' && input.data.length > 0
            ? { identity: input.identity, data: input.data, range: input.range }
            : held;
    const over = input.data.length === 0 && next !== null && next.identity === input.identity;
    const holding = over && input.status === 'loading';
    const failedOver = over && input.status === 'failed';
    return {
        next,
        holding,
        failedOver,
        data: holding || failedOver ? next!.data : input.data,
        range: holding || failedOver ? next!.range : input.range,
    };
}
