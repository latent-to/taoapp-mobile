/**
 * The chooser's tree: the resolver's complete chains folded by common
 * prefixes, plus the snapshot's edges no chain goes through — dead ends, unread accounts and
 * the depth cap — so every step shows what is live below it, and what is not, with why. A
 * budget-cut branch reads as "not fully checked", never as dead: a signable route is never
 * hidden as one. Pure over what `resolveRoutes` and the snapshot already hold: zero extra
 * chain reads.
 */
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import type { RouteHop } from './route-preferences';
import {
    routeEdgesOf,
    type HopMode,
    type LeafKind,
    type ResolvedRoute,
    type RouteBlock,
} from './route-resolver';
import type { MultisigDefinition, RouteSnapshot } from './route-snapshot';

/**
 * What one step's option is: signable below, judged and refused below, honestly nothing below
 * (every account behind it read, no key found), not read (a budget cut it), or standing at the
 * depth cap (listed, never walked further).
 */
export type FoldEdgeKind = 'live' | 'blocked' | 'dead-end' | 'unread' | 'depth-capped';

export interface FoldEdge {
    readonly hop: RouteHop;
    readonly mode: HopMode;
    /** The account this step hands the signing to. */
    readonly account: PublicKeyHex;
    readonly kind: FoldEdgeKind;
    /** Index into the routes of the best signable chain through this edge; null when none. */
    readonly bestLive: number | null;
    /** A chain that ends right here with a local key: its index; null when none does. */
    readonly leafChain: number | null;
    /** The most specific refusal among the chains below, when every one is blocked. */
    readonly reason: RouteBlock | null;
    /** The next step's choices; null where the tree is not grown. */
    readonly node: FoldNode | null;
}

export interface FoldNode {
    readonly account: PublicKeyHex;
    /** Structural reach of the judged chains, independent of this intent's filter verdict. */
    readonly signsAtOnce: boolean;
    readonly signsAlone: boolean;
    readonly edges: readonly FoldEdge[];
}

/**
 * The reason the user can act on wins. A concrete chain verdict first, then the facts of
 * this call's announcements, then composition, then the generic could-not-build ones.
 */
const BLOCK_ORDER: readonly RouteBlock['kind'][] = [
    'refused',
    'already-announced',
    'too-many-announcements',
    'veto-would-wait',
    'announce-outside-collect',
    'announce-twice',
    'collect-in-collect',
    'shield-under-route',
    'payer-unknown',
    'unbuildable',
];

const specificity = (block: RouteBlock) => {
    const at = BLOCK_ORDER.indexOf(block.kind);
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
};

export function mostSpecificBlock(blocks: readonly RouteBlock[]): RouteBlock | null {
    let best: RouteBlock | null = null;
    for (const block of blocks) {
        if (!best || specificity(block) < specificity(best)) best = block;
    }
    return best;
}

/** The exact step equality the fold matches chains to edges by (both come from one builder). */
function sameStep(a: RouteHop, b: RouteHop): boolean {
    if (a.kind === 'proxy' && b.kind === 'proxy') {
        return (
            a.real === b.real &&
            a.delegate === b.delegate &&
            a.proxyType === b.proxyType &&
            a.delay === b.delay
        );
    }
    if (a.kind === 'multisig' && b.kind === 'multisig') {
        return a.multisig === b.multisig && a.signatory === b.signatory;
    }
    return false;
}

export interface FoldInput {
    /** Every chain the resolver judged, in its total order, blocked ones included. */
    readonly routes: readonly ResolvedRoute[];
    /** The search hit a budget: an edge with no judged chain is unknown, not dead. */
    readonly truncated: boolean;
    readonly snapshot: RouteSnapshot;
    /** The definitions this phone holds, as the resolver was given them. */
    readonly multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>;
    /** A local key can end an unjudged branch even when it has no onward relations. */
    readonly leaves?: ReadonlyMap<PublicKeyHex, LeafKind>;
}

/** The tree of steps from the target account down, one node per "who signs for X?" question. */
export function foldRoutes(input: FoldInput): FoldNode {
    const { routes, snapshot, truncated } = input;
    const multisigs = new Map(
        [...input.multisigs].map(([account, definition]) => [publicKeyOf(account), definition])
    );

    const build = (
        account: PublicKeyHex,
        depth: number,
        path: readonly PublicKeyHex[],
        through: readonly number[]
    ): FoldNode => {
        const edges: FoldEdge[] = [];
        for (const edge of routeEdgesOf(account, snapshot, multisigs)) {
            if (path.includes(edge.next)) continue;
            const chains = through.filter(index => {
                const hops = routes[index].hops;
                return hops.length > depth && sameStep(hops[depth], edge.hop);
            });
            const live = chains.filter(index => routes[index].block === null);
            // The chain that ends right here: a signable one first, else any judged one.
            const leaf =
                chains.find(
                    index => routes[index].hops.length === depth + 1 && routes[index].block === null
                ) ??
                chains.find(index => routes[index].hops.length === depth + 1) ??
                null;
            const deeper = chains.some(index => routes[index].hops.length > depth + 1);
            let kind: FoldEdgeKind;
            if (live.length > 0) kind = 'live';
            else if (chains.length > 0) kind = 'blocked';
            else if (depth + 1 >= snapshot.maxHops) {
                // A key right here would have been a judged chain; deeper was never searched.
                kind = 'depth-capped';
            } else if (snapshot.proxies.has(edge.next)) {
                // Read, no chain: honestly nothing below — unless a budget cut the search
                // while this account still had unwalked ways out of it.
                const onward = routeEdgesOf(edge.next, snapshot, multisigs).some(
                    next => !path.includes(next.next) && next.next !== edge.next
                );
                kind =
                    truncated && (onward || input.leaves?.has(edge.next)) ? 'unread' : 'dead-end';
            } else if (snapshot.reached.has(edge.next)) kind = 'depth-capped';
            else kind = 'unread';
            const reason =
                kind === 'blocked'
                    ? mostSpecificBlock(
                          chains
                              .map(index => routes[index].block)
                              .filter((block): block is RouteBlock => block !== null)
                      )
                    : null;
            const node =
                deeper && (kind === 'live' || kind === 'blocked')
                    ? build(edge.next, depth + 1, [...path, edge.next], chains)
                    : null;
            edges.push({
                hop: edge.hop,
                mode: edge.mode,
                account: edge.next,
                kind,
                bestLive: live.length > 0 ? live[0] : null,
                leafChain: leaf ?? null,
                reason,
                node: node && node.edges.length > 0 ? node : null,
            });
        }
        return {
            account,
            edges,
            signsAtOnce: through.some(index => !routes[index].modes.includes('announce')),
            signsAlone: through.some(index =>
                routes[index].modes.every(mode => mode === 'immediate')
            ),
        };
    };

    const all = routes.map((_route, index) => index);
    return build(snapshot.target, 0, [snapshot.target], all);
}
