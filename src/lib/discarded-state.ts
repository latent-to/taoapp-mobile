/**
 * A node's answer that it no longer holds a block's state (a pruned, non-archive node): never read
 * as "not there", which would be a fact about the chain. Pure.
 */

/**
 * The pruned node's own words, and nothing else: what is decided on it for good (a creation no
 * node here can follow) must not rest on a node that only lacks the block (`UnknownBlock`, a
 * lagging member of a pool) or on any client error (4003).
 */
export function isDiscardedStateError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /state already discarded/i.test(message);
}

/** Any answer a pruned node may give for an old block: worth asking the history node instead. */
export function mayBeDiscardedState(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /state already discarded|unknownblock|\(4003\)/i.test(message);
}
