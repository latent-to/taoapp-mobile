/**
 * Everything Account details reads for one account, gathered once and handed to the model
 * (`accountDetails`): its holdings, its own proxies, its coldkey swap, the Pending reads (what
 * waits on it, and what every row here is a proxy of), how this phone reaches its delegates, its
 * default route, its pure proxies' creation points and the sites that see it. Nothing here decides what
 * the page says — the model does; this only reads, keeps by network, and says what is not read.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { offers } from '@/src/backendless/features';
import { otherNetworkName, unavailableOnNetwork } from '@/src/backendless/wording';
import { useAccountHoldings } from '@/src/contexts/AccountsOverviewContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { effectiveUsdMode } from '@/src/lib/currency-preference';
import type { FiatMeta } from '@/src/lib/fiat-currencies';
import { usdPerTao } from '@/src/lib/swap/usd-mode';
import { useDefaultRoute } from '@/src/hooks/useDefaultRoute';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useAccountProxyState } from '@/src/hooks/useAccountProxyState';
import { usePureIntentsOf } from '@/src/contexts/PureIntentsContext';
import {
    PENDING_ITEM_READS,
    pendingCenterCacheKey,
    usePendingAccounts,
} from '@/src/hooks/usePendingAccounts';
import { usePendingRows } from '@/src/hooks/usePendingRows';
import { signsAtOnceBy, useSigningRouteReachOf } from '@/src/hooks/useSigningRouteReach';
import { useWatchedRoutes } from '@/src/hooks/useWatchedRoutes';
import { useAccountIdentityNames } from '@/src/hooks/useValidatorNames';
import { useWallet } from '@/src/hooks/useWallet';
import { useRecoveryPackage, type RecoveryPackageRead } from '@/src/hooks/useRecoveryPackage';
import {
    accountDetails,
    accountItems,
    type AccountDetailsModel,
    type ProxyRead,
} from '@/src/lib/account-details';
import { creationPointOf } from '@/src/lib/pure-creation-point';
import { accountNameOf } from '@/src/lib/account-label';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import type { ColdkeySwapState } from '@/src/lib/chain-guards';
import {
    captureNetworkCacheScope,
    networkCacheKey,
    networkKeyIsFor,
    registerNetworkKeyedCaches,
    storageKeyOf,
} from '@/src/lib/network-cache-scope';
import type { PendingItem } from '@/src/lib/pending-center';
import { accountSs58, publicKeyOf, readColdkeySwaps } from '@/src/lib/proxy-relations';
import { multisigsSignedBy } from '@/src/lib/removal-facts';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import {
    getDappWalletState,
    areDappSessionsRead,
    subscribeDappWallet,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import { accountKeyOf, type ProxyRelationshipRow } from '@/src/lib/proxy-relationships';
import {
    forgetNotFoundRelationship,
    relationshipsNow,
    relationsTokenOf,
    subscribeRelationships,
    type RelationNamed,
} from '@/src/lib/proxy-relationships-store';
import type { StoredWallet } from '@/src/types/wallet';

/** The last coldkey swap read of each account, by network scope (Network Cache Invariant). */
const swapsLastGood = new Map<string, ColdkeySwapState>();
registerNetworkKeyedCaches(swapsLastGood);

function swapKey(address: string): string | null {
    try {
        return networkCacheKey(captureNetworkCacheScope(), publicKeyOf(address), 'coldkey-swap');
    } catch {
        return null;
    }
}

/** The account's coldkey swap: the last good read at once, read again on focus and on Retry. */
function useColdkeySwap(address: string | null) {
    const { generation } = useNetwork();
    const key = address ? swapKey(address) : null;
    const [fresh, setFresh] = useState<{ key: string; state: ColdkeySwapState } | null>(null);
    const [failed, setFailed] = useState(false);
    const [token, setToken] = useState(0);
    useFocusEffect(
        useCallback(() => {
            if (!address || !key) return;
            let active = true;
            setFailed(false);
            const client = getActiveSubtensorClient();
            client
                .getFinalizedBlockHash()
                .then(hash => client.pinnedStateReader(hash))
                .then(async reader => {
                    const swaps = await readColdkeySwaps(reader, [address]);
                    if (!networkKeyIsFor(key, reader.genesisHash)) return;
                    // A dispute that does not read as a block is not "none": not checked.
                    const state = swaps.get(publicKeyOf(address));
                    if (state === undefined) throw new Error('coldkey swap not read');
                    swapsLastGood.set(key, state);
                    if (active) setFresh({ key, state });
                })
                .catch(error => {
                    console.warn('[useAccountDetails] coldkey swap not read:', error);
                    if (active) setFailed(true);
                });
            return () => {
                active = false;
            };
        }, [address, key, generation, token])
    );
    const kept =
        (fresh?.key === key ? fresh?.state : undefined) ??
        (key ? swapsLastGood.get(key) : undefined);
    const retry = useCallback(() => setToken(value => value + 1), []);
    return { state: kept ?? (failed ? ('failed' as const) : ('loading' as const)), retry };
}

