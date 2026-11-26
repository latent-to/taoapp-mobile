/**
 * What actually happened to an encrypted swap.
 *
 * An encrypted submission is two extrinsics, and only one of them is the trade. The
 * wrapper is a courier: it can be included, charged for, and still leave the trade undone,
 * because the block author who included it may not have been able to open it. Watching the
 * wrapper alone reports success for trades that never ran; watching only the trade cannot
 * say whether anything was charged.
 *
 * So both are watched, and this decides what the pair means. Kept pure because the wording
 * it drives is on the money path — the user is told whether they paid for nothing.
 *
 * The order is not a choice: the author pushes the wrapper and then the decrypted trade
 * into the *same* block, so once the wrapper's block is known the trade is either in it or
 * a block or two behind it, never far away.
 */

/**
 * Just enough of a chain lookup for this decision; the client type carries more.
 *
 * The two ways of not finding something are kept apart on purpose. "Absent" is a fact
 * about the chain; "unknown" is a fact about us — the app was closed, the deadline passed,
 * the connection dropped. Only the first supports saying anything about money.
 */
export type WatchedOutcome =
    | { status: 'included'; dispatchSuccess: true }
    | { status: 'included'; dispatchSuccess: false; message: string; errorName?: string }
    | { status: 'absent' }
    | { status: 'unknown' };

/**
 * A lookup's answer with where it was found, when it was: the block, and the extrinsic's
 * place in it — what reading back its events needs.
 */
export type WatchedLookup = WatchedOutcome & {
    blockNumber?: number;
    blockHash?: string;
    extrinsicIndex?: number;
};

export type ShieldOutcome =
    /** The trade ran. */
    | { status: 'executed' }
    /** The trade ran and the chain rejected it — slippage, a limit price, a balance. */
    | { status: 'trade_failed'; message: string; errorName?: string }
    /**
     * The wrapper never reached a block, so no author ever saw it. Its era ran out and it
     * was dropped from the pool. Nothing was charged and retrying is safe.
     */
    | { status: 'wrapper_never_landed' }
    /**
     * The wrapper reached a block but the trade inside it did not run: the author that
     * included it could not decrypt it. The wrapper's own fee was spent; the trade was not.
     */
    | { status: 'wrapper_landed_trade_did_not' }
    /**
     * We stopped looking before the chain had answered.
     *
     * Says nothing about fees, because nothing is known about them. Guessing here is what
     * turns a charged transaction into a reassuring "nothing was charged".
     */
    | { status: 'undetermined' };

export function resolveShieldOutcome(
    wrapper: WatchedOutcome,
    /** Only looked up when the wrapper landed — there is nowhere to look otherwise. */
    inner: WatchedOutcome | null
): ShieldOutcome {
    if (wrapper.status === 'unknown') return { status: 'undetermined' };
    if (wrapper.status === 'absent') return { status: 'wrapper_never_landed' };
    if (!wrapper.dispatchSuccess) {
        // `submit_encrypted` only checks the signature and emits an event, so this is rare
        // — but a wrapper the runtime rejected carried the trade nowhere.
        return { status: 'wrapper_never_landed' };
    }
    if (inner === null || inner.status === 'unknown') return { status: 'undetermined' };
    if (inner.status === 'absent') return { status: 'wrapper_landed_trade_did_not' };
    return inner.dispatchSuccess
        ? { status: 'executed' }
        : { status: 'trade_failed', message: inner.message, errorName: inner.errorName };
}

/**
 * How long to keep looking for the trade once the wrapper's block is known.
 *
 * The author puts the trade in the wrapper's own block, so this is slack rather than a
 * search: three blocks is what the browser extension allows, and anything beyond it means
 * the trade is not coming rather than that it is late.
 */
export const SHIELD_INNER_SCAN_BLOCKS = 3;

/**
 * How long a wrapper can still be included.
 *
 * Its era is eight blocks, so past that it is gone from the pool whether or not anyone
 * looked. The margin covers a block or two of clock skew between us and the chain.
 */
export const SHIELD_WRAPPER_BLOCK_WINDOW = 8;
export const SHIELD_WRAPPER_BLOCK_MARGIN = 2;
