/**
 * Whether a key on this phone reaches an account through a proxy or a multisig (§7.9.7):
 * proven on one finalized block (`proveRoutes`), never taken from a stored claim. A watched row
 * proven so sends and trades by its route; an account holding its own key shows its
 * alternatives only when one is proven. The last answer is kept in memory per network and
 * account, so a page opens on it while it is read again; a failed read keeps it.
 */
import { useEffect, useRef, useState } from 'react';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import {
    captureNetworkCacheScope,
    registerNetworkKeyedCaches,
    networkCacheKey,
} from '@/src/lib/network-cache-scope';
import { publicKeyOf, type PublicKeyHex } from '@/src/lib/proxy-relations';
import { signingRowOf } from '@/src/lib/pending-center';
import { proveRoutes } from '@/src/lib/routed-signing';
import type { FoldNode } from '@/src/lib/route-fold';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';

/**
 * `routes`: a route to it is proven. `none`: the chain shows none. `unproven`: none was found,
 * but the search was cut short or the call unreadable — no route to sign by, nor proof that
 * there is none (a site's session keeps the account). `unread`: the read failed and
 * nothing has answered yet (offline, say) — said as such, never as watch-only. `unknown`: not
 * read yet.
 */
export type SigningRouteReach = 'routes' | 'none' | 'unproven' | 'unread' | 'unknown';
type Answer = 'routes' | 'none' | 'unproven';

const lastGood = new Map<string, Answer>();
/**
 * Keys whose read failed with no answer yet: `unread` — no route to sign by, the account switch
 * still offered — rather than "checking" for as long as the phone is offline. Read again on the
 * usual backoff; an answer replaces it.
 */
const failedUnanswered = new Set<string>();
/** Refusals that say nothing about the account: read again, never kept as an answer. */
const TRANSIENT = new Set<string>([
    'filters-unavailable',
    'table-spec-mismatch',
    'snapshot-mismatch',
]);
/** Not found, but not shown absent either. */
const UNPROVEN = new Set<string>(['search-truncated', 'intent-unreadable']);
/** How long a failed read waits before it is asked again; doubled each time, up to the cap. */
const RETRY_MS = 15_000;
const RETRY_CAP_MS = 300_000;
const reading = new Map<string, Promise<Answer>>();
/** Proofs read at once: a list of accounts must not crowd the one socket the app talks through. */
const MAX_PROOFS_AT_ONCE = 3;
let proofsRunning = 0;
const proofsWaiting: (() => void)[] = [];
async function oneProofAtATurn<T>(prove: () => Promise<T>): Promise<T> {
    if (proofsRunning >= MAX_PROOFS_AT_ONCE) {
        await new Promise<void>(resume => proofsWaiting.push(resume));
    } else {
        proofsRunning += 1;
    }
    try {
        return await prove();
    } finally {
        // The turn passes on as it is: the next proof takes this one's place in the count.
        const next = proofsWaiting.shift();
        if (next) next();
        else proofsRunning -= 1;
    }
}
/** Every reader of a key hears a fresh answer, whichever of them read it. */
const answered = new Set<() => void>();
function keepAnswer(key: string, answer: Answer) {
    failedUnanswered.delete(key);
    // Readers are woken only by an answer that changed.
    if (lastGood.get(key) === answer) return;
    lastGood.set(key, answer);
    answered.forEach(listener => listener());
}
/**
 * For an account proven reachable, how its routes sign a veto, a withdrawal or a run. Kept beside
 * the answer, never in it: Send, Swap and the sites sign through a delayed route too, and through a
 * proxy type that refuses these calls (a stake through a Staking proxy); Pending's offers do not.
 */
interface RouteSigning {
    /** A route to it signs at once: none of its hops announcing. */
    readonly signsAtOnce: boolean;
    /**
     * A route to it signs by one signature alone — every hop immediate: what runs a mature
     * announcement, which a multisig on the route could only vote on.
     */
    readonly signsAlone: boolean;
    /**
     * None signing at once, the soonest delay of a proxy that makes one wait: null when one signs
     * at once, none waits, or the search left a branch unread, which may sign at once.
     */
    readonly delay: number | null;
}
const signing = new Map<string, RouteSigning>();

/**
 * Whether a proxy type on the route refused the stand-in call the proof judges (`System.remark`).
 * The chain lets remark and the proxy pallet's veto, withdrawal and run through the same types
 * (subtensor `InfraCommonCalls`), and a multisig's calls through fewer: such a route signs none of
 * them. It still reaches the account, for what its type does allow.
 */
function refusedByFilter(route: ResolvedRoute): boolean {
    return (
        route.block?.kind === 'refused' &&
        !route.block.verdict.allowed &&
        route.block.verdict.reason === 'filtered'
    );
}

/**
 * How a proof's routes sign: the fold's answer, less the routes whose proxy type lets none of these
 * calls through. Every reader below takes it from here.
 */
