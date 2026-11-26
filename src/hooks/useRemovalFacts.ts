/**
 * What a row's removal view says, gathered when the view opens: what this phone holds — on
 * every network, its stored rows and its proxy records — and the reads it needs on the finalized
 * block of the network in view: a pure's controllers, the pures a multisig controls, for a key
 * the rows no other key here reaches without it, and why "This phone and chain" cannot run now —
 * by the rule its operation page signs by (`chain-removal`), so the view never offers a step the
 * page then refuses. Until they settle the view says it is checking; a read that fails or runs
 * past `REMOVAL_FACTS_CHAIN_MS` leaves what was held, and says so: a removal is never held up.
 */
import { useEffect, useRef, useState } from 'react';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePureIntentsOf } from '@/src/contexts/PureIntentsContext';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { useWallet } from '@/src/hooks/useWallet';
import { removalKindOf, type RemovalFacts, type RemovalKind } from '@/src/lib/account-actions';
import {
    checkKill,
    giveUpCheck,
    pureChainState,
    type ChainBlock,
    type ChainCheck,
} from '@/src/lib/chain-removal';
import { signsAtOnceBy } from '@/src/hooks/useSigningRouteReach';
import { useWatchedRoutes } from '@/src/hooks/useWatchedRoutes';
import { relationsNaming } from '@/src/lib/proxy-relationships';
import {
    relationsLoaded,
    relationshipsForExport,
    relationshipsNow,
    relationsTokenOf,
} from '@/src/lib/proxy-relationships-store';
import {
    captureNetworkCacheScope,
    recordPlacesOf,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import { devAccountKeeps } from '@/src/lib/dev-accounts';
import { isSessionRow } from '@/src/lib/wallet-store';
import { getNetworkDisplayName } from '@/src/lib/network-name';
import { pendingPartiesOf, type PendingView } from '@/src/lib/pending-center';
import {
    publicKeyOf,
    readProxies,
    type ProxyRelation,
    type PublicKeyHex,
} from '@/src/lib/proxy-relations';
import { multisigsOnlyThrough, removalFactsOf } from '@/src/lib/removal-facts';
import { proveRoutes } from '@/src/lib/routed-signing';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { plainWatchedRows } from '@/src/lib/watch-capability';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { isSameAccount } from '@/src/lib/address-format';
import {
    loadRecoveryPackage,
    loadScopedRecoveryPackage,
    ownPreimageRefs,
    type PreimageRef,
} from '@/src/lib/wallet-recovery-store';
import { announcedByOwnOperations } from '@/src/lib/own-announcers';
import type { StoredWallet } from '@/src/types/wallet';

/** How long the chain's part of a removal's facts may take: past it, what this phone holds. */
export const REMOVAL_FACTS_CHAIN_MS = 5_000;

/** A chain read within `REMOVAL_FACTS_CHAIN_MS`: its answer, or 'late', or 'failed'. */
async function withinChainBudget<T>(read: Promise<T>): Promise<T | 'late' | 'failed'> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
        read,
        new Promise<'late'>(resolve => {
            timer = setTimeout(() => resolve('late'), REMOVAL_FACTS_CHAIN_MS);
        }),
    ])
        .catch(error => {
            console.warn('[useRemovalFacts] could not read the chain:', error);
            return 'failed' as const;
        })
        .finally(() => clearTimeout(timer));
}

/**
 * The proxy records an account's removal takes, where `removeWallets` takes them
 * (`recordPlacesOf`). The session's are counted even when the stored ones do not read; undefined
 * when none can be said.
 */
async function relationRecordsOf(
    account: StoredWallet,
    wallets: readonly StoredWallet[],
    stored: readonly StoredWallet[],
    scope: NetworkCacheScope | null
): Promise<number | undefined> {
    const left = wallets.filter(
        other => other.id !== account.id && isSameAccount(other.address, account.address)
    );
    const places = recordPlacesOf({
        sessionRow: isSessionRow(account.id),
        storedLeft: stored.some(
            other => other.id !== account.id && isSameAccount(other.address, account.address)
        ),
        sessionLeft: left.some(other => isSessionRow(other.id)),
        devLeft: await devAccountKeeps(account.address),
        scope,
    });
    let total = 0;
    let unread = false;
    for (const where of places) {
        if (where !== 'durable') {
            total += relationsNaming(relationshipsNow(relationsTokenOf(where)), account.address);
            continue;
        }
        try {
            await relationsLoaded();
            const byGenesis = await relationshipsForExport();
            for (const rows of Object.values(byGenesis))
                total += relationsNaming(rows, account.address);
        } catch (error) {
            console.warn('[useRemovalFacts] could not count the proxy records:', error);
            unread = true;
        }
    }
    return unread && total === 0 ? undefined : total;
}

export interface RemovalFactsState {
    readonly kind: RemovalKind;
    readonly network: string;
    readonly facts: RemovalFacts | null;
    readonly failed: boolean;
}

/**
 * The rows a key's removal leaves view only: those no route reaches from the other keys here. A
 * watched row counts where the phone signs for it now, by the proof Send and Pending read.
 */
