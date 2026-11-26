/**
 * A chain of accounts as the path view draws it, the way every path in the app reads: from the
 * account the call runs as, at the top, down to the account that acts — the key that signs, or
 * the one that announced the call — each link between two said in words. Pure: `CallPath` and
 * the one-line route (`RouteLine`) both draw it, in the same words.
 */
import { groupThousands } from './group-thousands';
import type { PublicKeyHex } from './proxy-relations';
import type { RouteHop } from './route-preferences';

/**
 * A link's words, written ("Any proxy · delay 7,200 blk") or spoken ("Any proxy, delay 7,200
 * blocks"): its proxy type said as one — a bare "Any" reads as anything — and its delay when it
 * has one, or "multisig".
 */
export function pathLinkWords(hop: RouteHop, form: 'written' | 'spoken' = 'written'): string {
    if (hop.kind === 'multisig') return 'multisig';
    // Several ways to run an announcement: its ways are listed beside it, not one of them here.
    if (hop.proxyType === 'announced') return 'announced';
    // A type not read is "proxy" already.
    const type = hop.proxyType === 'proxy' ? 'proxy' : `${hop.proxyType} proxy`;
    if (hop.delay <= 0) return type;
    return form === 'spoken'
        ? `${type}, delay ${delayBlocks(hop.delay, 'spoken')}`
        : `${type} · delay ${delayBlocks(hop.delay, 'written')}`;
}

/** A delay in blocks: "7,200 blk" written, "7,200 blocks" spoken. */
export function delayBlocks(blocks: number, form: 'written' | 'spoken' = 'written'): string {
    const count = groupThousands(String(blocks));
    if (form === 'written') return `${count} blk`;
    return `${count} ${blocks === 1 ? 'block' : 'blocks'}`;
}

export interface PathStep {
    readonly account: PublicKeyHex;
    /** The link from the account under it, which signs for this one; none on the last. */
    readonly link: string | null;
    /** The same link as it is spoken: commas, not the line's marks. */
    readonly spoken: string | null;
}

/**
 * The steps top to bottom, from a route as the resolver lists it (`hops[0]` touches the account
 * the call runs as; `accounts` that account first, the one that acts last). Empty when there is
 * no link.
 */
export function pathSteps(
    hops: readonly RouteHop[],
    accounts: readonly PublicKeyHex[]
): PathStep[] {
    if (hops.length === 0 || accounts.length !== hops.length + 1) return [];
    return accounts.map((account, at) => ({
        account,
        link: at < hops.length ? pathLinkWords(hops[at]) : null,
        spoken: at < hops.length ? pathLinkWords(hops[at], 'spoken') : null,
    }));
}

/** A path folded to one line: the account the call runs as, the one that acts, the count between. */
export interface CollapsedPath {
    readonly first: PublicKeyHex;
    /** Null when the path is the one account. */
    readonly last: PublicKeyHex | null;
    readonly between: number;
}

/** "Treasury ← +1 ← Main": a path of one or two accounts folds nothing. */
export function collapsedPath(accounts: readonly PublicKeyHex[]): CollapsedPath | null {
    if (accounts.length === 0) return null;
    return {
        first: accounts[0],
        last: accounts.length > 1 ? accounts[accounts.length - 1] : null,
        between: Math.max(0, accounts.length - 2),
    };
}
