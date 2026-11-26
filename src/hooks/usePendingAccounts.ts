/**
 * What waits on chain for every account on this phone (§7.4: an account we hold or watch), read
 * together on one finalized block (`readPendingViews`) — for the Pending pages and Manage accounts
 * alike. The last good read of each account shows at once; it is read again on
 * focus and every little while the page stays in view (§10.14). On the Pending pages each item's
 * call is looked for up the ladder (`resolveCallData`) and read out; Manage accounts takes the
 * views alone. Where it collects, the same read decides which of this phone's own call data may
 * now be let go — never while a signature is under way. Keyed by the network scope, the
 * account and the schema (Network Cache Invariant); memory only — call data itself lives in the
 * recovery package.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { isRetiredType } from '@/src/lib/account-operation';
import { callHashOf } from '@/src/lib/call-hash';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    registerNetworkKeyedCaches,
    networkCacheKey,
    networkKeyIsFor,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import type { OpeningCall } from '@/src/lib/opening-call';
import {
    announcedBy,
    announcingDelay,
    type Announcing,
    type CallData,
    collectablePreimages,
    keepsWatch,
    openWithdrawal,
    ownAnnouncements,
    pendingAccountsOf,
    type PendingItem,
    pendingItemKey,
    type PendingReads,
    type PendingView,
    readPendingViews,
    relationsByType,
    resolveCallData,
} from '@/src/lib/pending-center';
import {
    readPendingTransactions,
    subscribeToPendingTransactions,
    touchesPending,
} from '@/src/lib/pending-transactions';
import { summarizeCall, summaryTitle, type CallSummary } from '@/src/lib/call-summary';
import {
    accountSs58,
    publicKeyOf,
    readAnnouncements,
    readMultisigOperations,
    type MultisigOperation,
    type PinnedStateReader,
    type PublicKeyHex,
    readProxies,
} from '@/src/lib/proxy-relations';
import { routedSigningUnderWay } from '@/src/lib/routed-signing';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import {
    pendingRelationsOf,
    registerRelationsReader,
    relationsAttempted,
    relationsEpoch,
    syncFromPendingRead,
} from '@/src/lib/proxy-relationships-store';
import type { CallStructure, DecodedCall } from '@/src/lib/subtensor-call-decoder';
import {
    getActiveSubtensorClient,
    getHistoricalSubtensorClient,
} from '@/src/lib/subtensor-client-owner';
import {
    forgetOwnPreimages,
    ownPreimageRefs,
    preimageReader,
    type PreimageRef,
} from '@/src/lib/wallet-recovery-store';
import { announcedByOwnOperations } from '@/src/lib/own-announcers';
import type { StoredWallet } from '@/src/types/wallet';

/** Bumped whenever what is kept here changes shape. */
const SCHEMA = 9;

type Timepoint = { readonly height: number; readonly index: number };

/** What waits for one account, as the Pending pages draw it. */
export interface PendingCenter {
    readonly view: PendingView;
    /** Each item's call, by `itemKey`. */
    readonly callData: ReadonlyMap<string, CallData>;
    /** Each known call read out by this runtime, by `itemKey`. */
    readonly decoded: ReadonlyMap<string, DecodedCall>;
    /** The same calls read by type, for what reasons about them: its face, what it removes. */
    readonly structures: ReadonlyMap<string, CallStructure>;
    /** What each call does, as its face says it. */
    readonly summaries: ReadonlyMap<string, CallSummary>;
    /** An operation announcing a call: what it announces, read from this phone's own. */
    readonly announcing: ReadonlyMap<string, Announcing>;
    /**
     * An announcement a multisig made, its withdrawal already open as an operation of that
     * multisig: the operation's `itemKey`, by the announcement's.
     */
    readonly withdrawals: ReadonlyMap<string, string>;
    /** The announcements this phone made, by `ownAnnouncementKey` (delegate, real, call). */
    readonly ours: ReadonlySet<string>;
    /** The runtime the view was read on: a change drops every review (§10.8). */
    readonly specVersion: number;
}

/**
 * An item by its identity on chain: an operation by its multisig and hash, an announcement by
 * its parties, hash and height. The same announcement waits for its delegate and its real alike.
 */
export function itemKey(item: PendingItem): string {
    return pendingItemKey(item);
}

