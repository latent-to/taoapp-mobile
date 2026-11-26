/**
 * Every account shown in the portfolio, valued the one way the wallet values its own: the
 * Portfolio screen and the watch read it from here, so the two never disagree and the
 * chain is asked once for both.
 *
 * The active account comes from the wallet page's own read (PortfolioContext) while that
 * read belongs to it; every other shown account is read here, a few at a time, while
 * something on screen asks for the overview (`useAccountsOverview`) and the app is active.
 * Reads are kept per network — an account's snapshot is stamped with the network
 * generation and its last good copy is cached under the network's genesis (the network
 * cache invariant) — and none of it survives a network switch.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { AppState } from 'react-native';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { useMinStakeRao } from '@/src/hooks/useMinStakeRao';
import { useWallet } from '@/src/hooks/useWallet';
import {
    OVERVIEW_READ_CONCURRENCY,
    OVERVIEW_REFRESH_MS,
    accountRow,
    forEachLimited,
    overviewReadAddresses,
    portfolioTotal,
    type AccountRow,
    type AccountSnapshot,
    type PortfolioTotal,
} from '@/src/lib/accounts-overview';
import {
    deserializePortfolioWalletSnapshot,
    serializePortfolioWalletSnapshot,
} from '@/src/lib/last-good-source-cache';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import { untilAppActive } from '@/src/lib/read-again-on-socket-close';
import { readWalletSnapshot, walletSnapshotCache } from '@/src/lib/wallet-snapshot-read';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { isShownInPortfolio, type StoredWallet } from '@/src/types/wallet';

export interface OverviewAccount {
    readonly wallet: StoredWallet;
    readonly isActive: boolean;
    readonly row: AccountRow;
}

interface AccountsOverviewValue {
    /** Every account shown in the portfolio, by name. */
    readonly accounts: readonly OverviewAccount[];
    readonly total: PortfolioTotal;
    /** The chain's minimum stake the rows were valued with — null while unread. */
    readonly minStakeRao: bigint | null;
    /** Reads one account again — the Retry on a row that could not be read. */
    readonly retry: (address: string) => void;
    /**
     * One account's row, whether or not the portfolio shows it — read while a page asks for it
     * (`useAccountHoldings`).
     */
    readonly rowOf: (address: string) => AccountRow;
}

interface OverviewDemand {
    readonly acquire: () => void;
    readonly release: () => void;
    /** Reads this account while asked, the overview asked for or not; returns the release. */
    readonly want: (address: string) => () => void;
}

/** What has been read on one network: address → snapshot, and the reads that failed. */
interface OverviewRecords {
    readonly generation: number;
    readonly snapshots: Readonly<Record<string, AccountSnapshot>>;
    readonly failed: Readonly<Record<string, true>>;
}

// One identity for "nothing read yet": a fresh {} every render would re-derive every row.
const NO_SNAPSHOTS: Readonly<Record<string, AccountSnapshot>> = Object.freeze({});
const NO_FAILURES: Readonly<Record<string, true>> = Object.freeze({});

const AccountsOverviewContext = createContext<AccountsOverviewValue | undefined>(undefined);
const OverviewDemandContext = createContext<OverviewDemand | undefined>(undefined);

