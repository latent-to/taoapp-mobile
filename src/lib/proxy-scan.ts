/**
 * "Find my proxies" (§4): every proxy list on chain, read once on one finalized block, for
 * the accounts this device can act for — directly, or through up to four hops of proxies and the
 * multisigs it holds. Only on the person's explicit action, and only offers: nothing is added
 * until they pick one, and each pick is proven again (`proveRoutes`).
 *
 * Bounded: pages of keys, a page budget, a signal that stops it between pages. A reader that
 * fails mid-way (a reconnect, another network) fails the scan; the caller starts it again from
 * the top, never from a half-read list. Pure over the reader it is handed.
 */
import {
    publicKeyOf,
    readProxies,
    type PinnedStateReader,
    type ProxyRelation,
    type PublicKeyHex,
} from './proxy-relations';
import { MAX_ROUTE_HOPS } from './route-snapshot';

/** Keys asked for per page: a node's `state_getKeysPaged` caps it at 1000. */
export const SCAN_PAGE = 256;
/** Pages read at most: more than every proxy list on Finney many times over. */
export const SCAN_MAX_PAGES = 400;

export interface ProxyOffer {
    /** The account that could be acted for. */
    readonly real: PublicKeyHex;
    /** Its relation to the account one hop nearer this device. */
    readonly via: ProxyRelation;
    /** Hops from this device's own keys or multisigs: 1 for a direct delegate. */
    readonly hops: number;
}

export interface ScanResult {
    readonly blockHash: string;
    readonly offers: readonly ProxyOffer[];
    /** False when the page budget ran out: an account may exist that is not offered. */
    readonly complete: boolean;
}

export class ScanCancelledError extends Error {
    constructor() {
        super('The search was stopped.');
        this.name = 'ScanCancelledError';
    }
}

export async function scanForProxies(
    reader: PinnedStateReader,
    input: {
        /** This device's keys and the multisigs it holds definitions for. */
        readonly from: readonly string[];
        /** Whether a proxy type allows anything: a deprecated or unknown one is never offered. */
        readonly usable: (proxyType: string) => boolean;
        readonly signal?: AbortSignal;
        readonly onProgress?: (progress: { readonly accounts: number }) => void;
        readonly pageSize?: number;
        readonly maxPages?: number;
    }
): Promise<ScanResult> {
    const pageSize = input.pageSize ?? SCAN_PAGE;
    const maxPages = input.maxPages ?? SCAN_MAX_PAGES;
    const prefix = reader.storage.key('Proxy', 'Proxies');
    /** Every relation read, by its delegate. */
    const byDelegate = new Map<PublicKeyHex, { real: PublicKeyHex; relation: ProxyRelation }[]>();
    let accounts = 0;
    let complete = false;
    // The next page's keys are asked for while this page's proxies are read.
    let nextKeys: Promise<string[]> | null = null;
    for (let page = 0; page < maxPages && (page === 0 || nextKeys); page++) {
        if (input.signal?.aborted) throw new ScanCancelledError();
        const keys: string[] = await (nextKeys ?? reader.getKeysPaged(prefix, pageSize, prefix));
        if (input.signal?.aborted) throw new ScanCancelledError();
        nextKeys =
            keys.length === pageSize && page + 1 < maxPages
                ? reader.getKeysPaged(prefix, pageSize, keys[keys.length - 1])
                : null;
        // A page ahead that fails is answered for when it is reached, never before.
        nextKeys?.catch(() => undefined);
        if (keys.length > 0) {
            const reals = keys.map(
                key => reader.storage.keyArgs('Proxy', 'Proxies', key)[0] as string
            );
            const lists = await readProxies(reader, reals);
            for (const [real, list] of lists) {
                for (const relation of list.relations) {
                    if (!input.usable(relation.proxyType)) continue;
                    const edges = byDelegate.get(relation.delegate) ?? [];
                    edges.push({ real, relation });
                    byDelegate.set(relation.delegate, edges);
                }
            }
            accounts += keys.length;
            input.onProgress?.({ accounts });
        }
        if (keys.length < pageSize) {
            complete = true;
            break;
        }
    }

    // Outward from this device, nearest first: an account reached at two depths is offered at
    // the nearer, through its first relation there.
    const own = new Set(input.from.map(publicKeyOf));
    const reached = new Set(own);
    const offers: ProxyOffer[] = [];
    let frontier = [...own];
    for (let hops = 1; hops <= MAX_ROUTE_HOPS && frontier.length > 0; hops++) {
        const next: PublicKeyHex[] = [];
        for (const delegate of frontier) {
            for (const { real, relation } of byDelegate.get(delegate) ?? []) {
                if (reached.has(real)) continue;
                reached.add(real);
                offers.push({ real, via: relation, hops });
                next.push(real);
            }
        }
        frontier = next;
    }
    return { blockHash: reader.blockHash, offers, complete };
}