/** Its network and session, the account, and whether it is read as a multisig it defines. */
export function pendingCenterCacheKey(account: StoredWallet): string | null {
    try {
        return networkCacheKey(
            captureNetworkCacheScope(),
            publicKeyOf(account.address),
            signerDescriptorOf(account)?.kind === 'multisig' ? 'multisig' : 'account',
            SCHEMA
        );
    } catch {
        return null;
    }
}

/**
 * Where an operation's opening call, read from its block, is kept: the one network key, so a
 * retired custom session's openings go with it.
 */
export function openingCacheKey(
    scope: NetworkCacheScope,
    timepoint: { readonly height: number; readonly index: number },
    hash: string
): string {
    return networkCacheKey(scope, timepoint.height, timepoint.index, hash.toLowerCase());
}

/** Read with the call ladder, by `pendingCenterCacheKey`. */
const centersLastGood = new Map<string, PendingCenter>();
/** Every read, the ladder or not, by the same key: what the badges count. */
const viewsLastGood = new Map<string, PendingView>();
/**
 * Opening calls looked for in their blocks, by network, session, timepoint and hash: a block's
 * extrinsics never change, so what one says is not read again on every poll.
 */
const openingsFound = new Map<string, OpeningCall>();
registerNetworkKeyedCaches(centersLastGood, viewsLastGood, openingsFound);
const OPENINGS_KEPT = 64;

export interface PendingAccountsMode {
    /** Look for each item's call and read it out (the Pending pages). */
    readonly ladder: boolean;
    /** Let go of this phone's call data the chain no longer needs, and note waiting creations. */
    readonly collect: boolean;
    /** How often it is read again while in view. */
    readonly everyMs: number;
    /**
     * A return to view reads only once what is kept for every account is this old; until then
     * the kept read stands and the clock reads when it comes due. A pull always reads.
     */
    readonly freshMs?: number;
}

/** The Pending list: each call looked for and read out; what is no longer needed let go. */
export const PENDING_LIST_READS: PendingAccountsMode = {
    ladder: true,
    collect: true,
    everyMs: 30_000,
};
/** An item's page, where a signature is made: nothing is let go there. */
export const PENDING_ITEM_READS: PendingAccountsMode = {
    ladder: true,
    collect: false,
    everyMs: 30_000,
};
/**
 * The tabs, for the More badge and its Pending section: the views alone, nothing let go, read
 * every two minutes while the tabs are in view and not again on each return to them.
 */
export const TAB_READS: PendingAccountsMode = {
    ladder: false,
    collect: false,
    everyMs: 120_000,
    freshMs: 120_000,
};
/** Manage accounts: the views alone (§10.14), slower — for what a removal leaves waiting. */
export const ACCOUNTS_READS: PendingAccountsMode = {
    ladder: false,
    collect: true,
    everyMs: 60_000,
};

/**
 * The latest head a signature of this phone could have landed in, on the network it was signed
 * on, and whether a finalized head has reached it yet.
 */
let landedDue: {
    readonly generation: number;
    readonly head: number;
    readonly final: boolean;
} | null = null;

/**
 * A signature made here that acts on what Pending lists — a multisig step, an announcement, an
 * account operation — asks for one read once it has left the journal and the chain has finalized
 * the block it could have landed in: read sooner, the finalized block would not hold it yet. A
 * send or a swap of one's own asks for nothing. Pending on the tabs reads by it, and so does an
 * account's proxy picture (`useAccountProxyState`).
 */
export function useReadPendingWhenLanded(read: () => void): void {
    const { generation } = useNetwork();
    useEffect(() => {
        let client: ReturnType<typeof getActiveSubtensorClient>;
        try {
            client = getActiveSubtensorClient();
        } catch {
            return undefined;
        }
        let live = true;
        let due: number | null = null;
        // A page opened around the landing (Add account ends on the account's page) waits for the
        // block the pages that saw it go wait for — even when the head is read only after it
        // opened. Only what was already final when it opened is not read for again.
        const shared = () => (landedDue?.generation === generation ? landedDue : null);
        let handled = shared()?.final ? shared()!.head : -1;
        const stopHeads = client.onFinalizedHead(number => {
            const landed = shared();
            if (landed && !landed.final && number >= landed.head)
                landedDue = { ...landed, final: true };
            const sharedDue = landed && landed.head > handled ? landed.head : null;
            const want = Math.max(due ?? -1, sharedDue ?? -1);
            if (want < 0 || number < want) return;
            due = null;
            if (landed) handled = Math.max(handled, landed.head);
            read();
        });
        const stopJournal = subscribeToPendingTransactions(change => {
            if (!change?.gone || !touchesPending(change.entry)) return;
            // The head now: no block it could have landed in is past it.
            client
                .getBlockNumber()
                .then(head => {
                    const before = landedDue?.generation === generation ? landedDue.head : 0;
                    if (head > before) landedDue = { generation, head, final: false };
                    if (live) due = Math.max(due ?? 0, head);
                })
                .catch(() => undefined);
        });
        return () => {
            live = false;
            stopHeads();
            stopJournal();
        };
    }, [read, generation]);
}