function routeSigningOf(proof: {
    readonly fold: FoldNode;
    readonly routes: readonly ResolvedRoute[];
}): RouteSigning {
    const through = proof.routes.filter(route => !refusedByFilter(route));
    const signsAtOnce =
        proof.fold.signsAtOnce && through.some(route => !route.modes.includes('announce'));
    let soonest: number | null = null;
    for (const route of through) {
        route.hops.forEach((hop, at) => {
            if (route.modes[at] !== 'announce' || hop.kind !== 'proxy') return;
            soonest = soonest === null ? hop.delay : Math.min(soonest, hop.delay);
        });
    }
    return {
        signsAtOnce,
        signsAlone:
            proof.fold.signsAlone &&
            through.some(route => route.modes.every(mode => mode === 'immediate')),
        delay: signsAtOnce || leavesUnread(proof.fold) ? null : soonest,
    };
}

/** Whether the search left a branch unread on the way to a key: what it did not reach. */
function leavesUnread(node: FoldNode): boolean {
    return node.edges.some(
        edge =>
            edge.kind === 'unread' ||
            ((edge.kind === 'live' || edge.kind === 'blocked') &&
                edge.node !== null &&
                leavesUnread(edge.node))
    );
}
// A custom node's session ends with its endpoint: what was read under it goes with it.
registerNetworkKeyedCaches(lastGood, reading, failedUnanswered, signing);

/**
 * Whether a route this phone holds to `account` signs a veto or a run at once: null until a proof
 * is read (or when none is), true when one of its routes has no announcing hop and a proxy type
 * on it lets the call through.
 */
export function routeSignsAtOnce(
    account: string,
    wallets: readonly StoredWallet[]
): boolean | null {
    const key = readKey(account, wallets);
    return key ? (signing.get(key)?.signsAtOnce ?? null) : null;
}

/** The same, for a route that signs by one signature alone, from the same read. */
export function routeSignsAlone(account: string, wallets: readonly StoredWallet[]): boolean | null {
    const key = readKey(account, wallets);
    return key ? (signing.get(key)?.signsAlone ?? null) : null;
}

/**
 * Whether a row signs a veto or a run at once: its own key or a Ledger, or a route once
 * read whose hops do not announce. Not read yet: not at once. Pending's offers and the removal's
 * words read it alike.
 */
export function signsAtOnceHere(wallet: StoredWallet, wallets: readonly StoredWallet[]): boolean {
    return (
        isInAppSource(wallet.source) ||
        wallet.source === 'ledger' ||
        routeSignsAtOnce(wallet.address, wallets) === true
    );
}

/**
 * The same, by account, as Pending finds the side (`signingRow`): the one answer to whether this
 * phone signs for an account now, read by every list, page and count of what is its to do. A
 * signature that would itself wait is not a move, and a multisig's signatory does not sign through
 * a delayed proxy. Its routes are read by `useWatchedRoutes`.
 */
export function signsAtOnceBy(
    wallets: readonly StoredWallet[],
    reachable: ReadonlySet<string>
): (account: PublicKeyHex) => boolean {
    return account => {
        const row = signingRowOf(wallets, account, reachable);
        return !!row && signsAtOnceHere(row, wallets);
    };
}

/**
 * The soonest delay of the proxies that make a route to `account` wait, where none signs at once
 * (`routeSigningOf`): null until a proof is read, or when there is nothing to say.
 */
export function routeDelayOf(account: string, wallets: readonly StoredWallet[]): number | null {
    const key = readKey(account, wallets);
    return key ? (signing.get(key)?.delay ?? null) : null;
}

/** The keys and definitions a route may start from: what decides the answer besides the chain. */
export function walletsSignature(wallets: readonly StoredWallet[]): string {
    return wallets
        .map(wallet => `${wallet.id}:${wallet.address}:${wallet.source}:${wallet.signer ? 1 : 0}`)
        .join(',');
}

function readKey(account: string, wallets: readonly StoredWallet[]): string | null {
    try {
        return networkCacheKey(
            captureNetworkCacheScope(),
            publicKeyOf(account),
            walletsSignature(wallets)
        );
    } catch {
        return null;
    }
}

export function useSigningRouteReach(account: StoredWallet | null): SigningRouteReach {
    const reaches = useSigningRouteReachOf(account ? [account] : NONE);
    return account ? (reaches.get(account.address) ?? 'none') : 'none';
}

const NONE: readonly StoredWallet[] = [];

/**
 * The same, for a list of accounts at once — a site's connection, its account list: each
 * read like one, from the same last answers, which any reader brings up to date for all. Each
 * account is read once per visit — while the list is shown, and again after it was empty or
 * `visit` changed; one whose read failed is asked again, alone, after a pause that grows with
 * each failure in a row. The network an answer was read on comes with it (`readOn`).
 */
