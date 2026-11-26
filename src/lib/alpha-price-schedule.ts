/**
 * When the chain's alpha prices are read, and how long a read counts as the pool's live
 * price. Pure, so every rule the app-wide price feed follows is pinned without a renderer.
 *
 * The feed reads slowly for the whole app (the wallet, the watch) and quickly while the swap
 * form is on screen. Only a fast-cadence read can stay live: a live spot is what sizes a
 * dollar entry and gates a signature, and it must be at most one missed fast poll old.
 */

/** While the swap form is on screen: the spot moves with every block. */
export const ALPHA_PRICE_FAST_POLL_MS = 30_000;
/** Everywhere else: the wallet and the watch, in step with the portfolio's own refresh. */
export const ALPHA_PRICE_SLOW_POLL_MS = 120_000;
/**
 * After a failed read on the swap form, the next try comes this soon rather than at the
 * next poll: a guarded trade waits for a live price, and half a minute is too long to hold
 * a hand. Off the form a failure simply waits for the next slow read.
 */
export const ALPHA_PRICE_RETRY_MS = 5_000;
/**
 * How long a chain spot stays the pool's live price: one missed fast poll plus slack past
 * the poll itself — the rule the TAO/USD feed already follows (`TAO_USD_ENTRY_FRESH_MS`). A
 * glance at Control Centre or a short trip to the background leaves it just as fresh.
 */
export const CHAIN_PRICE_FRESH_MS = ALPHA_PRICE_FAST_POLL_MS * 2 + 30_000;

/** Prices as they were read, stamped with the network generation they belong to. */
export interface ChainPriceRecord {
    readonly generation: number;
    readonly prices: Readonly<Record<string, bigint>>;
    readonly observedAt: number;
    /**
     * The swap form's read after this one failed: the prices still value holdings, but are no
     * longer live — nothing is sized or gated on them until a read succeeds again.
     */
    readonly failedAfter?: true;
}

/** The record for the network now selected, or null: a price never outlives its chain. */
export function currentChainPrices(
    record: ChainPriceRecord | null,
    generation: number
): ChainPriceRecord | null {
    return record !== null && record.generation === generation ? record : null;
}

export function alphaPricePollMs(fast: boolean): number {
    return fast ? ALPHA_PRICE_FAST_POLL_MS : ALPHA_PRICE_SLOW_POLL_MS;
}

/** Whether a read is still the pool's live price. */
export function isChainPriceLive(observedAt: number | null, now: number): boolean {
    return observedAt !== null && now - observedAt <= CHAIN_PRICE_FRESH_MS;
}

/**
 * Whether a start of the cadence (entering it, or coming back to the app) reads at once.
 * The swap form always does. Elsewhere a read is renewed only when it is older than the slow
 * period or one is owed — a tick that fell while the app was away, a reply dropped because
 * it landed then — so a permission prompt or a glance at Control Centre costs no chain read.
 */
export function shouldReadNow(args: {
    readonly fast: boolean;
    readonly observedAt: number | null;
    readonly now: number;
    readonly owed: boolean;
}): boolean {
    return (
        args.fast ||
        args.owed ||
        args.observedAt === null ||
        args.now - args.observedAt > ALPHA_PRICE_SLOW_POLL_MS
    );
}
