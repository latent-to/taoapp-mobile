/**
 * The one walk over a run of blocks, for every place that looks through them for something —
 * an extrinsic's verdict, a settled range's absence, a pure's creation. Each block is a round trip
 * or two, so the next few are read while the earlier ones are looked at; what is found is still
 * found in height order, exactly as a block-by-block walk would find it.
 */

/** Blocks read ahead at most: enough to hide the round trips, few enough not to flood a node. */
export const BLOCKS_READ_AT_ONCE = 8;

/**
 * Walks `from`..`to` in height order. `read` may run for up to `atOnce` heights ahead of the one
 * visited; `visit` sees every height strictly in order and returns `'stop'` to end the walk (the
 * reads still running are let go). A failed read fails the walk at its own height, as a serial
 * walk would. Resolves to the height it stopped at, or null when it went to the end.
 */
export async function walkHeights<T>(
    from: number,
    to: number,
    read: (height: number) => Promise<T>,
    visit: (height: number, value: T) => 'stop' | 'go',
    atOnce: number = BLOCKS_READ_AT_ONCE
): Promise<number | null> {
    const reading = new Map<number, Promise<T>>();
    let next = from;
    for (let height = from; height <= to; height++) {
        while (next <= to && reading.size < Math.max(1, atOnce)) {
            const ahead = read(next);
            // Only the height being visited answers for a failure; one read ahead is let go.
            ahead.catch(() => undefined);
            reading.set(next, ahead);
            next += 1;
        }
        const value = await reading.get(height)!;
        reading.delete(height);
        if (visit(height, value) === 'stop') return height;
    }
    return null;
}
