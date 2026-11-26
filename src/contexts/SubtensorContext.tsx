import type { TransactionPublicationGuard } from '@/src/types/ledger';
import { AppState } from 'react-native';
import { runWhenIdle } from '@/src/lib/when-idle';
/**
 * Subtensor Context
 *
 * Provides global access to Subtensor WebSocket client.
 * Uses event-based connection status updates (no polling).
 * Does NOT disconnect on app background - connections are lazy and reconnect on demand.
 */

import React, {
    createContext,
    useEffect,
    useState,
    useCallback,
    useMemo,
    useRef,
    useSyncExternalStore,
} from 'react';
import {
    type AccountBalancesRao,
    StakeInfo,
    SubtensorGenesisMismatchError,
    TransactionPayload,
    TransactionMethod,
    type ExtrinsicEvent,
    type InclusionReceipt,
} from '@/src/lib/subtensor-ws-client';
import type { BasketBuyCheck, BasketCard, BasketList } from '@/src/lib/basket-buy';
import type { DecodedColdkeyIdentity, DecodedSubnetIdentity } from '@/src/lib/subnet-admin';
import {
    getActiveSubtensorClient,
    isActiveSubtensorClientGeneration,
} from '@/src/lib/subtensor-client-owner';
import { useNetwork } from './NetworkContext';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import type { ChainSetupPhase } from '@/src/lib/network-ux';
import {
    SubnetMetadataLaunchClient,
    createMemorySubnetMetadataPersistence,
    createSubnetMetadataPersistence,
    type SubnetMetadataSnapshot,
} from '@/src/lib/subnet-metadata';
import type { SubnetTradeItem } from '@/src/lib/subnet-trade';
import type { HalvingSnapshot } from '@/src/lib/halvings';
import type { MetagraphItem, ValidatorIdentity } from '@/src/types/api';
import type { SubnetValidator } from '@/src/backendless/validators';
import type { HotkeyAlphaRow, MyValidatorsSnapshot } from '@/src/lib/my-validators';
import type { BasketValue, ClaimCheck, RootClaimSnapshot } from '@/src/lib/root-claim';
import type { StakeLockSnapshot } from '@/src/lib/stake-locks';
import { createLastGoodCache } from '@/src/lib/last-good-cache';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import {
    hasOwnedSourceValue,
    isSubnetTradeListCachePayload,
    resolveOwnedSourceList,
    subtensorTradeOwnerKey,
    subtensorTradeListCacheKey,
    type OwnedSourceRecord,
} from '@/src/lib/last-good-source-cache';

import type { TransactionSigningProfile } from '@/src/types/wallet';
import type { LedgerPreparedTransaction } from '@/src/lib/ledger-transaction';
import type { LedgerOperationOptions } from '@/src/types/ledger';
import { servesBackend } from '@/src/backendless/availability';
import { allowsLegacyFinneyMetadata } from '@/src/backendless/own-node';

// Matches the head stream's freshness window, so a healthy link makes every tick a
// no-op and a silently dead socket is probed within about a minute.
const LIVENESS_TICK_MS = 30_000;

interface StakeParams {
    hotkey: string;
    netuid: number;
    amount: string;
    limitPrice?: string | number | null;
    allowPartial?: boolean;
}

