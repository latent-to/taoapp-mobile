/**
 * Everything the route resolver needs about the chain around one account, read on one pinned
 * block: who can act for it, through which relations, up to four hops away — and, for every
 * account met, its announcements, its fee consents and the runtime guards over it.
 *
 * Read only through the reader it is handed. A search that would read more than its budget
 * stops and says so (`truncated`): a route it did not see is never assumed absent silently, and
 * an account it did not read has no guard here — which the resolver refuses, never passes.
 */
import {
    publicKeyOf,
    readAnnouncements,
    readProxies,
    readRealPaysFeeConsents,
    readRouteGuards,
    type AccountProxies,
    type DelegateAnnouncements,
    type PinnedStateReader,
    type PublicKeyHex,
    type RouteGuards,
} from './proxy-relations';
import { deriveMultisigAddress } from './wallet-recovery';

/** A multisig this phone holds the definition of: signatories as public keys, sorted or not. */
export interface MultisigDefinition {
    readonly signatories: readonly PublicKeyHex[];
    readonly threshold: number;
}

export interface RouteSnapshot {
    /** The account the snapshot was collected around. */
    readonly target: PublicKeyHex;
    /** The verified chain it was read on. */
    readonly genesisHash: string;
    readonly blockHash: string;
    /** That block's height. */
    readonly blockNumber: number;
    /** The runtime of that block. */
    readonly specVersion: number;
    /** How many hops out it read; a route longer than this was not looked for. */
    readonly maxHops: number;
    /** The multisigs whose held definition it walked: no other definition opens a route on it. */
    readonly multisigs: ReadonlySet<PublicKeyHex>;
    /** Each real's proxy list, for every account read (an empty list when it has none). */
    readonly proxies: ReadonlyMap<PublicKeyHex, AccountProxies>;
    /** Each delegate's announcements, for every delegate within the budget. */
    readonly announcements: ReadonlyMap<PublicKeyHex, DelegateAnnouncements>;
    /** Every `real:delegate` pair within the budget, and whether the real pays the delegate's fees. */
    readonly consents: ReadonlyMap<string, boolean>;
    readonly guards: RouteGuards;
    /** The search hit its budget: some route may exist that this snapshot does not show. */
    readonly truncated: boolean;
    /**
     * Every account the walk reached, read or not. An account named by a read relation that is
     * not here fell past the node budget (unread); one here whose proxy list is not in
     * `proxies` stood at the last depth (listed, not read further) — the fold tells the two
     * apart honestly instead of calling either a dead end.
     */
    readonly reached: ReadonlySet<PublicKeyHex>;
}

// The help topic 'route-depth-cap' says this number in words: change both together.
export const MAX_ROUTE_HOPS = 4;
const DEFAULT_NODE_BUDGET = 256;

/** A fee consent to read: `RealPaysFeeConsentV1(real, delegate)`. */
export interface ConsentPair {
    readonly real: string;
    readonly delegate: string;
}

/**
 * A held definition's signatories — lowercase, each once — when they derive to this very
 * account and can ever reach its threshold; null otherwise, and the definition opens no route.
 */
export function verifiedSignatories(
    account: PublicKeyHex,
    definition: MultisigDefinition | undefined
): PublicKeyHex[] | null {
    if (!definition) return null;
    try {
        const signatories = [...new Set(definition.signatories.map(publicKeyOf))];
        const { threshold } = definition;
        if (!Number.isInteger(threshold) || threshold < 1 || threshold > signatories.length) {
            return null;
        }
        const derived = publicKeyOf(deriveMultisigAddress(signatories, definition.threshold));
        return derived === account ? signatories : null;
    } catch {
        return null;
    }
}