export function usePendingAccounts(wallets: readonly StoredWallet[], mode: PendingAccountsMode) {
    const { capabilities, generation } = useNetwork();
    const available = offers(capabilities, 'routedSigning');
    const keyed = wallets.flatMap(wallet => {
        const key = pendingCenterCacheKey(wallet);
        return key ? [{ wallet, key }] : [];
    });
    const signature = keyed.map(entry => entry.key).join(',');
    const [fresh, setFresh] = useState<{
        signature: string;
        centers: ReadonlyMap<string, PendingCenter>;
        views: ReadonlyMap<string, PendingView>;
    } | null>(null);
    const [failed, setFailed] = useState(false);
    const [token, setToken] = useState(0);
    // A read under way, and a pull that waits on it: a pull never cuts a read short, its
    // spinner stays until the read it joined has answered.
    const reading = useRef(false);
    const [pulled, setPulled] = useState(false);
    // A pull reads the relations' fee consents too, whatever their clock: asked once
    // the read is in, so a pull made while it ran counts.
    const forced = useRef(false);
    // A read asked for while one was under way: that one may stand on an older block than what
    // asked, so another follows it.
    const owed = useRef(false);
    // The token the last run answered: a new one is asked for (a pull, the clock); the same one
    // is a first view or a return to it.
    const answeredToken = useRef(0);
    // A return that keeps what another page read is drawn again, so it shows that read.
    const [, setKept] = useState(0);

    // A runtime upgrade drops what was read for the old one: read again at once (§10.8).
    useFocusEffect(
        useCallback(() => {
            if (!available || !mode.ladder) return undefined;
            try {
                return getActiveSubtensorClient().onRuntimeChange(() =>
                    setToken(value => value + 1)
                );
            } catch {
                return undefined;
            }
        }, [available, mode.ladder, generation])
    );

    useFocusEffect(
        useCallback(() => {
            if (!available || keyed.length === 0) return;
            const asked = answeredToken.current !== token || owed.current;
            answeredToken.current = token;
            const kept = keyed.map(({ key }) => viewsLastGood.get(key));
            if (mode.freshMs !== undefined && !asked && kept.every(view => view !== undefined)) {
                // Kept — by this read or another page's — for every account: shown as kept, and
                // read when it comes due rather than on every return; never, when nothing waits
                // or can come to wait.
                const watch = keepsWatch(kept);
                const age = Date.now() - Math.min(...kept.map(view => view.readAt));
                if (!watch || age < mode.freshMs) {
                    setFresh(null);
                    setKept(value => value + 1);
                    if (!watch) return undefined;
                    const due = setTimeout(() => setToken(value => value + 1), mode.freshMs - age);
                    return () => clearTimeout(due);
                }
            }
            let active = true;
            let timer: ReturnType<typeof setTimeout> | null = null;
            const scope = captureNetworkCacheScope();
            reading.current = true;
            owed.current = false;
            // Read again on the clock only while something waits or can come to wait; a failed
            // read is tried again.
            let watch = true;
            const pulledNow = () => {
                const pulled = forced.current;
                forced.current = false;
                return pulled;
            };
            const run = async () => {
                const read = await readAccounts(keyed, mode.ladder, scope, pulledNow);
                watch = keepsWatch(read.reads.views.values());
                // Read on the network the keys name, or not kept under them.
                if (!isNetworkCacheScopeActive(scope)) return;
                const centers = new Map<string, PendingCenter>();
                const views = new Map<string, PendingView>();
                for (const { wallet, key } of keyed) {
                    if (!networkKeyIsFor(key, read.reader.genesisHash, scope)) continue;
                    const view = read.reads.views.get(publicKeyOf(wallet.address));
                    if (!view) continue;
                    viewsLastGood.set(key, view);
                    views.set(wallet.id, view);
                    const center = read.centers?.get(publicKeyOf(wallet.address));
                    if (center) {
                        centersLastGood.set(key, center);
                        centers.set(wallet.id, center);
                    }
                }
                if (active) {
                    setFresh({ signature, centers, views });
                    setFailed(false);
                }
                // Let go and noted only on the network this read was made on: the journal it
                // checks and the call data it lets go are that network's.
                if (
                    mode.collect &&
                    active &&
                    scope.genesisHash.toLowerCase() === read.reader.genesisHash.toLowerCase()
                ) {
                    // A collection that fails is said as such, never as a failed read.
                    await collect(read.reader, read.reads, scope, () => active).catch(error =>
                        console.warn('[usePendingAccounts] collection failed:', error)
                    );
                }
            };
            void run()
                .catch(error => {
                    console.warn('[usePendingAccounts] read failed:', error);
                    if (active) setFailed(true);
                })
                .finally(() => {
                    if (!active) return;
                    reading.current = false;
                    setPulled(false);
                    if (owed.current) setToken(value => value + 1);
                    else if (watch)
                        timer = setTimeout(() => setToken(value => value + 1), mode.everyMs);
                });
            // A pull stays through the read that follows a cleanup (the pull's own, or the next
            // on return): only an answered read lets it go.
            return () => {
                active = false;
                reading.current = false;
                if (timer) clearTimeout(timer);
            };
            // `signature` stands for the accounts it is made of; their other fields never
            // start a read.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [
            available,
            signature,
            generation,
            token,
            mode.ladder,
            mode.collect,
            mode.everyMs,
            mode.freshMs,
        ])
    );

    // What was read for these very accounts, else the last good read of each.
    const centers = new Map<string, PendingCenter>();
    const views = new Map<string, PendingView>();
    for (const { wallet, key } of keyed) {
        const center =
            (fresh?.signature === signature ? fresh.centers.get(wallet.id) : undefined) ??
            centersLastGood.get(key);
        if (center) centers.set(wallet.id, center);
        const view =
            (fresh?.signature === signature ? fresh.views.get(wallet.id) : undefined) ??
            viewsLastGood.get(key) ??
            center?.view;
        if (view) views.set(wallet.id, view);
    }
    const refresh = useCallback(() => setToken(value => value + 1), []);
    const readable = available && keyed.length > 0;
    /** A pull to refresh: reads now, or joins the read already under way without cutting it. */
    const pull = useCallback(() => {
        if (!readable) return;
        forced.current = true;
        setPulled(true);
        if (!reading.current) setToken(value => value + 1);
    }, [readable]);
    // Asked for by what happened rather than by a hand: no spinner, and never answered by a read
    // begun before it. The same function for the hook's life, so a waiter keeps its place.
    const readableRef = useRef(readable);
    readableRef.current = readable;
    const readAgain = useCallback(() => {
        if (!readableRef.current) return;
        if (reading.current) owed.current = true;
        else setToken(value => value + 1);
    }, []);
    // While its screen is in view, a read the relations' sync asks for (`syncRelationshipsDue`).
    useFocusEffect(
        useCallback(
            () =>
                registerRelationsReader(() => {
                    if (!readableRef.current) return false;
                    readAgain();
                    return true;
                }),
            [readAgain]
        )
    );
    // A pull with nothing left to read (the accounts or the network gone since) spins no more.
    return {
        available,
        centers,
        views,
        failed,
        refresh,
        pull,
        pulling: pulled && readable,
        readAgain,
        /** Whether there is anything to read: the network offers Pending and accounts are here. */
        readable,
        /**
         * Whether a read of these accounts has answered since the page opened: before it, what
         * the last-good read lacks may only be newer than it.
         */
        readNow: fresh?.signature === signature,
    };
}

