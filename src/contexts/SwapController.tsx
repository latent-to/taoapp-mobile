import { useSourceLockAvailability } from '@/src/hooks/useSourceLockAvailability';
import {
    sourceLockCaps,
    effectiveSourceAvailableRao,
    type LockAvailabilityStatus,
    type SourceLockData,
} from '@/src/lib/swap/source-locks';
/**
 * The swap form's state, wired to the app.
 *
 * Deliberately thin: every decision lives in `src/lib/swap/`, because there is no React
 * renderer in the test setup and anything decided inside a component would be untestable.
 * This file resolves data sources, keeps the reducer, and exposes derived values.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useReducer,
    useRef,
    useState,
} from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { recommendedValidatorFor } from '@/src/backendless/availability';
import { useAlphaPrices } from '@/src/contexts/AlphaPricesContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { getData, storeData } from '@/src/lib/storage';
import { resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import { useSigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { taoStringToRao } from '@/src/lib/swap/amount';
import { valueHoldingPositions, visibleSubnetPositions } from '@/src/lib/holdings-valuation';
import { getSwapRouteCapabilities, buildSwapRoute, type SwapRoute } from '@/src/lib/swap/route';
import { destinationValidatorRequired, resolveSwapHotkeys } from '@/src/lib/swap/hotkeys';
import { useMevPreference } from '@/src/contexts/MevPreferenceContext';
import { useMevSetup } from '@/src/hooks/useMevSetup';
import { type RecommendedValidator } from '@/src/lib/swap/validators';
import {
    getEligiblePositions,
    totalEligibleAlphaRao,
    type SwapPositionEntry,
} from '@/src/lib/swap/positions';
import { SWAP_SLIPPAGE_KEY, resolveStoredSlippage } from '@/src/lib/swap/preferences';
import {
    resolveSwapChoices,
    destinationValidatorOffered,
    sameSubnetSourceExclusion,
    simpleLeavesDestinationUnnamed,
    swapGearControls,
    swapPairOffered,
    type SwapChoices,
    type SwapGearControls,
} from '@/src/lib/swap/level-policy';
import { resolvePositionsStatus, type SwapPositionsStatus } from '@/src/lib/swap/cta';
import { resolvePreferredMevMode, type MevModeSupport } from '@/src/lib/swap/mev-mode';
import {
    resolveRelaySelection,
    withRelayEnabled,
    type RelaySelection,
} from '@/src/lib/swap/mev-selection';
import {
    DEFAULT_SLIPPAGE_PERCENT,
    getLimitPriceDescriptor,
    SLIPPAGE_DECIMALS,
    type LimitPriceDescriptor,
} from '@/src/lib/swap/slippage';
import { reconcileSidesAfterPositions } from '@/src/lib/swap/sides';
import { stepAccountDraft } from '@/src/lib/swap/draft';
import { spotPriceNumbers, type SpotPriceSource } from '@/src/lib/swap/spot-prices';
import {
    createInitialSwapState,
    prefillAfterAccountSwitch,
    swapReducer,
    type SwapAction,
    type SwapPrefill,
    type SwapState,
} from '@/src/lib/swap/reducer';
import { ROOT_NETUID, type SwapPositionLike } from '@/src/lib/swap/types';
import { type SubnetTradeItem } from '@/src/lib/subnet-trade';
import { isInAppSource } from '@/src/types/wallet';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import { noAccessLabelOf, offers, swapOperationOffered } from '@/src/backendless/features';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { runWhenIdle } from '@/src/lib/when-idle';

export interface SwapControllerValue {
    state: SwapState;
    dispatch: React.Dispatch<SwapAction>;
    /** False while the host is off screen: the quote must not run in the background. */
    active: boolean;
    /** Bumped each time an account switch starts the trade over. */
    draftEpoch: number;

    /**
     * The choices this trade runs on — the user's in Advanced, the policy's in Simple.
     * Everything that shapes the trade reads these, never the raw form state.
     */
    choices: SwapChoices;

    route: SwapRoute | null;
    capabilities: ReturnType<typeof getSwapRouteCapabilities> | null;
    /**
     * The validators the trade really leaves and lands on, gaps filled: a lone position
     * needs no tap, and the recommendation names the destination. The route above is
     * built from these, so what the review states is what gets signed.
     */
    sourceHotkey: string;
    destHotkey: string;
    recommendedValidator: RecommendedValidator;
    /** No validator to land on yet — see `destinationValidatorRequired` in swap/hotkeys. */
    destinationValidatorRequired: boolean;
    /** The form asks for the destination validator (`destinationValidatorOffered`). */
    destinationValidatorOffered: boolean;
    limitPriceDescriptor: LimitPriceDescriptor;
    slippagePercent: number;

    /** Route-specific execution controls inside the gear; currency is always present. */
    gear: SwapGearControls;
    /** Whether the trading account's holdings have landed; nothing is judged before. */
    positionsStatus: SwapPositionsStatus;
    /**
     * Whether this level offers the pair on the form. Simple does not offer moving a
     * subnet's stake to where it already all is; such a pair cannot be signed.
     */
    pairOffered: boolean;

    /** Every subnet the pickers can offer, Root first. */
    subnets: SubnetTradeItem[];
    /**
     * netuid → TAO rao per whole alpha: the spot every amount, guard and estimate is
     * computed from — the chain's where it has one, the backend's (turned into rao) else.
     */
    alphaPricesRao: Readonly<Record<string, bigint>>;
    /** Where each of those prices came from; only `live` is the pool's price now. */
    priceSources: Readonly<Record<string, SpotPriceSource>>;
    /** The same prices as TAO-per-alpha numbers, for what is only shown. */
    alphaPrices: Record<string, number>;
    /**
     * The chain spot while it is live (read within `CHAIN_PRICE_FRESH_MS`), in rao, or null.
     * The quote may price on an older chain spot; only this one sizes a USD entry.
     */
    chainAlphaPrices: Readonly<Record<string, bigint>> | null;
    /** Exact holdings, keyed for the batch planner — dust included. */
    positions: SwapPositionEntry[];
    /** The holdings a surface may draw or stand a side on: dust filtered out. */
    visiblePositions: SwapPositionEntry[];
    eligibleSourcePositions: SwapPositionEntry[];
    eligibleSourceTotalRao: bigint;
    minStakeRao: bigint | null;

    freeTaoRao: bigint;
    /** What the source side can fund, in its own unit. */
    availableRao: bigint | null;
    effectiveAvailableRao: bigint | null;
    grossSelectedTotalRao: bigint;
    lockAvailabilityStatus: LockAvailabilityStatus;
    sourceLockData: SourceLockData | null;
    retrySourceLocks: () => void;
    bumpSourceLocks: () => void;
    amountRao: bigint;
    outputRao: bigint;

    canSign: boolean;
    /** The raw capability, for hosts that route around a gap instead of stating it. */
    tradeCapability: ReturnType<typeof resolveWalletTradeCapability>;
    /** Why signing is blocked, so the button can say something actionable. */
    signBlockedBy?: 'view_only' | 'connect' | 'checking' | 'route_unread';
    /** What a `view_only` account that acts through others says instead (§7.8). */
    noAccessLabel: string | null;
    /**
     * The trade may go through a route: the account is routed, or it holds its own key
     * and a route reaches it too — its own key then stays the default.
     */
    signingRouteOffered: boolean;
    needsWalletConnection: boolean;
    operationAvailable: boolean;

    setSlippage: (percent: number) => void;
    /**
     * Holds the price refresh while the trade is being confirmed: what the slider signs
     * must not be redone under the finger on it. A refresh that came due while held runs
     * the moment it is let go, so the page is never left with a figure it chose to skip.
     */
    holdPriceUpdates: (holding: boolean) => void;
    /** Starts a new trade in this form, on the stored preferences. */
    startOver: (prefill?: SwapPrefill) => void;
    /**
     * Drops the frozen review, keeping the form: what it stood on moved on chain (the fee, the
     * relay), and the trade is read and frozen again before anything is signed.
     */
    dropReview: () => void;

    /** Validator choice, for this trade only: a hand-picked validator is never remembered. */
    setUseRecommendedValidator: (enabled: boolean) => void;
    selectValidator: (hotkey: string) => void;

    /**
     * The MEV Shield switch. The panel and the Settings section read one value held above
     * them both, so there is nothing for them to disagree about.
     */
    mevShieldEnabled: boolean;
    /** Whether this network carries the shield pallet at all. */
    mevShieldAvailable: boolean;
    setMevShieldEnabled: (enabled: boolean) => void;
    /** Whether an encrypted swap is sent through a relay rather than directly. */
    relayEnabled: boolean;
    setRelayEnabled: (enabled: boolean) => void;

    /** The relay as chosen, for the gear's row — the same reading the Settings door gives. */
    relaySelection: RelaySelection;
    /** The account that signs wrappers in personal mode, once it is set and usable. */
    personalRelay: { walletId: string; address: string; label: string } | null;
    /** Which ways of sending an encrypted swap this network and account allow. */
    mevSupport: MevModeSupport;
}