export interface SubtensorContextValue {
    isConnected: boolean;
    /** What the chain is busy with before pages can be live; null once it is ready. */
    chainSetupPhase: ChainSetupPhase | null;
    subnetMetadata: SubnetMetadataSnapshot;
    isSubnetMetadataLoading: boolean;
    subnetMetadataError: string | null;
    subnetMetadataErrorGeneration: number | null;
    subnetMetadataStatus: 'loading' | 'live' | 'offline-cache' | 'unavailable';
    subnetMetadataUpdatedAt: number | null;
    subnetTradeItems: SubnetTradeItem[];
    /** True once this network has visible direct-trade source data, even when empty. */
    hasVisibleSubnetTradeData: boolean;
    isSubnetTradeLoading: boolean;
    subnetTradeError: string | null;
    subnetTradeErrorGeneration: number | null;
    retrySubnetTradeItems: () => Promise<void>;
    readyGeneration: number | null;
    /**
     * The wallet's first chain read on this network generation has an answer — success or
     * failure. The subnet logo refresh waits for it: its V15 decode holds the one JS thread
     * for about a second, and the logos are already on screen from the last good cache.
     */
    markWalletReadSettled: (generation: number) => void;
    getStakeInfo: (coldkey: string) => Promise<StakeInfo[]>;
    getBalance: (address: string) => Promise<number>;
    getStakeInfoStrict: (coldkey: string) => Promise<StakeInfo[]>;
    getBalanceStrict: (address: string) => Promise<number>;
    /** The free balance in rao: what amounts are sized from. */
    getBalanceRaoStrict: (address: string) => Promise<bigint>;
    /** Free, reserved and frozen in rao: what a transfer can spend is sized from them. */
    getAccountBalancesRaoStrict: (address: string) => Promise<AccountBalancesRao>;
    /** The least an account may hold and still exist, in rao; null when unreadable. */
    getExistentialDepositRao: () => Promise<bigint | null>;
    getDelegateTake: (hotkey: string) => Promise<number | null>;
    /** The coldkey's hotkeys and their subnet registrations, rao carried as strings. */
    getMyValidators: (coldkey: string) => Promise<MyValidatorsSnapshot>;
    /** One validator's alpha per subnet, straight from chain (rao strings). */
    getHotkeyAlphaByNetuid: (hotkey: string) => Promise<HotkeyAlphaRow[]>;
    /** The subnets the coldkey owns, by one batched SubnetOwner probe. */
    getOwnedSubnets: (coldkey: string) => Promise<number[]>;
    /** Root's validators and stake, read from the chain (backendless networks). */
    getRootMetagraphFromChain: () => Promise<MetagraphItem[]>;
    /** These validators' names and logos, read from the chain (backendless networks). */
    getValidatorIdentitiesFromChain: (hotkeys: readonly string[]) => Promise<ValidatorIdentity[]>;
    /** A subnet's validators and stake, read from the chain (backendless networks). */
    getSubnetValidatorsFromChain: (netuid: number) => Promise<SubnetValidator[]>;
    /** TAO issued against the 21M cap and the reward a block mints now. */
    getHalvings: () => Promise<HalvingSnapshot>;
    getStakeLockSnapshot: (
        coldkey: string,
        stakedPairs: { netuid: number; hotkey: string }[]
    ) => Promise<StakeLockSnapshot>;
    /** What the coldkey can claim from the root validators' baskets, previewed by the runtime. */
    getRootClaim: (
        coldkey: string,
        profile?: TransactionSigningProfile
    ) => Promise<RootClaimSnapshot>;
    /** One validator's preview, fund size and fee, for the re-check right before signing. */
    getRootClaimCheck: (
        coldkey: string,
        hotkey: string,
        profile?: TransactionSigningProfile
    ) => Promise<ClaimCheck>;
    /** What the coldkey's baskets are worth as a holding: what claiming them would pay. */
    getBasketValueStrict: (coldkey: string) => Promise<BasketValue>;
    /** One validator's basket for its page: the fund, seeding, and the coldkey's part. */
    getBasketCard: (hotkey: string, coldkey: string | null) => Promise<BasketCard>;
    /** Every validator's basket, with the coldkey's part of each. */
    getBasketList: (coldkey: string | null) => Promise<BasketList>;
    /** Everything a basket buy is checked against, read live before it is offered and signed. */
    getBasketBuyCheck: (coldkey: string, hotkey: string) => Promise<BasketBuyCheck>;
    /** What an included extrinsic emitted. */
    getExtrinsicEvents: (receipt: InclusionReceipt) => Promise<ExtrinsicEvent[]>;
    /** A subnet's on-chain identity, or null when none is set. */
    getSubnetIdentity: (netuid: number) => Promise<DecodedSubnetIdentity | null>;
    /** A coldkey's on-chain identity, or null when none is set. */
    getColdkeyIdentity: (coldkey: string) => Promise<DecodedColdkeyIdentity | null>;
    /** Live set_identity prerequisite: owns a hotkey registered on any network. */
    canSetColdkeyIdentity: (coldkey: string) => Promise<boolean>;
    /** Rao in, rao out: the pool's own answer, exact. */
    simSwapAlphaForTao: (netuid: number, alphaRao: bigint) => Promise<bigint>;
    simSwapTaoForAlpha: (netuid: number, taoRao: bigint) => Promise<bigint>;
    simSwapTaoFeeRao: (netuid: number, taoRao: bigint) => Promise<bigint>;
    /** Build the stake call as a structured method object */
    buildStakeMethod: (params: StakeParams) => TransactionMethod;
    /** Build the unstake call as a structured method object */
    buildUnstakeMethod: (params: StakeParams) => TransactionMethod;
    /** Move stake between subnets on the same validator, with price protection */
    buildSwapStakeLimitMethod: (params: {
        hotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amount: string;
        limitPrice?: string | number | null;
        allowPartial?: boolean;
    }) => TransactionMethod;
    /** Move stake to a different validator — the runtime offers no price protection here */
    buildMoveStakeMethod: (params: {
        originHotkey: string;
        destinationHotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amount: string;
    }) => TransactionMethod;
    /** Move stake to a different validator across subnets, under the swap's ratio guard */
    buildMoveStakeLimitMethod: (params: {
        originHotkey: string;
        destinationHotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amount: string;
        limitPrice?: string | number | null;
        allowPartial?: boolean;
    }) => TransactionMethod;
    /**
     * The connected runtime carries `move_stake_limit`. False until proven on this
     * connection — an unproven guard must plan as if it did not exist.
     */
    moveStakeLimitAvailable: boolean;
    /** Exit a position completely; the chain reads the balance so nothing is left behind */
    buildRemoveStakeFullLimitMethod: (params: {
        hotkey: string;
        netuid: number;
        limitPrice?: string | number | null;
    }) => TransactionMethod;
    /** Exact network fee for a call, or null when the runtime does not expose it */
    estimateFeeRao: (
        address: string,
        method: TransactionMethod,
        profile?: TransactionSigningProfile
    ) => Promise<bigint | null>;
    estimateShieldWrapperFeeRao: (
        address: string,
        innerMethod: TransactionMethod,
        profile?: TransactionSigningProfile,
        innerSigner?: { address: string; profile?: TransactionSigningProfile }
    ) => Promise<bigint | null>;
    /** Chain dust threshold in exact rao, or null when it could not be read */
    getMinStakeRao: () => Promise<bigint | null>;
    getSubtokenEnabled: (netuid: number) => Promise<boolean>;
    /** Chain marginal alpha prices (TAO per alpha), the pool's own spot for price impact. */
    /** netuid → TAO rao per one whole alpha, exactly as the chain quotes it. */
    getAlphaPrices: () => Promise<Record<string, bigint>>;
    /** Current head, for recording where a submitted transaction should be looked for */
    getBlockInfo: () => Promise<{ blockHash: string; blockNumber: number }>;
    /** Build atomic batch — all calls succeed or all revert */
    buildBatchAllMethod: (calls: TransactionMethod[]) => TransactionMethod;
    /** Build Balances.transfer_keep_alive method */
    buildTransferMethod: (params: { dest: string; amount: bigint }) => TransactionMethod;
    /** Build the transaction payload a signer signs */
    buildTransactionPayload: (
        address: string,
        method: TransactionMethod,
        profile?: TransactionSigningProfile,
        /** A site-routed signature's era; the app's own by default. */
        eraPeriod?: number
    ) => Promise<TransactionPayload>;
    assertLedgerPayloadCurrent: (
        payload: TransactionPayload,
        options?: LedgerOperationOptions
    ) => Promise<void>;
    prepareLedgerTransaction: (
        payload: TransactionPayload,
        options?: LedgerOperationOptions
    ) => Promise<LedgerPreparedTransaction>;
    /** Submit signed extrinsic to the chain */
    submitSignedExtrinsic: (
        signedExtrinsicHex: string,
        guard?: TransactionPublicationGuard
    ) => Promise<string>;
    /** Read MevShield::NextKey ML-KEM-768 public key from chain */
    getMevShieldNextKey: () => Promise<Uint8Array>;
    getMevShieldPendingKey: () => Promise<Uint8Array>;
    getMevShieldPendingKeyExpiry: () => Promise<number | null>;
    getMevShieldNextKeyExpiry: () => Promise<number | null>;
    buildShieldInnerPayload: (
        address: string,
        method: TransactionMethod,
        nonce: number,
        profile?: TransactionSigningProfile
    ) => Promise<TransactionPayload>;
    buildShieldWrapperPayload: (
        address: string,
        method: TransactionMethod,
        nonce?: number,
        profile?: TransactionSigningProfile
    ) => Promise<TransactionPayload>;
    buildShieldWrapperMethod: (ciphertextHex: string) => TransactionMethod;
    hashExtrinsic: (signedExtrinsic: string) => string;
    getAccountNonce: (address: string) => Promise<number>;
    getBlockNumber: () => Promise<number>;
    getBlockNumberForHash: (blockHash: string) => Promise<number | null>;
    /** Build transaction payload with mortal era period 16 (for MEV relay) */
    buildMevRelayTransactionPayload: (
        address: string,
        method: TransactionMethod,
        profile?: TransactionSigningProfile
    ) => Promise<TransactionPayload>;
}