async function readAccounts(
    keyed: readonly { readonly wallet: StoredWallet }[],
    ladder: boolean,
    scope: NetworkCacheScope,
    /** Whether a pull asked for this read: its relations' fee consents are read whatever their clock. */
    pulled: () => boolean = () => false
): Promise<{
    reader: PinnedStateReader;
    reads: PendingReads;
    centers: ReadonlyMap<PublicKeyHex, PendingCenter> | null;
}> {
    const client = getActiveSubtensorClient();
    // Read alongside the block. The live runtime's rules, which may be a block or two ahead of
    // the finalized relations after an upgrade: only what is shown; executing reads them again.
    // Unread rules retire nothing.
    // The badges count items, which no retired type changes: the rules are read only where
    // the items are drawn (§10.14: cheap badge reads).
    const reading = ladder ? client.getProxyFilterTable().catch(() => null) : null;
    // Before the read: an account removed while it runs is not written back by it.
    const startedAt = relationsEpoch();
    relationsAttempted(scope);
    const reader = await client.pinnedStateReader(await client.getFinalizedBlockHash());
    const table = await reading;
    const reads = await readPendingViews(
        reader,
        pendingAccountsOf(keyed.map(entry => entry.wallet)),
        table ? proxyType => isRetiredType(table, proxyType) : undefined
    );
    const relations = pendingRelationsOf(
        keyed.map(entry => entry.wallet),
        reads.views,
        reader.genesisHash,
        scope
    );
    if (relations) {
        void syncFromPendingRead(scope, reader, relations, startedAt, pulled).catch(error =>
            console.warn('[usePendingAccounts] relations not synced:', error)
        );
    }
    if (!ladder) return { reader, reads, centers: null };

    const [stored, own] = await Promise.all([preimageReader(scope), ownPreimageRefs(scope)]);
    // Each item once, though it waits for two accounts here (its delegate and its real).
    const items = new Map<string, PendingItem>();
    for (const view of reads.views.values()) {
        for (const item of view.items) items.set(itemKey(item), item);
    }
    const ladderReads = openingReads(scope);
    const callData = new Map<string, CallData>(
        await Promise.all(
            [...items].map(
                async ([key, item]) =>
                    [
                        key,
                        await resolveCallData(item, {
                            stored: async ref => stored(ref),
                            ...ladderReads,
                        }).catch((): CallData => ({ status: 'unknown' })),
                    ] as const
            )
        )
    );
    const decoded = new Map<string, DecodedCall>();
    const structures = new Map<string, CallStructure>();
    await Promise.all(
        [...callData].map(async ([key, data]) => {
            if (data.status !== 'known') return;
            // Read out by the runtime of the block it was read on, as verified there.
            const [shown, typed] = await Promise.all([
                client.decodeCallHex(data.callHex, reader.specVersion).catch(() => null),
                client.readCallHex(data.callHex, reader.specVersion).catch(() => null),
            ]);
            if (shown?.status === 'decoded') decoded.set(key, shown.call);
            if (typed?.status === 'read') structures.set(key, typed.call);
        })
    );
    const ours = ownAnnouncements(own);
    // Its path through the relations read here; an announcement's own link by its way.
    // The relation the chain takes: the first of that delegate, of the type the call names.
    const relationOf = (real: PublicKeyHex, delegate: PublicKeyHex, force: string | null) =>
        reads.proxies
            .get(real)
            ?.relations.find(
                relation =>
                    relation.delegate === delegate &&
                    (force === null || relation.proxyType === force)
            ) ?? null;
    const summaries = new Map<string, CallSummary>();
    for (const [key, structure] of structures) {
        const item = items.get(key);
        if (!item) continue;
        summaries.set(
            key,
            item.kind === 'multisig-op'
                ? summarizeCall(structure, item.multisig, { relationOf })
                : summarizeCall(structure, item.real, {
                      relationOf,
                      announced: {
                          delegate: item.delegate,
                          way: item.ways.length === 1 ? item.ways[0] : null,
                      },
                  })
        );
    }
    // A multisig's announcement whose withdrawal is open: found by the hash of
    // `remove_announcement(real, H)` — the call is known from the announcement itself, so even
    // an operation opened elsewhere, its bytes not here, is told apart.
    const withdrawals = new Map<string, string>();
    await Promise.all(
        [...items].map(async ([key, item]) => {
            if (item.kind !== 'announcement') return;
            const open = reads.operations.get(item.delegate);
            if (!open || open.length === 0) return;
            const removal = await client
                .encodeCallAsHex(
                    {
                        moduleName: 'Proxy',
                        callName: 'remove_announcement',
                        args: { real: accountSs58(item.real), call_hash: item.callHash },
                    },
                    reader.specVersion
                )
                .catch(() => null);
            if (!removal) return;
            const operation = openWithdrawal(item, items.values(), callHashOf(removal));
            if (operation) withdrawals.set(key, itemKey(operation));
        })
    );
    // An operation announcing a call: the call it announces, when this phone keeps its bytes as
    // an announcement's (the ladder's own rung), and the delay of the relation it goes through.
    const announcing = new Map<string, Announcing>();
    // The relations of an account not on this phone, read for the delay it announces under. Not
    // read is not known: the delay is left out, nothing else fails with it.
    const announcedReals = [
        ...new Set(
            [...structures].flatMap(([key, structure]) => {
                const item = items.get(key);
                if (item?.kind !== 'multisig-op') return [];
                return announcedBy(structure, item.multisig)
                    .map(named => named.real)
                    .filter(real => !reads.proxies.has(real));
            })
        ),
    ];
    const realLists =
        announcedReals.length > 0
            ? await readProxies(reader, announcedReals).catch(() => null)
            : null;
    await Promise.all(
        [...structures].map(async ([key, structure]) => {
            const item = items.get(key);
            if (item?.kind !== 'multisig-op') return;
            const [named] = announcedBy(structure, item.multisig);
            if (!named) return;
            // Kept as an announcement's (this phone announced it), or under the multisig — where
            // its opening keeps it and where a share from the extension brings it.
            const hex =
                stored({ kind: 'announcement', callHash: named.callHash }) ??
                stored({
                    kind: 'multisig',
                    multisig: accountSs58(item.multisig),
                    callHash: named.callHash,
                });
            const typed = hex
                ? await client.readCallHex(hex, reader.specVersion).catch(() => null)
                : null;
            announcing.set(key, {
                callHash: named.callHash,
                title:
                    typed?.status === 'read'
                        ? summaryTitle(summarizeCall(typed.call, named.real, { relationOf }))
                        : null,
                // As an announcement's own maturity is counted: the first relation of each type,
                // soonest first, never a retired type's (`relationsByType`).
                delay: announcingDelay(
                    relationsByType(
                        (reads.proxies.get(named.real) ?? realLists?.get(named.real))?.relations ??
                            [],
                        named.delegate,
                        table ? proxyType => isRetiredType(table, proxyType) : undefined
                    )
                ),
            });
        })
    );
    const centers = new Map<PublicKeyHex, PendingCenter>();
    for (const [account, view] of reads.views) {
        const keys = view.items.map(itemKey);
        centers.set(account, {
            view,
            callData: subset(callData, keys),
            decoded: subset(decoded, keys),
            structures: subset(structures, keys),
            summaries: subset(summaries, keys),
            announcing: subset(announcing, keys),
            withdrawals: subset(withdrawals, keys),
            ours,
            specVersion: reader.specVersion,
        });
    }
    return { reader, reads, centers };
}