/**
 * The proxy relations kept for the network in view, read again whenever the store changes — its
 * first load included. The network is read on every render, so a switch never shows the
 * relations of the network left.
 */
function useStoredRelations(): readonly ProxyRelationshipRow[] {
    const token = relationsTokenOf(captureNetworkCacheScope());
    const key = storageKeyOf(token);
    const [changes, setChanges] = useState(0);
    useEffect(() => subscribeRelationships(() => setChanges(count => count + 1)), []);
    // `key` stands for the token; `changes` for what the store holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return useMemo(() => relationshipsNow(token), [key, changes]);
}

export interface AccountDetails {
    readonly wallet: StoredWallet | null;
    readonly model: AccountDetailsModel | null;
    /** What the page needs before it draws: the account and its holdings (or their failure). */
    readonly ready: boolean;
    readonly holdingsFailed: boolean;
    readonly retry: {
        readonly holdings: () => void;
        readonly proxies: () => void;
        readonly pending: () => void;
    };
    /** A pull to refresh: what waits on it and what the chain says of its proxies, read now. */
    readonly pull: () => void;
    readonly pulling: boolean;
    /** Forgets a relation the chain no longer holds, on this phone only. */
    readonly forget: (relation: RelationNamed) => Promise<void>;
    /** Reads the pure proxies it is creating again. */
    readonly refreshIntents: () => void;
    /** No longer follows a creation of this account, by its id. */
    readonly stopFollowingIntent: (id: string) => Promise<void>;
    readonly waiting: ReturnType<typeof usePendingRows>['groups'];
    /** Whether the default route has been read: nothing is said of it before. */
    readonly routeRead: boolean;
    readonly labelOf: (account: string) => string;
    /** The package as the network in view sees it: the menu's creation point, read once. */
    readonly recovery: RecoveryPackageRead;
    /** The page's Pending read, by row id: what the menu's removal leaves waiting. */
    readonly pendingViews: ReturnType<typeof usePendingAccounts>['views'];
    /** The account's proxies as the page last read them: the menu judges its rows by them. */
    readonly proxyState: ReturnType<typeof useAccountProxyState>['data'];
    /** The page's money, and its toggle where the network offers dollars (the wallet's rule). */
    readonly currency: {
        readonly isUsd: boolean;
        readonly fiat: FiatMeta;
        readonly toggle: (() => void) | undefined;
    };
}