export const SubtensorContext = createContext<SubtensorContextValue | undefined>(undefined);

export function SubtensorProvider({ children }: { children: React.ReactNode }) {
    const { generation, profile, capabilities } = useNetwork();
    const backendServed = servesBackend(capabilities);
    const subtensorWS = getActiveSubtensorClient();
    const [isConnected, setIsConnected] = useState(false);
    // Read straight off the client, never copied into state: a network switch reads the
    // new client's phase in the same render, with no frame of the old network's answer.
    const chainSetupPhase: ChainSetupPhase | null = useSyncExternalStore(
        useCallback(
            onStoreChange => {
                subtensorWS.setSetupPhaseCallback(onStoreChange);
                return () => subtensorWS.setSetupPhaseCallback(null);
            },
            [subtensorWS]
        ),
        () => subtensorWS.chainSetupPhase()
    );
    const [moveStakeLimitAvailable, setMoveStakeLimitAvailable] = useState(false);

    // Probed per connection, never assumed: the guarded move call is newer than some
    // runtimes, and a plan built on an absent call would be refused at signing.
    useEffect(() => {
        setMoveStakeLimitAvailable(false);
        if (!isConnected) return;
        let cancelled = false;
        void subtensorWS.hasChainCall('SubtensorModule.move_stake_limit').then(available => {
            if (!cancelled && isActiveSubtensorClientGeneration(subtensorWS, generation)) {
                setMoveStakeLimitAvailable(available);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [isConnected, generation, subtensorWS]);
    const [subnetMetadata, setSubnetMetadata] = useState<SubnetMetadataSnapshot>(() => new Map());
    const [isSubnetMetadataLoading, setIsSubnetMetadataLoading] = useState(true);
    const [subnetMetadataError, setSubnetMetadataError] = useState<string | null>(null);
    const [subnetMetadataStatus, setSubnetMetadataStatus] = useState<
        'loading' | 'live' | 'offline-cache' | 'unavailable'
    >('loading');
    const [subnetMetadataUpdatedAt, setSubnetMetadataUpdatedAt] = useState<number | null>(null);
    const [liveTradeRecord, setLiveTradeRecord] = useState<OwnedSourceRecord<
        SubnetTradeItem[]
    > | null>(null);
    const [restoredTradeRecord, setRestoredTradeRecord] = useState<OwnedSourceRecord<
        SubnetTradeItem[]
    > | null>(null);
    const [isSubnetTradeLoading, setIsSubnetTradeLoading] = useState(true);
    const [subnetTradeError, setSubnetTradeError] = useState<string | null>(null);
    const [metadataGeneration, setMetadataGeneration] = useState<number | null>(null);
    const [tradeGeneration, setTradeGeneration] = useState<number | null>(null);
    const [metadataErrorGeneration, setMetadataErrorGeneration] = useState<number | null>(null);
    const [tradeErrorGeneration, setTradeErrorGeneration] = useState<number | null>(null);
    const tradeRestoreOwnerRef = useRef(0);
    const tradeRequestSequenceRef = useRef(0);
    const latestTradeRequestRef = useRef(0);
    const retrySubnetTradeItemsRef = useRef<() => Promise<void>>(async () => undefined);
    // Remembered, not only awaited: the wallet (a child) can settle before this provider's
    // effect starts waiting — children's effects run first.
    const walletReadSettledRef = useRef<number | null>(null);
    const walletReadWaiterRef = useRef<{ generation: number; resolve: () => void } | null>(null);
    const markWalletReadSettled = useCallback((settledGeneration: number) => {
        walletReadSettledRef.current = settledGeneration;
        const waiter = walletReadWaiterRef.current;
        if (waiter?.generation !== settledGeneration) return;
        walletReadWaiterRef.current = null;
        waiter.resolve();
    }, []);
    const retrySubnetTradeItems = useCallback(async () => {
        await retrySubnetTradeItemsRef.current();
    }, []);

    // Back on screen: one cheap liveness check, so a socket that died while the app was
    // away is found within the probe window instead of a first read's full one. The
    // client itself decides from its head stream whether anything needs sending at all.
    useAppForeground(() => subtensorWS.checkLiveness(), 0);

    // While on screen: the same cheap check on a slow tick, because a phone radio drops
    // a socket without closing it and an idle app would otherwise never notice. A fresh
    // finalized-head stream makes the tick a no-op, so a healthy link sends nothing.
    useEffect(() => {
        const timer = setInterval(() => {
            if (AppState.currentState === 'active') subtensorWS.checkLiveness();
        }, LIVENESS_TICK_MS);
        return () => clearInterval(timer);
    }, [subtensorWS]);

    // Set up event-based connection status updates
    useEffect(() => {
        // Before the first connect: the signing metadata decodes from disk while the socket
        // is still opening. Deferred to idle time, because the decode holds the JS thread
        // for the whole createType('Metadata') and the user may already be tapping.
        const prewarm = runWhenIdle(() => subtensorWS.prewarmMetadata());
        let cancelled = false;
        const isCurrentGeneration = () =>
            !cancelled && isActiveSubtensorClientGeneration(subtensorWS, generation);
        const persistence =
            profile.persistence === 'memory-only'
                ? createMemorySubnetMetadataPersistence()
                : createSubnetMetadataPersistence(profile.expectedGenesisHash, {
                      allowLegacyFinney: allowsLegacyFinneyMetadata(profile),
                  });
        const subnetMetadataLaunchClient = new SubnetMetadataLaunchClient(async () => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getAllDynamicInfo();
        }, persistence);
        setIsConnected(false);
        setIsSubnetMetadataLoading(true);
        setSubnetMetadataStatus('loading');
        setSubnetMetadata(new Map());
        setSubnetMetadataError(null);
        setSubnetMetadataUpdatedAt(null);
        setLiveTradeRecord(null);
        setRestoredTradeRecord(null);
        setIsSubnetTradeLoading(true);
        setSubnetTradeError(null);
        setMetadataGeneration(null);
        setTradeGeneration(null);
        setMetadataErrorGeneration(null);
        setTradeErrorGeneration(null);
        const tradeCacheScope = captureNetworkCacheScope();
        const tradeOwnerKey = subtensorTradeOwnerKey(tradeCacheScope);
        const tradeRestoreOwner = ++tradeRestoreOwnerRef.current;

        subtensorWS.setConnectionChangeCallback((connected: boolean) => {
            if (isCurrentGeneration()) {
                console.log(
                    `[Subtensor] Connection status: ${connected ? 'Connected' : 'Disconnected'}`
                );
                setIsConnected(connected);
            }
        });

        let walletReadWaiter: { generation: number; resolve: () => void } | null = null;
        const walletReadSettled = new Promise<void>(resolve => {
            if (walletReadSettledRef.current === generation) return resolve();
            walletReadWaiter = { generation, resolve };
            walletReadWaiterRef.current = walletReadWaiter;
        });

        const loadAndRefreshSubnetMetadata = async () => {
            const loaded = await subnetMetadataLaunchClient.loadLastGood();
            if (isCurrentGeneration()) {
                if (loaded.snapshot.size > 0) {
                    setSubnetMetadata(loaded.snapshot);
                    setSubnetMetadataStatus('offline-cache');
                    setSubnetMetadataUpdatedAt(loaded.updatedAt);
                }
                setSubnetMetadataError(loaded.error?.message ?? null);
            }

            await walletReadSettled;
            if (!isCurrentGeneration()) return;
            const refreshed = await subnetMetadataLaunchClient.refreshForLaunch(loaded.snapshot);
            if (isCurrentGeneration()) {
                if (refreshed.refreshError instanceof SubtensorGenesisMismatchError) {
                    setSubnetMetadata(new Map());
                    setSubnetMetadataUpdatedAt(null);
                    setSubnetMetadataStatus('unavailable');
                } else if (!refreshed.refreshError) {
                    setSubnetMetadataStatus('live');
                    setSubnetMetadataUpdatedAt(Date.now());
                    setMetadataGeneration(generation);
                } else if (refreshed.snapshot.size === 0) {
                    setSubnetMetadataStatus('unavailable');
                }
                if (
                    !(refreshed.refreshError instanceof SubtensorGenesisMismatchError) &&
                    refreshed.snapshot.size > 0
                ) {
                    setSubnetMetadata(refreshed.snapshot);
                }
                const errors = [
                    loaded.error,
                    refreshed.refreshError,
                    refreshed.persistenceError,
                ].filter((error): error is Error => error !== null);
                setSubnetMetadataError(
                    errors.length > 0 ? errors.map(error => error.message).join('; ') : null
                );
                setMetadataErrorGeneration(refreshed.refreshError ? generation : null);
                setIsSubnetMetadataLoading(false);
            }
        };

        void loadAndRefreshSubnetMetadata();
        const tradeCache = backendServed
            ? null
            : createLastGoodCache({
                  key: subtensorTradeListCacheKey(tradeCacheScope),
                  scope: tradeCacheScope,
                  isData: isSubnetTradeListCachePayload,
              });
        const refreshSubnetTradeItems = async () => {
            if (!isCurrentGeneration()) return;
            const requestId = ++tradeRequestSequenceRef.current;
            latestTradeRequestRef.current = requestId;
            const isCurrentTradeRequest = () =>
                isCurrentGeneration() && latestTradeRequestRef.current === requestId;
            setIsSubnetTradeLoading(true);
            setSubnetTradeError(null);
            setTradeErrorGeneration(null);

            if (backendServed) {
                if (!isCurrentTradeRequest()) return;
                setTradeGeneration(generation);
                setIsSubnetTradeLoading(false);
                return;
            }

            try {
                await walletReadSettled;
                if (!isCurrentTradeRequest()) return;
                const items = await subtensorWS.getSubnetTradeItems();
                if (!isCurrentTradeRequest()) return;
                setLiveTradeRecord({
                    ownerKey: tradeOwnerKey,
                    data: items,
                    observedAt: Date.now(),
                });
                setTradeGeneration(generation);
                if (
                    tradeCache &&
                    isCurrentTradeRequest() &&
                    isNetworkCacheScopeActive(tradeCacheScope)
                ) {
                    void tradeCache.store(items).catch(error => {
                        console.warn('[Subtensor] Trade cache store failed:', error);
                    });
                }
            } catch (error) {
                if (!isCurrentTradeRequest()) return;
                console.warn('[Subtensor] Trade data unavailable:', error);
                setSubnetTradeError(
                    error instanceof Error ? error.message : 'Trade data is unavailable.'
                );
                setTradeErrorGeneration(generation);
            } finally {
                if (isCurrentTradeRequest()) {
                    setIsSubnetTradeLoading(false);
                }
            }
        };
        retrySubnetTradeItemsRef.current = refreshSubnetTradeItems;

        if (tradeCache) {
            void tradeCache
                .load()
                .then(restored => {
                    if (
                        tradeRestoreOwnerRef.current !== tradeRestoreOwner ||
                        !isCurrentGeneration() ||
                        !isNetworkCacheScopeActive(tradeCacheScope)
                    ) {
                        return;
                    }
                    setRestoredTradeRecord(
                        restored
                            ? {
                                  ownerKey: tradeOwnerKey,
                                  data: restored.data,
                                  observedAt: restored.observedAt,
                              }
                            : null
                    );
                })
                .catch(error => {
                    console.warn('[Subtensor] Trade cache restore failed:', error);
                });
        }
        void refreshSubnetTradeItems();

        return () => {
            cancelled = true;
            prewarm.cancel();
            if (walletReadWaiter && walletReadWaiterRef.current === walletReadWaiter) {
                walletReadWaiterRef.current = null;
            }
            walletReadWaiter?.resolve();
            retrySubnetTradeItemsRef.current = async () => undefined;
            subtensorWS.setConnectionChangeCallback(null);
        };
    }, [
        backendServed,
        generation,
        profile.expectedGenesisHash,
        profile.id,
        profile.persistence,
        profile.customSession?.sessionId,
        subtensorWS,
    ]);

    // All methods use ensureConnected() - lazy connection on demand
    const getStakeInfo = useCallback(
        async (coldkey: string): Promise<StakeInfo[]> => {
            await subtensorWS.ensureConnected();
            return await subtensorWS.getStakeInfoForColdkey(coldkey);
        },
        [subtensorWS]
    );

    const getBalance = useCallback(
        async (address: string): Promise<number> => {
            await subtensorWS.ensureConnected();
            return await subtensorWS.getBalanceForColdkey(address);
        },
        [subtensorWS]
    );

    const getDelegateTake = useCallback(
        async (hotkey: string): Promise<number | null> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getDelegateTake(hotkey);
        },
        [subtensorWS]
    );

    const getMyValidators = useCallback(
        async (coldkey: string): Promise<MyValidatorsSnapshot> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getMyValidatorsSnapshot(coldkey);
        },
        [subtensorWS]
    );

    const getHalvings = useCallback(async (): Promise<HalvingSnapshot> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getHalvingSnapshot();
    }, [subtensorWS]);

    const getStakeLockSnapshot = useCallback(
        async (
            coldkey: string,
            stakedPairs: { netuid: number; hotkey: string }[]
        ): Promise<StakeLockSnapshot> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getStakeLockSnapshot(coldkey, stakedPairs);
        },
        [subtensorWS]
    );

    const getRootClaim = useCallback(
        async (
            coldkey: string,
            profile?: TransactionSigningProfile
        ): Promise<RootClaimSnapshot> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getRootClaimSnapshot(coldkey, profile);
        },
        [subtensorWS]
    );

    const getRootClaimCheck = useCallback(
        async (
            coldkey: string,
            hotkey: string,
            profile?: TransactionSigningProfile
        ): Promise<ClaimCheck> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getRootClaimCheck(coldkey, hotkey, profile);
        },
        [subtensorWS]
    );

    const getBasketValueStrict = useCallback(
        async (coldkey: string): Promise<BasketValue> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getBasketValue(coldkey);
        },
        [subtensorWS]
    );

    const getBasketCard = useCallback(
        async (hotkey: string, coldkey: string | null): Promise<BasketCard> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getBasketCard(hotkey, coldkey);
        },
        [subtensorWS]
    );

    const getBasketList = useCallback(
        async (coldkey: string | null): Promise<BasketList> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getBasketList(coldkey);
        },
        [subtensorWS]
    );

    const getBasketBuyCheck = useCallback(
        async (coldkey: string, hotkey: string): Promise<BasketBuyCheck> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getBasketBuyCheck(coldkey, hotkey);
        },
        [subtensorWS]
    );

    const getExtrinsicEvents = useCallback(
        (receipt: InclusionReceipt): Promise<ExtrinsicEvent[]> =>
            subtensorWS.getExtrinsicEvents(receipt),
        [subtensorWS]
    );

    const getHotkeyAlphaByNetuid = useCallback(
        async (hotkey: string): Promise<HotkeyAlphaRow[]> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getHotkeyAlphaByNetuid(hotkey);
        },
        [subtensorWS]
    );

    const getRootMetagraphFromChain = useCallback(async (): Promise<MetagraphItem[]> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getRootMetagraphFromChain();
    }, [subtensorWS]);

    const getValidatorIdentitiesFromChain = useCallback(
        async (hotkeys: readonly string[]): Promise<ValidatorIdentity[]> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getValidatorIdentitiesFromChain(hotkeys);
        },
        [subtensorWS]
    );

    const getSubnetValidatorsFromChain = useCallback(
        async (netuid: number): Promise<SubnetValidator[]> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getSubnetValidatorsFromChain(netuid);
        },
        [subtensorWS]
    );

    const getOwnedSubnets = useCallback(
        async (coldkey: string): Promise<number[]> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getOwnedSubnetNetuids(coldkey);
        },
        [subtensorWS]
    );

    const getSubnetIdentity = useCallback(
        async (netuid: number): Promise<DecodedSubnetIdentity | null> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getSubnetIdentityV3(netuid);
        },
        [subtensorWS]
    );

    const canSetColdkeyIdentity = useCallback(
        async (coldkey: string): Promise<boolean> => {
            await subtensorWS.ensureConnected();
            const eligible = await subtensorWS.canSetColdkeyIdentity(coldkey);
            if (
                !isActiveSubtensorClientGeneration(subtensorWS, generation) ||
                !subtensorWS.getVerifiedGenesisHash()
            ) {
                throw new Error('Network changed. Check identity eligibility again.');
            }
            return eligible;
        },
        [subtensorWS, generation]
    );

    const getColdkeyIdentity = useCallback(
        async (coldkey: string): Promise<DecodedColdkeyIdentity | null> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getColdkeyIdentityV2(coldkey);
        },
        [subtensorWS]
    );

    const getStakeInfoStrict = useCallback(
        async (coldkey: string): Promise<StakeInfo[]> => {
            await subtensorWS.ensureConnected();
            return await subtensorWS.getStakeInfoForColdkeyStrict(coldkey);
        },
        [subtensorWS]
    );

    const getBalanceRaoStrict = useCallback(
        async (address: string): Promise<bigint> => {
            await subtensorWS.ensureConnected();
            return await subtensorWS.getBalanceRaoForColdkeyStrict(address);
        },
        [subtensorWS]
    );

    const getAccountBalancesRaoStrict = useCallback(
        async (address: string): Promise<AccountBalancesRao> => {
            await subtensorWS.ensureConnected();
            return await subtensorWS.getAccountBalancesRaoStrict(address);
        },
        [subtensorWS]
    );

    const getExistentialDepositRao = useCallback(async (): Promise<bigint | null> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getExistentialDepositRao();
    }, [subtensorWS]);

    const getBalanceStrict = useCallback(
        async (address: string): Promise<number> => {
            await subtensorWS.ensureConnected();
            return await subtensorWS.getBalanceForColdkeyStrict(address);
        },
        [subtensorWS]
    );

    const simSwapAlphaForTao = useCallback(
        async (netuid: number, alphaRao: bigint): Promise<bigint> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.simSwapAlphaForTao(netuid, alphaRao);
        },
        [subtensorWS]
    );

    const simSwapTaoForAlpha = useCallback(
        async (netuid: number, taoRao: bigint): Promise<bigint> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.simSwapTaoForAlpha(netuid, taoRao);
        },
        [subtensorWS]
    );
    const simSwapTaoFeeRao = useCallback(
        async (netuid: number, taoRao: bigint): Promise<bigint> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.simSwapTaoFeeRao(netuid, taoRao);
        },
        [subtensorWS]
    );

    // Synchronous methods (no connection needed)
    const buildStakeMethod = useCallback(
        (params: StakeParams): TransactionMethod => {
            return subtensorWS.buildStakeMethod(params);
        },
        [subtensorWS]
    );

    const buildUnstakeMethod = useCallback(
        (params: StakeParams): TransactionMethod => {
            return subtensorWS.buildUnstakeMethod(params);
        },
        [subtensorWS]
    );

    const buildSwapStakeLimitMethod = useCallback(
        (params: Parameters<SubtensorContextValue['buildSwapStakeLimitMethod']>[0]) =>
            subtensorWS.buildSwapStakeLimitMethod(params),
        [subtensorWS]
    );

    const buildMoveStakeMethod = useCallback(
        (params: Parameters<SubtensorContextValue['buildMoveStakeMethod']>[0]) =>
            subtensorWS.buildMoveStakeMethod(params),
        [subtensorWS]
    );

    const buildMoveStakeLimitMethod = useCallback(
        (params: Parameters<SubtensorContextValue['buildMoveStakeLimitMethod']>[0]) =>
            subtensorWS.buildMoveStakeLimitMethod(params),
        [subtensorWS]
    );

    const buildRemoveStakeFullLimitMethod = useCallback(
        (params: Parameters<SubtensorContextValue['buildRemoveStakeFullLimitMethod']>[0]) =>
            subtensorWS.buildRemoveStakeFullLimitMethod(params),
        [subtensorWS]
    );

    const estimateShieldWrapperFeeRao = useCallback(
        (
            address: string,
            innerMethod: TransactionMethod,
            profile?: TransactionSigningProfile,
            innerSigner?: { address: string; profile?: TransactionSigningProfile }
        ) => subtensorWS.estimateShieldWrapperFeeRao(address, innerMethod, profile, innerSigner),
        [subtensorWS]
    );

    const estimateFeeRao = useCallback(
        (address: string, method: TransactionMethod, profile?: TransactionSigningProfile) =>
            subtensorWS.estimateFeeRao(address, method, profile),
        [subtensorWS]
    );

    const getMinStakeRao = useCallback(() => subtensorWS.getMinStakeRao(), [subtensorWS]);
    const getSubtokenEnabled = useCallback(
        (netuid: number) => subtensorWS.getSubtokenEnabled(netuid),
        [subtensorWS]
    );

    const getAlphaPrices = useCallback(async (): Promise<Record<string, bigint>> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getAlphaPrices();
    }, [subtensorWS]);

    const getBlockInfo = useCallback(() => subtensorWS.getBlockInfo(), [subtensorWS]);

    const buildBatchAllMethod = useCallback(
        (calls: TransactionMethod[]): TransactionMethod => {
            return subtensorWS.buildBatchAllMethod(calls);
        },
        [subtensorWS]
    );

    const buildTransferMethod = useCallback(
        (params: { dest: string; amount: bigint }): TransactionMethod => {
            return subtensorWS.buildTransferMethod(params);
        },
        [subtensorWS]
    );

    const buildTransactionPayload = useCallback(
        async (
            address: string,
            method: TransactionMethod,
            profile?: TransactionSigningProfile,
            eraPeriod?: number
        ): Promise<TransactionPayload> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.buildTransactionPayload(address, method, profile, eraPeriod);
        },
        [subtensorWS]
    );

    const assertLedgerPayloadCurrent = useCallback(
        (payload: TransactionPayload, options?: LedgerOperationOptions) =>
            subtensorWS.assertLedgerPayloadCurrent(payload, options),
        [subtensorWS]
    );

    const prepareLedgerTransaction = useCallback(
        (payload: TransactionPayload, options?: LedgerOperationOptions) =>
            subtensorWS.prepareLedgerTransaction(payload, options),
        [subtensorWS]
    );

    const submitSignedExtrinsic = useCallback(
        async (
            signedExtrinsicHex: string,
            guard?: TransactionPublicationGuard
        ): Promise<string> => {
            await subtensorWS.ensureConnected();
            guard?.assertCurrent();
            return subtensorWS.submitSignedExtrinsic(signedExtrinsicHex, guard);
        },
        [subtensorWS]
    );

    const buildShieldInnerPayload = useCallback(
        (
            address: string,
            method: TransactionMethod,
            nonce: number,
            profile?: TransactionSigningProfile
        ) => subtensorWS.buildShieldInnerPayload(address, method, nonce, profile),
        [subtensorWS]
    );

    const buildShieldWrapperPayload = useCallback(
        (
            address: string,
            method: TransactionMethod,
            nonce?: number,
            profile?: TransactionSigningProfile
        ) => subtensorWS.buildShieldWrapperPayload(address, method, nonce, profile),
        [subtensorWS]
    );

    const buildShieldWrapperMethod = useCallback(
        (ciphertextHex: string) => subtensorWS.buildShieldWrapperMethod(ciphertextHex),
        [subtensorWS]
    );

    const hashExtrinsic = useCallback(
        (signedExtrinsic: string) => subtensorWS.hashExtrinsic(signedExtrinsic),
        [subtensorWS]
    );

    const getAccountNonce = useCallback(
        async (address: string): Promise<number> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getAccountNonce(address);
        },
        [subtensorWS]
    );

    const getBlockNumber = useCallback(async (): Promise<number> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getBlockNumber();
    }, [subtensorWS]);

    const getBlockNumberForHash = useCallback(
        async (blockHash: string): Promise<number | null> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.getBlockNumberForHash(blockHash);
        },
        [subtensorWS]
    );

    const getMevShieldNextKey = useCallback(async (): Promise<Uint8Array> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getMevShieldNextKey();
    }, [subtensorWS]);

    const getMevShieldPendingKey = useCallback(async (): Promise<Uint8Array> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getMevShieldPendingKey();
    }, [subtensorWS]);

    const getMevShieldPendingKeyExpiry = useCallback(async (): Promise<number | null> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getMevShieldPendingKeyExpiry();
    }, [subtensorWS]);

    const getMevShieldNextKeyExpiry = useCallback(async (): Promise<number | null> => {
        await subtensorWS.ensureConnected();
        return subtensorWS.getMevShieldNextKeyExpiry();
    }, [subtensorWS]);

    const buildMevRelayTransactionPayload = useCallback(
        async (
            address: string,
            method: TransactionMethod,
            profile?: TransactionSigningProfile
        ): Promise<TransactionPayload> => {
            await subtensorWS.ensureConnected();
            return subtensorWS.buildMevRelayTransactionPayload(address, method, profile);
        },
        [subtensorWS]
    );

    const currentTradeOwnerKey = subtensorTradeOwnerKey(captureNetworkCacheScope());

    // Memoised because the resolver returns a fresh [] per call on backend-served
    // networks, and this array is a dependency of PortfolioContext's value memo: an
    // unstable identity here re-rendered every portfolio consumer per provider render.
    const liveTradeRecordForGeneration = tradeGeneration === generation ? liveTradeRecord : null;
    const subnetTradeItems = useMemo(
        () =>
            resolveOwnedSourceList({
                liveRecord: liveTradeRecordForGeneration,
                restoredRecord: restoredTradeRecord,
                currentOwnerKey: currentTradeOwnerKey,
            }),
        [liveTradeRecordForGeneration, restoredTradeRecord, currentTradeOwnerKey]
    );

    const value: SubtensorContextValue = {
        isConnected,
        chainSetupPhase,
        subnetMetadata,
        isSubnetMetadataLoading,
        subnetMetadataError,
        subnetMetadataErrorGeneration: metadataErrorGeneration,
        subnetMetadataStatus,
        subnetMetadataUpdatedAt,
        subnetTradeItems,
        hasVisibleSubnetTradeData: hasOwnedSourceValue({
            liveRecord: tradeGeneration === generation ? liveTradeRecord : null,
            restoredRecord: restoredTradeRecord,
            currentOwnerKey: currentTradeOwnerKey,
        }),
        isSubnetTradeLoading,
        subnetTradeError,
        subnetTradeErrorGeneration: tradeErrorGeneration,
        retrySubnetTradeItems,
        readyGeneration:
            metadataGeneration === generation && tradeGeneration === generation ? generation : null,
        markWalletReadSettled,
        getStakeInfo,
        getBalance,
        getStakeInfoStrict,
        getBalanceStrict,
        getBalanceRaoStrict,
        getAccountBalancesRaoStrict,
        getExistentialDepositRao,
        getDelegateTake,
        getMyValidators,
        getHotkeyAlphaByNetuid,
        getOwnedSubnets,
        getRootMetagraphFromChain,
        getValidatorIdentitiesFromChain,
        getSubnetValidatorsFromChain,
        getHalvings,
        getStakeLockSnapshot,
        getRootClaim,
        getRootClaimCheck,
        getBasketValueStrict,
        getBasketCard,
        getBasketList,
        getBasketBuyCheck,
        getExtrinsicEvents,
        getSubnetIdentity,
        getColdkeyIdentity,
        canSetColdkeyIdentity,
        simSwapAlphaForTao,
        simSwapTaoForAlpha,
        simSwapTaoFeeRao,
        buildStakeMethod,
        buildUnstakeMethod,
        buildSwapStakeLimitMethod,
        buildMoveStakeMethod,
        buildMoveStakeLimitMethod,
        moveStakeLimitAvailable,
        buildRemoveStakeFullLimitMethod,
        estimateFeeRao,
        estimateShieldWrapperFeeRao,
        getMinStakeRao,
        getSubtokenEnabled,
        getAlphaPrices,
        getBlockInfo,
        buildBatchAllMethod,
        buildTransferMethod,
        buildTransactionPayload,
        prepareLedgerTransaction,
        assertLedgerPayloadCurrent,
        submitSignedExtrinsic,
        getMevShieldNextKey,
        getMevShieldPendingKey,
        getMevShieldPendingKeyExpiry,
        getMevShieldNextKeyExpiry,
        buildShieldInnerPayload,
        buildShieldWrapperPayload,
        buildShieldWrapperMethod,
        hashExtrinsic,
        getAccountNonce,
        getBlockNumber,
        getBlockNumberForHash,
        buildMevRelayTransactionPayload,
    };

    return <SubtensorContext.Provider value={value}>{children}</SubtensorContext.Provider>;
}