/** The entries of `map` for these keys. */
function subset<T>(map: ReadonlyMap<string, T>, keys: readonly string[]): Map<string, T> {
    return new Map(keys.flatMap(key => (map.has(key) ? [[key, map.get(key)!] as const] : [])));
}

function openingReads(
    scope: NetworkCacheScope
): Pick<Parameters<typeof resolveCallData>[1], 'opening' | 'historicalOpening'> {
    const client = getActiveSubtensorClient();
    const historical = getHistoricalSubtensorClient();
    const remembered =
        (read: (timepoint: Timepoint, hash: string) => Promise<OpeningCall | null>) =>
        async (timepoint: Timepoint, hash: string) => {
            const key = openingCacheKey(scope, timepoint, hash);
            const known = openingsFound.get(key);
            if (known) return known;
            const found = await read(timepoint, hash);
            // Found, or opened by an approval's hash only: a block never changes, so neither is
            // read again. Not found — as this runtime reads that block — is asked again.
            if (found && found.status !== 'not-found' && isNetworkCacheScopeActive(scope)) {
                openingsFound.set(key, found);
                if (openingsFound.size > OPENINGS_KEPT) {
                    openingsFound.delete(openingsFound.keys().next().value!);
                }
            }
            return found;
        };
    return {
        opening: remembered((timepoint, hash) => client.readOpeningCall(timepoint, hash)),
        ...(historical && historical !== client
            ? {
                  historicalOpening: remembered(async (timepoint, hash) => {
                      await historical.ensureConnected();
                      return historical.readOpeningCall(timepoint, hash);
                  }),
              }
            : {}),
    };
}