export function useSigningRouteReachOf(
    accounts: readonly StoredWallet[],
    /** A new visit reads every account again (a site connected, a sheet reopened). */
    visit: string | number = 0,
    /** A screen out of view reads nothing and retries nothing; what it knows it keeps. */
    paused = false
): ReadonlyMap<string, SigningRouteReach> & { readonly readOn: string | null } {
    const { capabilities, generation } = useNetwork();
    const { wallets } = useWallet();
    const available = offers(capabilities, 'routedSigning');
    const keys = accounts.map(account => (available ? readKey(account.address, wallets) : null));
    const signature = keys.join('\n');
    const [, setHeard] = useState(0);
    const [attempt, setAttempt] = useState(0);
    const failures = useRef(0);
    const read = useRef(new Set<string>());
    // An empty list ends a visit; another visit reads again.
    if (accounts.length === 0) read.current = new Set();
    // Another visit, or another network, reads again.
    const lastVisit = useRef(`${visit}|${generation}`);
    if (lastVisit.current !== `${visit}|${generation}`) {
        lastVisit.current = `${visit}|${generation}`;
        read.current = new Set();
    }

    useEffect(() => {
        const listener = () => setHeard(count => count + 1);
        answered.add(listener);
        return () => {
            answered.delete(listener);
        };
    }, []);

    useEffect(() => {
        failures.current = 0;
    }, [signature]);

    useEffect(() => {
        if (paused) return;
        let active = true;
        let again: ReturnType<typeof setTimeout> | null = null;
        let failed = false;
        // This visit's reads: an answer to an earlier visit's read is not counted in this one.
        const visitRead = read.current;
        accounts.forEach((account, at) => {
            const key = keys[at];
            // Read once per visit: a key answered in this one is not asked again.
            if (!key || visitRead.has(key)) return;
            const pending =
                reading.get(key) ??
                oneProofAtATurn(() =>
                    proveRoutes(getActiveSubtensorClient(), { target: account.address, wallets })
                ).then((proof): Answer => {
                    if (proof.proven) {
                        const was = signing.get(key);
                        const now = routeSigningOf(proof);
                        signing.set(key, now);
                        // The same answer, signing another way (a delay set or lifted): heard too.
                        if (
                            was &&
                            (was.signsAtOnce !== now.signsAtOnce ||
                                was.signsAlone !== now.signsAlone ||
                                was.delay !== now.delay)
                        ) {
                            answered.forEach(listener => listener());
                        }
                        return 'routes';
                    }
                    // Rules not readable now: no answer, asked again; the last one stands, and
                    // with it what it read of how its routes sign.
                    if (TRANSIENT.has(proof.refusal)) {
                        throw new Error(`Routes not proven: ${proof.refusal}`);
                    }
                    signing.delete(key);
                    return UNPROVEN.has(proof.refusal) ? 'unproven' : 'none';
                });
            reading.set(key, pending);
            void pending
                .then(answer => {
                    visitRead.add(key);
                    failures.current = 0;
                    // Kept only under the network it was read on: the key names it.
                    if (readKey(account.address, wallets) === key) keepAnswer(key, answer);
                })
                .catch(error => {
                    // The last answer stands, and with it what it read of how its routes sign.
                    answered.forEach(listener => listener());
                    console.warn('[useSigningRouteReach] read failed:', error);
                    if (!lastGood.has(key) && !failedUnanswered.has(key)) {
                        failedUnanswered.add(key);
                        answered.forEach(listener => listener());
                    }
                    if (!active || failed) return;
                    failed = true;
                    const wait = Math.min(RETRY_MS * 2 ** failures.current, RETRY_CAP_MS);
                    failures.current += 1;
                    again = setTimeout(() => setAttempt(count => count + 1), wait);
                })
                .finally(() => {
                    if (reading.get(key) === pending) reading.delete(key);
                });
        });
        return () => {
            active = false;
            if (again) clearTimeout(again);
        };
        // `signature` stands for the accounts, the wallets and the network they are read on.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signature, generation, attempt, visit, accounts.length === 0, paused]);

    const reaches = new Map<string, SigningRouteReach>() as Map<string, SigningRouteReach> & {
        readOn: string | null;
    };
    const firstKey = keys.find((key): key is string => key !== null);
    // The keys were made on the network in view, in this very render.
    reaches.readOn = firstKey ? captureNetworkCacheScope().genesisHash : null;
    accounts.forEach((account, at) => {
        const key = keys[at];
        // An address this build cannot read is not known to have no route: unknown, not none.
        reaches.set(
            account.address,
            !available
                ? 'none'
                : key
                  ? (lastGood.get(key) ?? (failedUnanswered.has(key) ? 'unread' : 'unknown'))
                  : 'unknown'
        );
    });
    return reaches;
}