export function useAccountDetails(walletId: string): AccountDetails {
    const { wallets } = useWallet();
    const { capabilities, profile, generation } = useNetwork();
    const wallet = wallets.find(candidate => candidate.id === walletId) ?? null;
    const address = wallet?.address ?? null;
    const routedSigning = offers(capabilities, 'routedSigning');
    // Every figure here in the money the wallet shows, from rao, as the portfolio reads them.
    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxRatio, meta: fiat } = useFiatCurrency();
    const { isUsdMode: usdPreference, setUsdMode } = useUsdToggle();
    const usdOffered = offers(capabilities, 'usd');
    const isUsd = effectiveUsdMode(usdPreference, usdOffered);
    const taoUsdRate = useMemo(() => usdPerTao(taoUsdPrice, fxRatio), [taoUsdPrice, fxRatio]);
    const sitesOffered = offers(capabilities, 'dappConnect');

    const holdings = useAccountHoldings(address);
    const proxyState = useAccountProxyState(routedSigning ? address : null);
    // Who clears what is announced against this account: its row and its delegates.
    const { reachable, reachableKey } = useWatchedRoutes(wallets, [
        ...(address ? [address] : []),
        ...(proxyState.data?.announcementsOpen ?? []).map(entry => entry.delegate),
    ]);
    // Its identity is new on every render while unread: the page rebuilds by what it holds.
    const coldkey = useColdkeySwap(address);
    const route = useDefaultRoute(address);
    const recovery = useRecoveryPackage();
    const pkg = recovery.pkg;
    const storedRelations = useStoredRelations();
    // The pure proxies it is creating, read again whenever the page shows: another page may have
    // moved a creation on (as the Proxies page read them).
    const {
        intents,
        checked: intentsChecked,
        refresh: refreshIntents,
        stopFollowing,
    } = usePureIntentsOf(routedSigning ? address : null);
    useFocusEffect(useCallback(() => refreshIntents(), [refreshIntents]));
    const sites = useSyncExternalStore(subscribeDappWallet, getDappWalletState).sessions;
    const sitesRead = areDappSessionsRead();

    // One read for all: what waits on this account and what every row here is a proxy of.
    const pending = usePendingAccounts(wallets, PENDING_ITEM_READS);
    const memberOf = address ? multisigsSignedBy(address, wallets) : [];
    const ownCenter = wallet ? pending.centers.get(wallet.id) : undefined;
    const memberCenters = memberOf.flatMap(entry => {
        const center = pending.centers.get(entry.id);
        return center ? [{ wallet: entry, center }] : [];
    });
    // Its own items, and only its multisigs' operations, each once (`accountItems`).
    const [ownItems, ...memberItems] = accountItems(
        ownCenter?.view.items ?? [],
        memberCenters.map(entry => entry.center.view.items)
    );
    const itemsOf = new Map<string, readonly PendingItem[]>([
        ...(wallet ? [[wallet.id, ownItems] as const] : []),
        ...memberCenters.map((entry, at) => [entry.wallet.id, memberItems[at]] as const),
    ]);
    const { groups } = usePendingRows({
        wallets,
        groups: [...(wallet && ownCenter ? [{ wallet, center: ownCenter }] : []), ...memberCenters],
        select: entry => itemsOf.get(entry.id) ?? [],
        refresh: pending.refresh,
    });

    // Its delegates kept here as rows that sign only through a route: whether this phone reaches
    // them, for who may change who pays their fees.
    // So is the account itself, held by no key here: whether its page could remove a proxy.
    const delegateRows = useMemo(
        () => [
            ...(proxyState.data?.proxies.relations ?? []).flatMap(relation => {
                const held = wallets.find(row => isSameAccount(row.address, relation.delegate));
                return held && held.source === 'viewonly' ? [held] : [];
            }),
            ...(wallet?.source === 'viewonly' ? [wallet] : []),
        ],
        [proxyState.data, wallets, wallet]
    );
    const delegateReach = useSigningRouteReachOf(delegateRows);
    const delegateReachKey = delegateRows
        .map(row => `${row.address}:${delegateReach.get(row.address)}`)
        .join(',');

    // Accounts not on this phone are named by their on-chain identity, else their short address.
    const foreign = useMemo(() => {
        const signer = wallet ? signerDescriptorOf(wallet) : null;
        const addresses = [
            ...(proxyState.data?.proxies.relations.map(relation =>
                accountSs58(relation.delegate)
            ) ?? []),
            ...(signer?.kind === 'multisig' ? signer.signatories : []),
            // Its delegates kept here that the chain no longer holds, named like the rest.
            ...storedRelations
                .filter(
                    row =>
                        row.verified === false &&
                        address !== null &&
                        accountKeyOf(row.realAddress) === accountKeyOf(address)
                )
                .map(row => accountSs58(publicKeyOf(row.delegateAddress))),
        ];
        return addresses.filter(entry => !wallets.some(row => isSameAccount(row.address, entry)));
    }, [wallet, wallets, proxyState.data, storedRelations, address]);
    const identities = useAccountIdentityNames(foreign);
    // One naming for the whole page: this phone's name, else the identity, else the short address.
    const labelOf = useMemo(() => {
        const nameOf = accountNameOf(wallets);
        return (entry: string) =>
            nameOf(entry) ??
            identities.get(entry) ??
            identities.get(accountSs58(publicKeyOf(entry))) ??
            truncateAddress(accountSs58(publicKeyOf(entry)));
    }, [wallets, identities]);

    // Keys that change only when what the model reads changes — never with the clock.
    const viewsKey = wallets
        .map(entry => `${entry.id}:${pending.views.get(entry.id)?.blockHash ?? '-'}`)
        .join(',');

    const model = useMemo(() => {
        if (!wallet) return null;
        const proxies: ProxyRead = !routedSigning
            ? { state: 'off', off: unavailableOnNetwork(profile.id) }
            : proxyState.data
              ? {
                    state: 'ready',
                    relations: proxyState.data.proxies.relations,
                    consents: proxyState.data.consents,
                    table: proxyState.data.table,
                    reservedRao: proxyState.data.balance.reserved,
                    frozenRao: proxyState.data.balance.frozen,
                    depositRao: proxyState.data.proxies.depositRao,
                    openAnnouncementsBy: proxyState.data.openAnnouncementsBy,
                    announcementsOpen: proxyState.data.announcementsOpen,
                }
              : proxyState.failed
                ? { state: 'failed' }
                : { state: 'loading' };
        const genesis = (() => {
            try {
                return captureNetworkCacheScope().genesisHash.toLowerCase();
            } catch {
                return null;
            }
        })();
        const isPure = signerDescriptorOf(wallet)?.kind === 'pure_proxy';
        return accountDetails({
            wallet,
            wallets,
            routedSigning,
            networkName: otherNetworkName(profile.id),
            holdings: holdings.row,
            money: { taoUsdRate, isUsd, fiat },
            proxies,
            storedRelations,
            intents,
            intentsChecked,
            coldkey: coldkey.state,
            delegateReach: entry => delegateReach.get(entry) ?? null,
            signsAtOnce: signsAtOnceBy(wallets, reachable),
            preference: route.preference,
            removed: route.removed,
            relationsOf: new Map(
                [...pending.views].map(([id, view]) => [id, view.relations] as const)
            ),
            expectedViews: new Set(
                wallets
                    .filter(entry => pendingCenterCacheKey(entry) !== null)
                    .map(entry => entry.id)
            ),
            pendingFailed: pending.failed,
            creationPoint:
                isPure && pkg !== undefined ? creationPointOf(pkg, wallet.address, genesis) : null,
            sites:
                sitesOffered && sitesRead
                    ? sites.filter(session =>
                          session.addresses.some(entry => isSameAccount(entry, wallet.address))
                      ).length
                    : null,
            labelOf,
        });
        // The keys above stand for the reads they name; the clock and Map identities never
        // rebuild the page (review focus: 100 signatories cheap on the phone).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        wallet,
        wallets,
        routedSigning,
        sitesOffered,
        sitesRead,
        sites,
        profile.id,
        generation,
        holdings.row,
        taoUsdRate,
        isUsd,
        fiat,
        proxyState.data,
        proxyState.failed,
        storedRelations,
        intents,
        intentsChecked,
        coldkey.state,
        route.preference,
        route.removed,
        pkg,
        labelOf,
        viewsKey,
        delegateReachKey,
        reachableKey,
        pending.failed,
    ]);

    return {
        wallet,
        model,
        ready: wallet !== null && holdings.row !== null && holdings.row.kind !== 'loading',
        holdingsFailed: holdings.row?.kind === 'failed',
        retry: {
            holdings: holdings.retry,
            proxies: () => {
                proxyState.refresh();
                coldkey.retry();
            },
            pending: pending.refresh,
        },
        pull: () => {
            pending.pull();
            proxyState.refresh();
            coldkey.retry();
        },
        pulling: pending.pulling,
        // On the network in view when it is asked: one switched away from meanwhile is let be.
        forget: relation => forgetNotFoundRelationship(captureNetworkCacheScope(), relation),
        refreshIntents,
        stopFollowingIntent: async id => {
            const intent = intents.find(entry => entry.id === id);
            if (intent) await stopFollowing(intent);
        },
        waiting: groups,
        routeRead: route.read,
        labelOf,
        recovery,
        pendingViews: pending.views,
        proxyState: proxyState.data,
        currency: {
            isUsd,
            fiat,
            toggle: usdOffered ? () => void setUsdMode(!isUsd) : undefined,
        },
    };
}