/**
 * What this read lets go of and notes: a creation waiting on an operation or an
 * announcement seen here is seen now; call data of this phone's that the chain no longer holds,
 * on the finalized block and the head, with nothing routed settling or being signed.
 */
async function collect(
    reader: PinnedStateReader,
    reads: PendingReads,
    scope: NetworkCacheScope,
    stillInView: () => boolean
): Promise<void> {
    // A signature under way may have kept call data its journal entry does not hold yet: nothing
    // here meanwhile.
    if (routedSigningUnderWay()) return;
    const journal = await readPendingTransactions(scope, { strict: true });
    const own = await ownPreimageRefs(scope);
    const client = getActiveSubtensorClient();
    // What this phone's own operations announce once they run, by their own bytes.
    const announcers = await announcedByOwnOperations(reader, scope, own);
    const openOn = (
        operations: ReadonlyMap<PublicKeyHex, readonly MultisigOperation[]>,
        multisig: PublicKeyHex,
        callHash: string
    ) =>
        operations
            .get(multisig)
            ?.some(entry => entry.callHash.toLowerCase() === callHash.toLowerCase()) ?? false;
    // Not read — an open operation's bytes, or its multisig on this block — is not gone: null,
    // and no announcement is let go.
    const announcedOn = (operations: ReadonlyMap<PublicKeyHex, readonly MultisigOperation[]>) => {
        const held = new Set<string>();
        for (const entry of announcers) {
            if (!operations.has(entry.multisig)) return null;
            if (!openOn(operations, entry.multisig, entry.operation)) continue;
            if (entry.announces === null) return null;
            held.add(entry.announces);
        }
        return held;
    };
    // An announcement is looked for under the delegate that made it, which may be any account
    // on its route.
    const collectable = collectablePreimages({
        own,
        operations: reads.operations,
        announcements: await announcementsOf(reader, own),
        // What the accounts read hold or face: a shared copy may serve one of them.
        announcedElsewhere: reads.seenAnnounced,
        announcedByOperations: announcedOn(reads.operations),
        unsettledRouted: journal.filter(entry => entry.route !== undefined).length,
    });
    if (collectable.length === 0 || !stillInView() || !isNetworkCacheScopeActive(scope)) return;
    // Gone from the finalized block and from the head: an operation opened a moment ago is on
    // the head only, and its call is not let go.
    const head = await client.pinnedStateReader(await client.getHeadBlockHash());
    const operations = collectable.filter(ref => ref.kind === 'multisig');
    const announcing = [...new Set(announcers.map(entry => entry.multisig))];
    const [headAnnouncements, headOperations, headAnnouncing] = await Promise.all([
        announcementsOf(head, collectable),
        Promise.all(
            operations.map(ref =>
                ref.kind === 'multisig' ? readMultisigOperations(head, ref.multisig) : []
            )
        ),
        // The operations announcing a call, on the head too.
        Promise.all(
            announcing.map(
                async multisig =>
                    [multisig, await readMultisigOperations(head, accountSs58(multisig))] as const
            )
        ),
    ]);
    const announcedOnHead = announcedOn(new Map(headAnnouncing));
    const pendingOnHead = new Set(announcedOnHead ?? []);
    for (const held of headAnnouncements.values()) held.forEach(hash => pendingOnHead.add(hash));
    const gone = collectable.filter(ref => {
        const hash = ref.callHash.toLowerCase();
        if (ref.kind === 'announcement') {
            if (announcedOnHead === null) return false;
            const read = ref.delegate ? headAnnouncements.has(publicKeyOf(ref.delegate)) : false;
            return read && !pendingOnHead.has(hash);
        }
        const open = headOperations[operations.indexOf(ref)] ?? [];
        return !open.some(entry => entry.callHash.toLowerCase() === hash);
    });
    if (
        gone.length > 0 &&
        stillInView() &&
        isNetworkCacheScopeActive(scope) &&
        !routedSigningUnderWay()
    ) {
        await forgetOwnPreimages(scope, gone);
    }
}

/** The announcement hashes held, on this block, by every delegate these preimages name. */
async function announcementsOf(
    reader: PinnedStateReader,
    refs: readonly PreimageRef[]
): Promise<Map<string, Set<string>>> {
    const delegates = [
        ...new Set(
            refs.flatMap(ref =>
                ref.kind === 'announcement' && ref.delegate ? [publicKeyOf(ref.delegate)] : []
            )
        ),
    ];
    const out = new Map<string, Set<string>>();
    if (delegates.length === 0) return out;
    for (const [delegate, held] of await readAnnouncements(reader, delegates)) {
        out.set(delegate, new Set(held.announcements.map(entry => entry.callHash.toLowerCase())));
    }
    return out;
}