export function AccountsOverviewProvider({ children }: { children: React.ReactNode }) {
    const { generation } = useNetwork();
    const wallet = useWallet();
    const portfolio = usePortfolio();
    const { getStakeInfoStrict, getBalanceRaoStrict, getBasketValueStrict } = useSubtensor();
    const { spot, chainPricesObservedAt, screenerObservedAt } = useValuationInputs();
    const minStakeRao = useMinStakeRao();

    const [records, setRecords] = useState<OverviewRecords>({
        generation,
        snapshots: NO_SNAPSHOTS,
        failed: NO_FAILURES,
    });
    // Another network's reads are never shown, not even for the render before the reset.
    const snapshots = records.generation === generation ? records.snapshots : NO_SNAPSHOTS;
    const failedReads = records.generation === generation ? records.failed : NO_FAILURES;

    // Asked for by what is on screen: read while anything asks, idle otherwise.
    const [demanded, setDemanded] = useState(false);
    const demandCount = useRef(0);
    // Accounts a page asks for by name, each counted by its askers.
    const [wanted, setWanted] = useState<Readonly<Record<string, number>>>({});
    const demand = useMemo<OverviewDemand>(
        () => ({
            acquire: () => {
                demandCount.current += 1;
                if (demandCount.current === 1) setDemanded(true);
            },
            release: () => {
                demandCount.current = Math.max(0, demandCount.current - 1);
                if (demandCount.current === 0) setDemanded(false);
            },
            want: address => {
                setWanted(current => ({ ...current, [address]: (current[address] ?? 0) + 1 }));
                return () =>
                    setWanted(current => {
                        const { [address]: count = 0, ...rest } = current;
                        return count > 1 ? { ...rest, [address]: count - 1 } : rest;
                    });
            },
        }),
        []
    );

    const activeAddress = wallet.activeWallet?.address ?? null;
    // The overview's accounts while it is asked for; a page's own accounts whenever asked — on
    // their own, the list is not read for them. The wallet page reads the active account.
    const readAddresses = useMemo(() => {
        const asked = Object.keys(wanted).filter(address => address !== activeAddress);
        return [
            ...new Set([
                ...(demanded ? overviewReadAddresses(wallet.wallets, activeAddress) : []),
                ...asked,
            ]),
        ].sort();
    }, [demanded, wallet.wallets, activeAddress, wanted]);
    // Renaming or hiding another account changes the list, not this key: only a change in
    // who is read restarts the reads.
    const readKey = readAddresses.join(',');
    const readAddressesRef = useRef(readAddresses);
    readAddressesRef.current = readAddresses;
    const activeAddressRef = useRef(activeAddress);
    activeAddressRef.current = activeAddress;
    const generationRef = useRef(generation);
    generationRef.current = generation;

    // The first cycle waits for the wallet page's own first answer on this network.
    const reading =
        readAddresses.length > 0 &&
        wallet.isHydrated &&
        portfolio.walletReadSettledGeneration === generation;

    const readOne = useCallback(
        async (address: string) => {
            const readGeneration = generation;
            const scope = captureNetworkCacheScope();
            const stillWanted = () =>
                generationRef.current === readGeneration &&
                isNetworkCacheScopeActive(scope) &&
                readAddressesRef.current.includes(address);
            try {
                const result = await readWalletSnapshot(
                    { getStakeInfoStrict, getBalanceRaoStrict, getBasketValueStrict },
                    address,
                    { untilActive: untilAppActive, stillWanted }
                );
                if (result.status === 'superseded' || !stillWanted()) return;
                const [stakeInfo, unstakedRao, basket] = result.value;
                const snapshot: AccountSnapshot = {
                    stakeInfo,
                    unstakedRao,
                    basket,
                    observedAt: Date.now(),
                };
                setRecords(prev => {
                    const base =
                        prev.generation === readGeneration
                            ? prev
                            : {
                                  generation: readGeneration,
                                  snapshots: NO_SNAPSHOTS,
                                  failed: NO_FAILURES,
                              };
                    const { [address]: _cleared, ...failed } = base.failed;
                    return {
                        generation: readGeneration,
                        snapshots: { ...base.snapshots, [address]: snapshot },
                        failed,
                    };
                });
                // The active account's cache is the wallet page's to write.
                if (address !== activeAddressRef.current) {
                    void walletSnapshotCache(scope, address)
                        .store(serializePortfolioWalletSnapshot({ stakeInfo, unstakedRao, basket }))
                        .catch(error => {
                            console.warn('[AccountsOverview] Cache store failed:', error);
                        });
                }
            } catch (error) {
                if (!stillWanted()) return;
                console.warn('[AccountsOverview] Account read failed:', error);
                setRecords(prev =>
                    prev.generation === readGeneration
                        ? { ...prev, failed: { ...prev.failed, [address]: true } }
                        : {
                              generation: readGeneration,
                              snapshots: NO_SNAPSHOTS,
                              failed: { [address]: true },
                          }
                );
            }
        },
        [generation, getStakeInfoStrict, getBalanceRaoStrict, getBasketValueStrict]
    );

    // One run of reads at a time, whoever asks — the timer, a return to the app, a new
    // asker, a Retry: what is asked while one runs is owed, address by address, and read
    // right after it — if anything still asks. That keeps the reads to
    // OVERVIEW_READ_CONCURRENCY at once, and a Retry to its own account.
    const runningReads = useRef(false);
    const readsOwed = useRef(new Set<string>());
    const readingRef = useRef(reading);
    readingRef.current = reading;
    const runReads = useCallback(
        (addresses: readonly string[]) => {
            // Not now — Face ID over the app, Control Centre: owed, and read on the return.
            if (AppState.currentState !== 'active' || runningReads.current) {
                addresses.forEach(address => readsOwed.current.add(address));
                return;
            }
            runningReads.current = true;
            // This run pays what was owed for these accounts: a return to the app that both
            // reads everything and settles the debt reads each account once. It relies on
            // useAppForeground subscribing before the owed-reads listener below: the full
            // read starts first, and the listener then finds it running.
            addresses.forEach(address => readsOwed.current.delete(address));
            void forEachLimited(addresses, OVERVIEW_READ_CONCURRENCY, address =>
                // Gone from the list since the run began: removed, hidden or now active.
                readAddressesRef.current.includes(address) ? readOne(address) : Promise.resolve()
            ).finally(() => {
                runningReads.current = false;
                const owed = [...readsOwed.current];
                readsOwed.current.clear();
                if (owed.length === 0 || !readingRef.current) return;
                // The owed run is today's: a network switch meanwhile brought a new reader.
                runReadsRef.current(owed);
            });
        },
        [readOne]
    );
    const runReadsRef = useRef(runReads);
    runReadsRef.current = runReads;
    const readAll = useCallback(() => runReads(readAddressesRef.current), [runReads]);

    // Last good copies first, read-only: a row opens on its last figures, not a skeleton.
    useEffect(() => {
        if (readKey === '') return;
        const restoreGeneration = generation;
        const scope = captureNetworkCacheScope();
        let cancelled = false;
        for (const address of readKey.split(',')) {
            void walletSnapshotCache(scope, address)
                .load()
                .then(restored => {
                    if (
                        cancelled ||
                        restored === null ||
                        generationRef.current !== restoreGeneration ||
                        !isNetworkCacheScopeActive(scope)
                    ) {
                        return;
                    }
                    const { stakeInfo, unstakedRao, basket } = deserializePortfolioWalletSnapshot(
                        restored.data
                    );
                    setRecords(prev => {
                        const base =
                            prev.generation === restoreGeneration
                                ? prev
                                : {
                                      generation: restoreGeneration,
                                      snapshots: NO_SNAPSHOTS,
                                      failed: NO_FAILURES,
                                  };
                        // A live read that landed first is newer than the copy.
                        if (base.snapshots[address]) return base;
                        return {
                            ...base,
                            snapshots: {
                                ...base.snapshots,
                                [address]: {
                                    stakeInfo,
                                    unstakedRao,
                                    basket,
                                    observedAt: restored.observedAt,
                                    kept: true,
                                },
                            },
                        };
                    });
                })
                .catch(error => {
                    console.warn('[AccountsOverview] Cache restore failed:', error);
                });
        }
        return () => {
            cancelled = true;
        };
    }, [readKey, generation]);

    // Who the running cycle reads: a page asking for one more account (or done with one) reads
    // only the newcomer, not the whole list again.
    const cycleRef = useRef<{ generation: number; key: string } | null>(null);
    useEffect(() => {
        if (!reading || readKey === '') {
            cycleRef.current = null;
            return;
        }
        const before = cycleRef.current;
        cycleRef.current = { generation, key: readKey };
        if (before && before.generation === generation && before.key !== readKey) {
            const read = new Set(before.key.split(','));
            const newcomers = readKey.split(',').filter(address => !read.has(address));
            if (newcomers.length > 0) runReads(newcomers);
        } else {
            readAll();
        }
        const timer = setInterval(readAll, OVERVIEW_REFRESH_MS);
        return () => clearInterval(timer);
    }, [reading, readKey, readAll, runReads, generation]);

    useAppForeground(() => {
        if (reading) readAll();
    });

    // Back from a glance or an unlock: whatever fell due while away is read at once, not at
    // the next turn of the clock.
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active' || runningReads.current || !readingRef.current) return;
            const owed = [...readsOwed.current];
            readsOwed.current.clear();
            if (owed.length > 0) runReadsRef.current(owed);
        });
        return () => subscription.remove();
    }, []);

    // The active account is the wallet page's to read again; every other one is read here.
    const refreshWallet = portfolio.refresh;
    const retry = useCallback(
        (address: string) => {
            if (address === activeAddressRef.current) void refreshWallet();
            else if (readAddressesRef.current.includes(address)) runReads([address]);
        },
        [refreshWallet, runReads]
    );
    // The wallet page could not read the active account and has nothing kept: its row says
    // so and offers Retry, instead of loading for ever.
    const activeReadFailed =
        portfolio.chainErrorGeneration === generation &&
        !(portfolio.hasVisibleWalletSnapshot && portfolio.snapshotAddress === activeAddress);

    // The active account is the wallet page's own read while it belongs to it; until then
    // (a switch in flight) its last overview figures, and failing those, loading — never 0.
    const activeSnapshot = useMemo<AccountSnapshot | null>(
        () =>
            activeAddress !== null &&
            portfolio.hasVisibleWalletSnapshot &&
            portfolio.snapshotAddress === activeAddress
                ? {
                      stakeInfo: portfolio.stakeInfo,
                      unstakedRao: portfolio.unstakedRao,
                      basket: portfolio.basket,
                      observedAt: portfolio.walletObservedAt,
                      // The wallet page shows its last good copy until its live read lands.
                      kept: !portfolio.isWalletSnapshotLiveReady,
                  }
                : null,
        [
            activeAddress,
            portfolio.hasVisibleWalletSnapshot,
            portfolio.snapshotAddress,
            portfolio.stakeInfo,
            portfolio.unstakedRao,
            portfolio.basket,
            portfolio.walletObservedAt,
            portfolio.isWalletSnapshotLiveReady,
        ]
    );
    // The wallet page's read is this account's newest: kept here too, so when the account
    // stops being the active one its row goes on from it, not from an older overview read.
    useEffect(() => {
        if (activeAddress === null || activeSnapshot === null) return;
        setRecords(prev => {
            const base =
                prev.generation === generation
                    ? prev
                    : { generation, snapshots: NO_SNAPSHOTS, failed: NO_FAILURES };
            // An undated copy (restored, not yet read live) never replaces a dated read.
            const held = base.snapshots[activeAddress];
            if (held && (held.observedAt ?? 0) >= (activeSnapshot.observedAt ?? 0)) return prev;
            const { [activeAddress]: _cleared, ...failed } = base.failed;
            return {
                generation,
                snapshots: { ...base.snapshots, [activeAddress]: activeSnapshot },
                failed,
            };
        });
    }, [activeAddress, activeSnapshot, generation]);

    const accounts = useMemo<OverviewAccount[]>(
        () =>
            // By name, as every account list in the app — the watch pages through this order too.
            sortAccountsByLabel(wallet.wallets.filter(isShownInPortfolio)).map(account => {
                const isActive = account.address === activeAddress;
                const snapshot =
                    (isActive ? activeSnapshot : null) ?? snapshots[account.address] ?? null;
                return {
                    wallet: account,
                    isActive,
                    row: accountRow({
                        snapshot,
                        failed: isActive ? activeReadFailed : failedReads[account.address] === true,
                        spot,
                        minStakeRao,
                        chainPricesObservedAt,
                        screenerObservedAt,
                    }),
                };
            }),
        [
            wallet.wallets,
            activeAddress,
            activeSnapshot,
            snapshots,
            failedReads,
            activeReadFailed,
            spot,
            minStakeRao,
            chainPricesObservedAt,
            screenerObservedAt,
        ]
    );
    const total = useMemo(() => portfolioTotal(accounts.map(account => account.row)), [accounts]);

    const rowOf = useCallback(
        (address: string): AccountRow => {
            const isActive = address === activeAddress;
            return accountRow({
                snapshot: (isActive ? activeSnapshot : null) ?? snapshots[address] ?? null,
                failed: isActive ? activeReadFailed : failedReads[address] === true,
                spot,
                minStakeRao,
                chainPricesObservedAt,
                screenerObservedAt,
            });
        },
        [
            activeAddress,
            activeSnapshot,
            snapshots,
            activeReadFailed,
            failedReads,
            spot,
            minStakeRao,
            chainPricesObservedAt,
            screenerObservedAt,
        ]
    );

    const value = useMemo<AccountsOverviewValue>(
        () => ({ accounts, total, minStakeRao, retry, rowOf }),
        [accounts, total, minStakeRao, retry, rowOf]
    );

    return (
        <OverviewDemandContext.Provider value={demand}>
            <AccountsOverviewContext.Provider value={value}>
                {children}
            </AccountsOverviewContext.Provider>
        </OverviewDemandContext.Provider>
    );
}