async function viewOnlyAfter(
    key: StoredWallet,
    wallets: readonly StoredWallet[]
): Promise<string[]> {
    const others = wallets.filter(wallet => !isSameAccount(wallet.address, key.address));
    const watched = plainWatchedRows(others);
    const client = getActiveSubtensorClient();
    const lost: string[] = multisigsOnlyThrough(key, wallets).map(wallet => wallet.label);
    for (const wallet of others) {
        const kind = signerDescriptorOf(wallet)?.kind;
        const isWatched = watched.includes(wallet);
        if (kind !== 'delegated' && kind !== 'pure_proxy' && !isWatched) continue;
        if (isWatched && !(await proveRoutes(client, { target: wallet.address, wallets })).proven) {
            continue;
        }
        const found = await proveRoutes(client, { target: wallet.address, wallets: others });
        if (!found.proven && found.refusal === 'no-route') lost.push(wallet.label);
    }
    return lost;
}

/** Nothing to read routes for: a sheet that is not open reads no chain. */
const NO_ROWS: readonly StoredWallet[] = [];

export function useRemovalFacts(
    account: StoredWallet | null,
    open: boolean,
    views: ReadonlyMap<string, PendingView>
): RemovalFactsState {
    const { wallets, walletsDurable } = useWallet();
    // The rows Pending signs for, read only while the sheet is open (2026-10-30).
    const { reachable, reachableKey } = useWatchedRoutes(
        open ? wallets : NO_ROWS,
        account ? [account.address, ...pendingPartiesOf(views.get(account.id)?.items ?? [])] : []
    );
    // A proxy's chain step as last read, and the routes it was read with: read again when they
    // come in after the opening, so its words name what Pending offers.
    const proxyStep = useRef<{
        id: string;
        key: string;
        phone: Parameters<typeof removalFactsOf>[0];
        failed: boolean;
    } | null>(null);
    const { profile, generation, capabilities } = useNetwork();
    const { planRoute } = useAccountSigning();
    const { intents } = usePureIntentsOf(account?.address ?? null);
    const network = getNetworkDisplayName(profile.id);
    const kind = account ? removalKindOf(account.source, signerDescriptorOf(account)) : 'watched';
    const [state, setState] = useState<{
        id: string | null;
        facts: RemovalFacts | null;
        failed: boolean;
    }>({ id: null, facts: null, failed: false });

    useEffect(() => {
        proxyStep.current = null;
        if (!account || !open) return;
        let active = true;
        const keyAtStart = reachableKey;
        setState({ id: account.id, facts: null, failed: false });
        const base = { account, kind, wallets, stored: walletsDurable, network, views, intents };
        // The chain's part, on the network in view: what it says of this account now.
        const readChain = async (
            scope: NetworkCacheScope | null,
            ownCalls: readonly PreimageRef[]
        ) => {
            const client = getActiveSubtensorClient();
            const read =
                kind === 'pure'
                    ? [account.address]
                    : kind === 'multisig'
                      ? wallets
                            .filter(wallet => signerDescriptorOf(wallet)?.kind === 'pure_proxy')
                            .map(wallet => wallet.address)
                      : [];
            let controllers: ReadonlyMap<PublicKeyHex, readonly ProxyRelation[]> = new Map();
            if (read.length > 0) {
                const reader = await client.pinnedStateReader(await client.getFinalizedBlockHash());
                const lists = await readProxies(reader, read);
                controllers = new Map(
                    read.map(entry => [
                        publicKeyOf(entry),
                        lists.get(publicKeyOf(entry))?.relations ?? [],
                    ])
                );
            }
            const lost = kind === 'key' ? await viewOnlyAfter(account, wallets) : undefined;
            // Part of this read: one that fails says so.
            const pureState =
                kind === 'pure'
                    ? await pureChainState(
                          client,
                          account.address,
                          controllers.get(publicKeyOf(account.address))?.length ?? 0
                      )
                    : undefined;
            // A multisig: its operations whose own bytes announce a call only this phone holds,
            // by the reading the collection keeps them by — they go with it.
            const own = ownCalls.filter(
                ref => ref.kind === 'multisig' && isSameAccount(ref.multisig, account.address)
            );
            const announcing =
                kind === 'multisig' && scope && own.length > 0
                    ? (
                          await announcedByOwnOperations(
                              await client.pinnedStateReader(await client.getFinalizedBlockHash()),
                              scope,
                              own
                          )
                      )
                          .filter(entry =>
                              ownCalls.some(
                                  ref =>
                                      ref.kind === 'announcement' &&
                                      ref.callHash.toLowerCase() === entry.announces
                              )
                          )
                          .map(entry => entry.operation)
                    : undefined;
            return { controllers, lost, pureState, announcing };
        };
        // Why "This phone and chain" cannot run, by its page's rule — only where it is offered.
        const readChainBlocks = async (): Promise<ChainCheck | undefined> => {
            const signs = offers(capabilities, 'routedSigning');
            if (kind === 'proxy') {
                return signs
                    ? giveUpCheck({
                          account,
                          wallets,
                          planRoute,
                          signsAtOnce: signsAtOnceBy(wallets, reachable),
                      })
                    : undefined;
            }
            if (kind !== 'pure' || !signs) return undefined;
            const kill = await checkKill(account.address, planRoute, wallets);
            return { blocks: kill.blocks, announcement: { link: kill.announcement, verb: null } };
        };
        const gather = async () => {
            let scope: NetworkCacheScope | null = null;
            try {
                scope = captureNetworkCacheScope();
            } catch {
                scope = null;
            }
            const genesis = scope?.genesisHash.toLowerCase() ?? null;
            let failed = false;
            // A file that does not read never holds a removal up: it is said as not checked.
            const unread = (error: unknown) => {
                console.warn('[useRemovalFacts] could not read the package:', error);
                failed = true;
                return null;
            };
            const [pkg, here, ownCalls, relationRecords] = await Promise.all([
                loadRecoveryPackage().catch(unread),
                scope ? loadScopedRecoveryPackage(scope).catch(unread) : Promise.resolve(null),
                kind === 'multisig' && scope
                    ? ownPreimageRefs(scope).catch(() => [])
                    : Promise.resolve([]),
                relationRecordsOf(account, wallets, walletsDurable, scope),
            ]);
            // Its chain step is read beside the rest, on its own clock: one not known in time
            // leaves the choice open, and its page decides.
            const checked = withinChainBudget(readChainBlocks());
            const chain = await withinChainBudget(readChain(scope, ownCalls));
            if (chain === 'late' || chain === 'failed') failed = true;
            const read = chain === 'late' || chain === 'failed' ? null : chain;
            const phone = {
                ...base,
                pkg,
                here,
                genesis,
                ownCalls,
                controllers: read?.controllers ?? new Map(),
                ...(relationRecords !== undefined ? { relationRecords } : {}),
                ...(read?.lost ? { viewOnlyAfter: read.lost } : {}),
                ...(read?.announcing ? { announcingOperations: read.announcing } : {}),
            };
            // What this phone holds is said first: removing it from here never waits on the
            // chain's step.
            // A pure the chain no longer holds is known gone from this read already.
            const gone = kind === 'pure' && read?.pureState === 'gone';
            if (active) {
                setState({
                    id: account.id,
                    facts: removalFactsOf(gone ? { ...phone, chainBlocks: ['gone'] } : phone),
                    failed,
                });
            }
            if (kind === 'proxy')
                proxyStep.current = { id: account.id, key: keyAtStart, phone, failed };
            const check = await checked;
            // Read again meanwhile with the routes that came in: that read says it.
            if (kind === 'proxy' && proxyStep.current?.key !== keyAtStart) return null;
            const kept = check === 'late' || check === 'failed' ? undefined : check;
            // A pure gone says so on any network; one still being created, or not read, is
            // left to its page; else every block of its kill.
            const chainBlocks: ChainBlock[] | undefined =
                kind !== 'pure'
                    ? kept?.blocks
                    : read?.pureState === 'gone'
                      ? ['gone']
                      : read?.pureState === 'held'
                        ? kept?.blocks
                        : undefined;
            if (chainBlocks === undefined) return null;
            return {
                facts: removalFactsOf({
                    ...phone,
                    chainBlocks,
                    ...(kept?.announcement ? { chainAnnouncement: kept.announcement } : {}),
                }),
                failed,
            };
        };
        gather()
            .then(result => {
                if (active && result) setState({ id: account.id, ...result });
            })
            .catch(error => {
                console.warn('[useRemovalFacts] could not gather:', error);
                if (active) {
                    setState({
                        id: account.id,
                        facts: removalFactsOf({
                            ...base,
                            pkg: null,
                            here: null,
                            genesis: null,
                            ownCalls: [],
                            controllers: new Map(),
                        }),
                        failed: true,
                    });
                }
            });
        return () => {
            active = false;
        };
        // Gathered once per opening, on the network in view: what changes under an open view
        // is read again when it is opened again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [account?.id, open, generation]);

    // The routes came in after the opening: a proxy's chain step is read again with them, the
    // rest of what was said kept as it is.
    useEffect(() => {
        const step = proxyStep.current;
        if (!open || !account || kind !== 'proxy' || !step || step.id !== account.id) return;
        if (step.key === reachableKey || !offers(capabilities, 'routedSigning')) return;
        step.key = reachableKey;
        let active = true;
        void withinChainBudget(
            giveUpCheck({
                account,
                wallets,
                planRoute,
                signsAtOnce: signsAtOnceBy(wallets, reachable),
            })
        ).then(check => {
            if (!active || check === 'late' || check === 'failed' || !check) return;
            setState({
                id: account.id,
                facts: removalFactsOf({
                    ...step.phone,
                    chainBlocks: check.blocks,
                    ...(check.announcement ? { chainAnnouncement: check.announcement } : {}),
                }),
                failed: step.failed,
            });
        });
        return () => {
            active = false;
        };
        // Read again for the routes alone: an opening is the effect above.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reachableKey]);

    return {
        kind,
        network,
        facts: state.id === account?.id ? state.facts : null,
        failed: state.id === account?.id && state.failed,
    };
}