export async function collectRouteSnapshot(
    reader: PinnedStateReader,
    input: {
        readonly target: string;
        readonly multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>;
        readonly maxHops?: number;
        readonly nodeBudget?: number;
        /**
         * Proxy lists read beside the walk, never walked: a real whose mature announcement the
         * target executes (`proxy_announced` judges the relation it names). Waited for only
         * after the walk, so the walk does not wait on what names them.
         */
        readonly alsoProxiesOf?: readonly string[] | Promise<readonly string[]>;
        /**
         * Fee consents read beside the walk's: each proxy inside the call with the account that
         * dispatches it, which continues the route's proxy chain for its fee (spec 482).
         */
        readonly alsoConsentsOf?: readonly ConsentPair[] | Promise<readonly ConsentPair[]>;
        /**
         * Delegates whose announcements are read beside the walk's: one announcing inside
         * the call (its deposit, its list), the delegate of an announcement a third key executes.
         */
        readonly alsoAnnouncementsOf?: readonly string[] | Promise<readonly string[]>;
    }
): Promise<RouteSnapshot> {
    const maxHops = Math.min(input.maxHops ?? MAX_ROUTE_HOPS, MAX_ROUTE_HOPS);
    const budget = input.nodeBudget ?? DEFAULT_NODE_BUDGET;
    const target = publicKeyOf(input.target);
    const multisigs = new Map(
        [...input.multisigs].map(([account, definition]) => [publicKeyOf(account), definition])
    );
    const proxies = new Map<PublicKeyHex, AccountProxies>();
    const walked = new Set<PublicKeyHex>();
    const seen = new Set<PublicKeyHex>([target]);
    const edges: { real: PublicKeyHex; delegate: PublicKeyHex }[] = [];
    let frontier: PublicKeyHex[] = [target];
    let truncated = false;

    for (let depth = 0; depth < maxHops && frontier.length > 0; depth++) {
        const read = await readProxies(reader, frontier);
        const next: PublicKeyHex[] = [];
        const reach = (account: PublicKeyHex) => {
            if (seen.has(account)) return;
            if (seen.size >= budget) {
                truncated = true;
                return;
            }
            seen.add(account);
            next.push(account);
        };
        for (const account of frontier) {
            const list = read.get(account);
            if (!list) throw new Error('A proxy list asked for was not read');
            proxies.set(account, list);
            for (const relation of list.relations) {
                edges.push({ real: account, delegate: relation.delegate });
                reach(relation.delegate);
            }
            const signatories = verifiedSignatories(account, multisigs.get(account));
            if (signatories) walked.add(account);
            for (const signatory of signatories ?? []) reach(signatory);
        }
        frontier = next;
    }
    // Accounts at the last depth are listed but not read further: a hop beyond the cap. A
    // delegate past the budget is not read at all, nor are the edges to it.
    const accounts = [...seen];
    const kept = edges.filter(edge => seen.has(edge.delegate));
    // The target's own announcements too: what it withdraws or executes as a delegate.
    const delegates = [
        ...new Set([
            target,
            ...kept.map(edge => edge.delegate),
            ...((await input.alsoAnnouncementsOf) ?? []).map(publicKeyOf),
        ]),
    ];
    const extra = [...new Set(((await input.alsoProxiesOf) ?? []).map(publicKeyOf))].filter(
        account => !proxies.has(account)
    );
    const consentPairs = [
        ...kept,
        ...((await input.alsoConsentsOf) ?? []).map(pair => ({
            real: publicKeyOf(pair.real),
            delegate: publicKeyOf(pair.delegate),
        })),
    ];
    const [announcements, consenting, guards, extraLists] = await Promise.all([
        readAnnouncements(reader, delegates),
        readRealPaysFeeConsents(reader, consentPairs),
        // A real read beside the walk is the account its announcement runs for: its guards
        // decide whether `proxy_announced` may run, so they are read as the walk's are.
        readRouteGuards(reader, [...accounts, ...extra]),
        extra.length > 0
            ? readProxies(reader, extra)
            : Promise.resolve(new Map<PublicKeyHex, AccountProxies>()),
    ]);
    for (const account of extra) {
        const list = extraLists.get(account);
        if (!list) throw new Error('A proxy list asked for was not read');
        proxies.set(account, list);
    }
    const consents = new Map(
        consentPairs.map(edge => {
            const id = `${edge.real}:${edge.delegate}`;
            return [id, consenting.has(id)] as const;
        })
    );
    return {
        target,
        genesisHash: reader.genesisHash,
        blockHash: reader.blockHash,
        blockNumber: reader.blockNumber,
        specVersion: reader.specVersion,
        maxHops,
        multisigs: walked,
        proxies,
        announcements,
        consents,
        guards,
        truncated,
        reached: seen,
    };
}