/** The overview, read while `enabled`: what asks for it keeps the reads going. */
export function useAccountsOverview({ enabled }: { enabled: boolean }): AccountsOverviewValue {
    const demand = useContext(OverviewDemandContext);
    const value = useContext(AccountsOverviewContext);
    if (!demand || !value) {
        throw new Error('useAccountsOverview must be used within AccountsOverviewProvider');
    }
    useEffect(() => {
        if (!enabled) return;
        demand.acquire();
        return demand.release;
    }, [enabled, demand]);
    return value;
}

/** One account's holdings, read while the page that asks is shown — hidden or not. */
export function useAccountHoldings(address: string | null): {
    readonly row: AccountRow | null;
    readonly retry: () => void;
} {
    const demand = useContext(OverviewDemandContext);
    const value = useContext(AccountsOverviewContext);
    if (!demand || !value) {
        throw new Error('useAccountHoldings must be used within AccountsOverviewProvider');
    }
    // Only this account is read for the page, not the whole overview.
    useEffect(() => (address ? demand.want(address) : undefined), [address, demand]);
    const { rowOf, retry } = value;
    // One row per read, not per render: a page memoised on it rebuilds only when it changes.
    const row = useMemo(() => (address ? rowOf(address) : null), [address, rowOf]);
    return {
        row,
        retry: () => {
            if (address) retry(address);
        },
    };
}