const SwapControllerContext = createContext<SwapControllerValue | undefined>(undefined);

export function SwapControllerProvider({
    children,
    prefill,
    active = true,
    visitEpoch,
}: {
    children: React.ReactNode;
    prefill?: SwapPrefill;
    active?: boolean;
    /**
     * The host's visit counter. A change means a new visit (the tab was left, or a
     * Buy/Sell request arrived): the trade is started over IN PLACE — the same reset
     * an account switch performs — instead of the tree being torn down and remounted,
     * which used to freeze the arrival for one to two and a half seconds. Chain
     * readings that are not the trade's (min stake, alpha prices, validator names)
     * deliberately survive the visit: they belong to the network, not to the draft.
     */
    visitEpoch?: string;
}) {
    const subtensor = useContext(SubtensorContext);
    const {
        profile,
        capabilities: networkCapabilities,
        generation: networkGeneration,
    } = useNetwork();
    // TAO.app wherever the chain is Finney's; none on any other chain (`src/backendless`).
    const recommendedHotkey = recommendedValidatorFor(profile);
    const shieldOffered = offers(networkCapabilities, 'mevShield');
    const { activeWallet, address, isConnected, wallets, isHydrated } = useWallet();
    const { stakeInfo, unstakedRao, isLoading, isWalletSnapshotReady, chainError } = usePortfolio();

    const [state, dispatch] = useReducer(swapReducer, prefill, initial =>
        createInitialSwapState(initial)
    );
    const [minStakeRao, setMinStakeRao] = useState<bigint | null>(null);
    // The pools' marginal prices, read by the app-wide feed; this form only asks for its fast
    // cadence (SwapScreen) and holds it still while a trade is being confirmed.
    const { chainAlphaPrices, chainPricesLive, holdPriceUpdates } = useAlphaPrices();

    // The control level decides who makes the trade's choices: the user in Advanced, the
    // policy in Simple. Stored preferences are general and read the same at both levels.
    const { mode } = useAppMode();
    const choices = useMemo(
        () =>
            resolveSwapChoices(mode, {
                useAllPositions: state.useAllPositions,
                useRecommendedValidator: state.useRecommendedValidator,
                allowPartial: state.allowPartial,
            }),
        [mode, state.useAllPositions, state.useRecommendedValidator, state.allowPartial]
    );

    // --- MEV preference -----------------------------------------------------
    // The app's one copy, held above both this form and Settings, so a relay account
    // chosen there is here immediately and a switch flipped here is there.
    const { preference: mevPreference, setPreference: setStoredMevPreference } = useMevPreference();

    // --- persisted slippage -------------------------------------------------
    // The stored percentage, kept at hand: a trade that starts over inside this form
    // starts on it, exactly as a freshly mounted form would — not on the default when
    // the user chose otherwise.
    const storedSlippageRef = useRef<number>(DEFAULT_SLIPPAGE_PERCENT);
    useEffect(() => {
        let cancelled = false;
        // After the arrival transition: the form opens on the default and adopts the
        // stored setting a beat later — nothing prices against slippage that early,
        // and the read's re-render must not land in the transition's frames.
        const task = runWhenIdle(() => {
            void (async () => {
                const stored = await getData<unknown>(SWAP_SLIPPAGE_KEY);
                if (cancelled) return;
                const percent = resolveStoredSlippage(stored);
                storedSlippageRef.current = percent;
                dispatch({ type: 'setSlippage', percent });
            })();
        });
        return () => {
            cancelled = true;
            task.cancel();
        };
    }, []);

    const setSlippage = useCallback((percent: number) => {
        dispatch({ type: 'setSlippage', percent });
        storedSlippageRef.current = percent;
        void storeData(SWAP_SLIPPAGE_KEY, percent);
    }, []);

    /** A new trade in the same form: the sides it is given, the stored preferences. */
    const dropReview = useCallback(() => dispatch({ type: 'invalidateSnapshot' }), []);
    const startOver = useCallback((prefill?: SwapPrefill) => {
        dispatch({ type: 'reset', prefill, slippage: storedSlippageRef.current });
    }, []);

    // Same key and shape SettingsMevRelaySection writes: the switch here and the one in
    // Settings are one preference, and so is the relay chosen in either place.
    const setMevShieldEnabled = useCallback(
        (enabled: boolean) => {
            setStoredMevPreference(current => ({ ...current, enabled }));
        },
        [setStoredMevPreference]
    );

    // The relay switch, written the same way Settings writes it.
    const setRelayEnabled = useCallback(
        (enabled: boolean) => {
            setStoredMevPreference(current => withRelayEnabled(current, enabled));
        },
        [setStoredMevPreference]
    );

    const relaySelection = useMemo(
        () =>
            resolveRelaySelection(
                mevPreference,
                isHydrated
                    ? wallets.map(wallet => ({
                          id: wallet.id,
                          label: wallet.label,
                          canSign: isInAppSource(wallet.source),
                      }))
                    : null
            ),
        [mevPreference, isHydrated, wallets]
    );

    // The relay account and what this network supports: read the same by every form.
    const {
        personalRelay,
        support: mevSupport,
        relayAccount: mevRelayAccount,
    } = useMevSetup(address ?? null);

    /**
     * The mode the form should be on: the stored taste, narrowed to what this network, this
     * account and this control level make of it. Whether a personal relay can also pay for
     * this trade is the form's to add (`applyRelayFunding`): it depends on the trade.
     */
    const resolvedMevMode = useMemo(
        () =>
            resolvePreferredMevMode({
                level: mode,
                enabled: mevPreference.enabled,
                preferred: mevPreference.mode,
                support: mevSupport,
                relayAccount: mevRelayAccount,
            }),
        [mode, mevPreference.enabled, mevPreference.mode, mevSupport, mevRelayAccount]
    );
    /**
     * Adopt it whenever it changes — the preference arriving from storage, a network switch,
     * a relay account appearing or going away. Without this a mode chosen on Finney would
     * still read "TAO.app relay" on a chain that has none.
     *
     * The form does not override it, so this is a plain follow rather than a negotiation:
     * the arrangement is made once in Settings and every trade inherits it.
     */
    useEffect(() => {
        if (state.mevMode === resolvedMevMode) return;
        dispatch({ type: 'setMevMode', mode: resolvedMevMode });
    }, [state.mevMode, resolvedMevMode]);

    /**
     * A frozen review belongs to the account it was frozen for.
     *
     * The reducer drops the review on every deliberate change to the form, but switching
     * accounts is not one of those — it happens outside the form, and on a purchase every
     * figure stays identical: same amount, same pool, same quote. The review would sit
     * there looking valid while the money comes from somewhere else.
     */
    useEffect(() => {
        if (state.snapshot !== null && state.snapshot.address !== (address ?? '')) {
            dispatch({ type: 'invalidateSnapshot' });
        }
    }, [address, state.snapshot]);

    /**
     * A trade belongs to the account it was started on.
     *
     * Switching to another account starts a new one — pair, amounts, validators and review
     * all go, back to what this entry opened with — because every figure on the form was
     * that account's. Connecting the first account keeps the form as it was opened, and a
     * switch that is cancelled or fails changes no address, so it changes nothing here.
     * The epoch tells the hosts to put their inner views back as well.
     */
    const lastKnownAddressRef = useRef<string | null>(address ?? null);
    const [draftEpoch, setDraftEpoch] = useState(0);
    // One trade per visit, kept by reset rather than by remount (see the prop's doc).
    const seenVisitEpochRef = useRef(visitEpoch);
    const fillMaxAskerLeftRef = useRef(false);
    useEffect(() => {
        if (seenVisitEpochRef.current === visitEpoch) return;
        seenVisitEpochRef.current = visitEpoch;
        fillMaxAskerLeftRef.current = false;
        startOver(prefill);
        setDraftEpoch(epoch => epoch + 1);
    }, [visitEpoch, prefill, startOver]);
    useEffect(() => {
        const leftAddress = lastKnownAddressRef.current;
        const step = stepAccountDraft(leftAddress, address ?? null);
        lastKnownAddressRef.current = step.lastKnownAddress;
        if (!step.reset) return;
        const next = prefillAfterAccountSwitch(prefill, leftAddress, fillMaxAskerLeftRef.current);
        fillMaxAskerLeftRef.current = next.askerLeft;
        startOver(next.prefill);
        setDraftEpoch(epoch => epoch + 1);
    }, [address, prefill, startOver]);

    // --- chain constants ----------------------------------------------------
    // Keyed on the network generation like every other chain reading here: a switch drops
    // the old chain's minimum rather than gating this chain's trades on it.
    useEffect(() => {
        let cancelled = false;
        setMinStakeRao(null);
        // The fetch (and the re-render its answer causes) waits out the arrival
        // transition; the quote is gated on an amount, which cannot exist yet.
        const task = runWhenIdle(() => {
            void subtensor?.getMinStakeRao().then(value => {
                if (!cancelled) setMinStakeRao(value);
            });
        });
        return () => {
            cancelled = true;
            task.cancel();
        };
    }, [subtensor, networkGeneration]);

    // --- data sources -------------------------------------------------------
    // The quote prices impact and the limit price against the pool's own marginal price
    // (chain), falling back to the display price per netuid until the chain fetch lands.
    // The subnet list still drives names, symbols and liquidity — only the number the math
    // reads changes. Built exactly as the wallet and the watch build theirs.
    const { presentationSubnets: subnets, spot } = useValuationInputs();
    const alphaPricesRao = spot.rao;
    const priceSources = spot.source;
    const alphaPrices = useMemo(() => spotPriceNumbers(alphaPricesRao), [alphaPricesRao]);
    const liveChainAlphaPrices = chainPricesLive ? chainAlphaPrices : null;

    // The very spot the quote uses, in rao: the chain values a position at its pool's price
    // when it checks the minimum, and so does the dust rule here. The worth decides dust and
    // whether a sale rounds up to the whole position — it sizes what is signed — and it is
    // the same worth the wallet shows (see holdings-valuation).
    const sourceLocks = useSourceLockAvailability({
        owner: address,
        netuid: state.source.kind === 'netuid' ? state.source.netuid : null,
        networkGeneration,
        active,
    });
    const positions = useMemo<SwapPositionEntry[]>(() => {
        const sourceNetuid = state.source.kind === 'netuid' ? state.source.netuid : null;
        const stakes =
            sourceLocks.stakes && sourceNetuid !== null
                ? [
                      ...stakeInfo.filter(p => p.netuid !== sourceNetuid),
                      ...sourceLocks.stakes.filter(p => p.netuid === sourceNetuid),
                  ]
                : stakeInfo;
        return valueHoldingPositions(stakes, alphaPricesRao);
    }, [stakeInfo, alphaPricesRao, sourceLocks.stakes, state.source]);

    // What the pickers and the sides may stand on: dust stays out of sight and out of
    // side eligibility, judged on the subnet's whole holding — the very rule the wallet
    // rows use, so "held" reads the same on every surface. The full list above keeps
    // feeding batches, pair policy and the dust CTA — a dust-only source must still be
    // explained, never silently hidden.
    const visiblePositions = useMemo<SwapPositionEntry[]>(
        () => visibleSubnetPositions(positions, minStakeRao),
        [positions, minStakeRao]
    );

    const positionsForSides = useMemo<SwapPositionLike[]>(
        // Presence only (`stake > 0`): the float stands in for the alpha count safely here.
        () => visiblePositions.map(item => ({ netuid: item.netuid, stake: Number(item.alphaRao) })),
        [visiblePositions]
    );

    // --- reconciliation -----------------------------------------------------
    // Positions arrive after the form mounts; a From the account cannot fund is dropped
    // once, and never against a prefill that named the subnet on purpose.
    const positionsLoaded = !isLoading;
    const reconciledRef = useRef(false);
    useEffect(() => {
        if (reconciledRef.current) return;
        const next = reconcileSidesAfterPositions({
            source: state.source,
            dest: state.dest,
            positions: positionsForSides,
            positionsLoaded,
            hadPrefill: state.hadPrefill,
        });
        if (!positionsLoaded) return;
        reconciledRef.current = true;
        if (next) dispatch({ type: 'setSides', sides: next });
    }, [positionsLoaded, positionsForSides, state.source, state.dest, state.hadPrefill]);

    // --- derived ------------------------------------------------------------
    // The route is built twice on purpose. Which operation the sides make, and on which
    // subnets, does not depend on any validator; which *call* it makes does — a different
    // destination validator turns a swap into `moveStake`. So the sides settle the shape
    // first, the hotkeys are resolved against that shape, and only then is the route the
    // form, the review and the signed call all read built from those same hotkeys.
    const moveStakeLimitAvailable = subtensor?.moveStakeLimitAvailable ?? false;
    const baseRoute = useMemo(
        () =>
            buildSwapRoute({
                source: state.source,
                dest: state.dest,
                allPositions: choices.useAllPositions,
                moveStakeLimitAvailable,
            }),
        [state.source, state.dest, choices.useAllPositions, moveStakeLimitAvailable]
    );

    // A move within one subnet: the same pool on both sides, so only the validator changes.
    const sameSubnetMove =
        baseRoute?.operation === 'swap' &&
        baseRoute.selectedNetuid !== null &&
        baseRoute.selectedNetuid === baseRoute.destinationNetuid;

    // Every position that could fund the sale, before the destination is known. Used to
    // resolve the source validator, which the destination is then chosen against. Simple
    // moves a subnet's stake onto TAOApp, so a TAOApp position is never one of its sources.
    const candidateSourcePositions = useMemo(
        () =>
            getEligiblePositions(
                positions,
                baseRoute?.operation === 'stake' ? null : (baseRoute?.selectedNetuid ?? null),
                minStakeRao,
                sameSubnetSourceExclusion(mode, sameSubnetMove, recommendedHotkey)
            ),
        [positions, baseRoute, minStakeRao, mode, sameSubnetMove, recommendedHotkey]
    );

    const hotkeys = useMemo(
        () =>
            resolveSwapHotkeys({
                operation: baseRoute?.operation ?? 'stake',
                selectedNetuid: baseRoute?.selectedNetuid ?? null,
                destinationNetuid: baseRoute?.destinationNetuid ?? null,
                sourceHotkey: state.sourceHotkey,
                useAllPositions: choices.useAllPositions,
                // Simple on another chain names none across subnets; Advanced's pick waits for it.
                destHotkey: simpleLeavesDestinationUnnamed({
                    mode,
                    recommendedHotkey,
                    operation: baseRoute?.operation ?? null,
                    sameSubnetMove,
                })
                    ? ''
                    : state.destHotkey,
                useRecommendedValidator: choices.useRecommendedValidator,
                eligibleSourceHotkeys: candidateSourcePositions.map(position => position.hotkey),
                recommendedHotkey,
            }),
        [
            baseRoute,
            mode,
            sameSubnetMove,
            choices.useAllPositions,
            state.sourceHotkey,
            state.destHotkey,
            choices.useRecommendedValidator,
            candidateSourcePositions,
            recommendedHotkey,
        ]
    );

    /**
     * What the sale actually draws from.
     *
     * A move within one subnet cannot take from the validator it is moving to: the batch
     * is atomic, and a self-move inside it makes the chain refuse the whole thing. That
     * is the ordinary case — consolidating onto a validator the account already uses —
     * and with "use all positions" on it would move nothing at all.
     */
    const eligibleSourcePositions = useMemo(
        () =>
            hotkeys.sameSubnetMove && hotkeys.destHotkey !== ''
                ? candidateSourcePositions.filter(
                      position => position.hotkey !== hotkeys.destHotkey
                  )
                : candidateSourcePositions,
        [candidateSourcePositions, hotkeys.sameSubnetMove, hotkeys.destHotkey]
    );

    const route = useMemo(
        () =>
            baseRoute === null
                ? null
                : buildSwapRoute({
                      source: state.source,
                      dest: state.dest,
                      hotkey: hotkeys.sourceHotkey,
                      destHotkey: hotkeys.destHotkey,
                      allPositions: choices.useAllPositions,
                      moveStakeLimitAvailable,
                  }),
        [
            baseRoute,
            state.source,
            state.dest,
            hotkeys.sourceHotkey,
            hotkeys.destHotkey,
            choices.useAllPositions,
            moveStakeLimitAvailable,
        ]
    );

    const setUseRecommendedValidator = useCallback((enabled: boolean) => {
        dispatch({ type: 'setUseRecommendedValidator', enabled });
    }, []);

    const selectValidator = useCallback((hotkey: string) => {
        dispatch({ type: 'setDestHotkey', hotkey });
    }, []);

    const capabilities = useMemo(
        () => (route === null ? null : getSwapRouteCapabilities(route)),
        [route]
    );

    const limitPriceDescriptor = useMemo(
        () =>
            route === null
                ? {
                      available: false,
                      currentRate: null,
                      direction: 'ceiling' as const,
                      unitLabel: TAO_SYMBOL,
                  }
                : getLimitPriceDescriptor({
                      route,
                      operation: route.operation,
                      selectedNetuid: route.selectedNetuid,
                      destNetuid: route.destinationNetuid,
                      alphaPrices,
                      selectedTokenSymbol: subnets.find(s => s.netuid === route.selectedNetuid)
                          ?.tokenSymbol,
                      destTokenSymbol: subnets.find(s => s.netuid === route.destinationNetuid)
                          ?.tokenSymbol,
                  }),
        [route, alphaPrices, subnets]
    );

    // The one lever, held to the wire's precision; the chain-side limit derives from it.
    const slippagePercent = parseFloat(state.slippage.toFixed(SLIPPAGE_DECIMALS));

    const eligibleSourceTotalRao = useMemo(
        () => totalEligibleAlphaRao(eligibleSourcePositions),
        [eligibleSourcePositions]
    );

    // Exact rao from the chain: MAX and the balance check are sized from it, never from the
    // TAO display number rebuilt into rao.
    const freeTaoRao = unstakedRao;

    /**
     * What a sale can draw from. With "use all positions" off that is the one position the
     * form names — picked, or the default the resolver starts on; the total across validators is the
     * ceiling only when every position is in play. MAX, the balance gate and the full-exit
     * flag all read this, so they cannot promise more than the batch will sign.
     */
    const chosenSourceAlphaRao = useMemo(() => {
        if (choices.useAllPositions) return eligibleSourceTotalRao;
        // The same resolved source the route and the batch use, so the ceiling shown is
        // the position that will actually be drawn from.
        const hotkey = hotkeys.sourceHotkey;
        if (hotkey === '') return eligibleSourceTotalRao;
        // A named position that is not there funds nothing. Falling back to the subnet
        // total would offer a balance the batch could not draw on.
        const chosen = eligibleSourcePositions.find(p => p.hotkey === hotkey);
        return chosen === undefined ? 0n : chosen.alphaRao;
    }, [
        choices.useAllPositions,
        hotkeys.sourceHotkey,
        eligibleSourcePositions,
        eligibleSourceTotalRao,
    ]);

    const grossSelectedTotalRao = chosenSourceAlphaRao;
    const lockAvailabilityStatus: LockAvailabilityStatus =
        sourceLocks.status === 'idle' ? 'off' : sourceLocks.status;
    const effectiveAvailableRao = useMemo(() => {
        if (state.source.kind === 'freeTao') return freeTaoRao;
        if (lockAvailabilityStatus === 'off') return grossSelectedTotalRao;
        if (sourceLocks.data === null) return null;
        const selected = eligibleSourcePositions.filter(
            p =>
                choices.useAllPositions ||
                hotkeys.sourceHotkey === '' ||
                p.hotkey === hotkeys.sourceHotkey
        );
        return effectiveSourceAvailableRao(
            selected,
            sourceLockCaps(sourceLocks.data, selected, state.source.netuid, sameSubnetMove)
        );
    }, [
        state.source,
        freeTaoRao,
        lockAvailabilityStatus,
        grossSelectedTotalRao,
        sourceLocks.data,
        eligibleSourcePositions,
        choices.useAllPositions,
        hotkeys.sourceHotkey,
        sameSubnetMove,
    ]);
    const availableRao = effectiveAvailableRao;

    const amountRao = useMemo(() => taoStringToRao(state.amountInput), [state.amountInput]);
    const outputRao = useMemo(() => taoStringToRao(state.outputInput), [state.outputInput]);

    // A watched account a key here reaches through a route trades by it; one with its
    // own key shows its other routes when one is proven.
    const reach = useSigningRouteReach(active ? activeWallet : null);
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet,
        address,
        isConnected,
        routed: reach === 'routes',
    });
    const signingRouteOffered =
        tradeCapability === 'routed' || (tradeCapability === 'ready' && reach === 'routes');

    const canMovePrice = capabilities?.canMovePrice ?? false;
    const gear = useMemo(
        () =>
            swapGearControls(mode, {
                slippage: limitPriceDescriptor.available,
                allowPartial: Boolean(capabilities?.supportsAllowPartial),
                // A preference only where there is a validator to recommend (Finney's chain).
                recommendedValidator:
                    recommendedHotkey !== null && route !== null && route.operation !== 'unstake',
                allPositions: eligibleSourcePositions.length > 1,
                // The shield only means something where a pool can be traded against; on
                // Root it would be a switch that is on and a trade that goes unshielded.
                mevShield: shieldOffered && canMovePrice,
                relay:
                    shieldOffered &&
                    canMovePrice &&
                    mevPreference.enabled &&
                    mevPreference.mode !== 'direct',
            }),
        [
            mode,
            limitPriceDescriptor.available,
            capabilities,
            route,
            recommendedHotkey,
            eligibleSourcePositions.length,
            shieldOffered,
            canMovePrice,
            mevPreference.enabled,
            mevPreference.mode,
        ]
    );

    const positionsStatus = resolvePositionsStatus({
        ready: isWalletSnapshotReady,
        failed: chainError !== null,
        // Only once the saved accounts are read: before that "none" is not yet known.
        noAddress: isHydrated && address === null,
    });

    const pairOffered = useMemo(
        () =>
            swapPairOffered(
                mode,
                { source: state.source, dest: state.dest },
                positions,
                recommendedHotkey
            ),
        [mode, state.source, state.dest, positions, recommendedHotkey]
    );

    const operationAvailable =
        route === null
            ? false
            : swapOperationOffered(networkCapabilities, {
                  onRoot: route.selectedNetuid === ROOT_NETUID,
                  operation: route.operation,
              });

    const value = useMemo<SwapControllerValue>(
        () => ({
            state,
            dispatch,
            active,
            draftEpoch,
            choices,
            route,
            capabilities,
            sourceHotkey: hotkeys.sourceHotkey,
            destHotkey: hotkeys.destHotkey,
            recommendedValidator: hotkeys.recommended,
            destinationValidatorRequired:
                route !== null &&
                destinationValidatorRequired(
                    route.operation,
                    hotkeys.sameSubnetMove,
                    hotkeys.destHotkey
                ),
            destinationValidatorOffered: destinationValidatorOffered({
                mode,
                useRecommendedValidator: choices.useRecommendedValidator,
                recommended: hotkeys.recommended,
                operation: route?.operation ?? null,
                sameSubnetMove: hotkeys.sameSubnetMove,
            }),
            limitPriceDescriptor,
            slippagePercent,
            gear,
            positionsStatus,
            pairOffered,
            subnets,
            alphaPricesRao,
            priceSources,
            alphaPrices,
            chainAlphaPrices: liveChainAlphaPrices,
            positions,
            visiblePositions,
            eligibleSourcePositions,
            eligibleSourceTotalRao,
            minStakeRao,
            freeTaoRao,
            availableRao,
            effectiveAvailableRao,
            grossSelectedTotalRao,
            lockAvailabilityStatus,
            sourceLockData: sourceLocks.data,
            retrySourceLocks: sourceLocks.retry,
            bumpSourceLocks: sourceLocks.bump,
            amountRao,
            outputRao,
            canSign: tradeCapability === 'ready' || tradeCapability === 'routed',
            tradeCapability,
            signBlockedBy:
                tradeCapability === 'view-only'
                    ? reach === 'unknown'
                        ? 'checking'
                        : reach === 'unread'
                          ? 'route_unread'
                          : 'view_only'
                    : 'connect',
            noAccessLabel: noAccessLabelOf({
                actsThroughOthers: !!activeWallet && signerDescriptorOf(activeWallet) !== null,
                reach,
                capabilities: networkCapabilities,
            }),
            signingRouteOffered,
            needsWalletConnection: tradeCapability === 'connect' || tradeCapability === 'reconnect',
            operationAvailable,
            setSlippage,
            holdPriceUpdates,
            startOver,
            dropReview,
            setUseRecommendedValidator,
            selectValidator,
            mevShieldEnabled: mevPreference.enabled,
            mevShieldAvailable: shieldOffered,
            setMevShieldEnabled,
            relayEnabled: mevPreference.mode !== 'direct',
            setRelayEnabled,
            relaySelection,
            personalRelay,
            mevSupport,
        }),
        [
            state,
            active,
            draftEpoch,
            mode,
            choices,
            route,
            capabilities,
            hotkeys,
            limitPriceDescriptor,
            slippagePercent,
            gear,
            positionsStatus,
            pairOffered,
            subnets,
            alphaPricesRao,
            priceSources,
            alphaPrices,
            liveChainAlphaPrices,
            positions,
            visiblePositions,
            eligibleSourcePositions,
            eligibleSourceTotalRao,
            minStakeRao,
            freeTaoRao,
            availableRao,
            grossSelectedTotalRao,
            lockAvailabilityStatus,
            sourceLocks.data,
            sourceLocks.retry,
            sourceLocks.bump,
            amountRao,
            outputRao,
            tradeCapability,
            reach,
            activeWallet,
            networkCapabilities,
            profile.id,
            signingRouteOffered,
            operationAvailable,
            setSlippage,
            holdPriceUpdates,
            startOver,
            dropReview,
            setUseRecommendedValidator,
            selectValidator,
            mevPreference.enabled,
            mevPreference.mode,
            shieldOffered,
            setMevShieldEnabled,
            setRelayEnabled,
            relaySelection,
            personalRelay,
            mevSupport,
        ]
    );

    return (
        <SwapControllerContext.Provider value={value}>{children}</SwapControllerContext.Provider>
    );
}

export function useSwapController(): SwapControllerValue {
    const context = useContext(SwapControllerContext);
    if (!context) {
        throw new Error('useSwapController must be used within SwapControllerProvider');
    }
    return context;
}
