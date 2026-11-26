/**
 * Locking stake: one form that places a lock, deepens it, moves it to another validator or
 * switches its mode — composed into `[move_lock?, lock_stake?, set_perpetual_lock?]` and
 * signed with the account's own key. Everything reviewed is read again right before the
 * signature (`useLockSubmit`); the ceiling is the chain's own available figure.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type ScrollViewInstance,
    type TextInputInstance,
} from 'react-native';
import {
    useIsFocused,
    useNavigation,
    usePreventRemove,
    useRoute,
    type RouteProp,
} from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { SwapValidatorPicker } from '@/src/components/swap/SwapValidatorPicker';
import { PickerField } from '@/src/components/ui/PickerField';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { SUBNET_LOGO_DIMENSIONS, SubnetLogo } from '@/src/components/SubnetLogo';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { DetailsRow } from '@/src/components/swap/DetailsGroup';
import { SwapAmountCard } from '@/src/components/swap/SwapAmountCard';
import { AmountFaultPill, resolveAmountSlot } from '@/src/components/ui/AmountSlot';
import { AmountShares, type AmountShare } from '@/src/components/ui/AmountShares';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { ChoiceField } from '@/src/components/ui/ChoiceField';
import { Divider } from '@/src/components/ui/Divider';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { NumericKeypad } from '@/src/components/ui/NumericKeypad';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useActionModals } from '@/src/contexts/action-modals';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import { readLockOwners, useLockSubmit } from '@/src/hooks/useLockSubmit';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useReviewError } from '@/src/hooks/useReviewError';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { useAccountBusy } from '@/src/hooks/usePendingJournal';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import { LOCKS_NOT_HERE } from '@/src/backendless/wording';
import { ACCOUNT_NEEDED_LABEL } from '@/src/lib/connect-wallet-prompt';
import { accountLabelOf } from '@/src/lib/account-label';
import { applyAmountKey, TAO_DECIMALS } from '@/src/lib/amount-input';
import { validatorNameOr } from '@/src/lib/swap/execution';
import { feeBreakdownValue, resolveFeeBreakdownState } from '@/src/lib/fee-breakdown';
import {
    AccountSettlingError,
    SignatureCheckFailedError,
    settlingSentence,
} from '@/src/lib/pending-transactions';
import { subnetUnitSymbol } from '@/src/lib/format-utils';
import { valueHoldingPositions } from '@/src/lib/holdings-valuation';
import { netuidSide } from '@/src/lib/swap/sides';
import type { SwapSide } from '@/src/lib/swap/types';
import { holdingWorthText } from '@/src/lib/swap/usd-mode';
import { SwapSidePicker } from '@/src/components/swap/SwapSidePicker';
import { LOCK_READ_FAILED, LOCKS_CHECKING_WORD } from '@/src/lib/swap/source-locks';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { isSignerDeclined } from '@/src/lib/signer-declined';
import { ownKeyRefusal } from '@/src/lib/signer-descriptor';
import { WATCH_ONLY_WORD, type SliderLine } from '@/src/lib/signing-slider';
import {
    composeLockBatch,
    lockActionKind,
    lockHasWork,
    lockFormAsks,
    lockModeBadge,
    lockMoveNeeded,
    lockOwnedHotkeys,
    lockTargetOwnership,
    type LockTargetOwnership,
    lockNothingToDoWord,
    lockTurnsPerpetual,
    lockSlideWords,
    lockSliderIssue,
    LockConditionsChangedError,
    resolveLockMode,
    type LockIssue,
    type LockMode,
    type StakeLockSnapshot,
} from '@/src/lib/stake-locks';
import { spendableRao } from '@/src/lib/send-transfer';
import { captureError } from '@/src/lib/sentry-utils';
import {
    formatRaoFixedDown,
    formatRaoFixedUp,
    raoToTaoString,
    taoStringToRao,
} from '@/src/lib/swap/amount';
import { shareOfRao } from '@/src/lib/swap/positions';
import { attemptLine, transactionStepLabel, UNCONFIRMED_WORD } from '@/src/lib/transaction-copy';
import { resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import { ledgerProgressLabel } from '@/src/types/ledger';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    componentSizes,
    spacing,
    swipeTrackHeight,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';

const UNDERSTANDING = 'I understand locked stake cannot be freely unstaked';

export function LockActionScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'LockAction'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'LockAction'>>();
    const intent = route.params?.intent ?? 'lock';
    const isFocused = useIsFocused();
    const insets = useSafeAreaInsets();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { showToast } = useToast();
    const { openAccountSheet } = useActionModals();
    const { generation } = useNetwork();
    const subtensor = useSubtensor();
    const wallet = useWallet();
    const { stakeInfo } = usePortfolio();
    const { presentationSubnets, spot } = useValuationInputs();
    const { meta: fiat } = useFiatCurrency();
    const { submitLock } = useLockSubmit();
    const { cancelLedger, ledgerProgress } = useAccountSigning();

    const address = wallet.activeWallet?.address ?? null;
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet: wallet.activeWallet ?? null,
        address,
        isConnected: wallet.isConnected ?? false,
    });

    // --- the form ----------------------------------------------------------------------
    const [netuid, setNetuid] = useState<number | null>(route.params?.netuid ?? null);
    const [chosenHotkey, setChosenHotkey] = useState<string | null>(null);
    const [amount, setAmount] = useState('');
    const [mode, setMode] = useState<LockMode | null>(null);
    const [understood, setUnderstood] = useState(false);
    const [amountFocused, setAmountFocused] = useState(false);
    const [subnetSheet, setSubnetSheet] = useState(false);
    // A move starts at the question it exists for: the validator sheet opens once the page
    // has come in, not while it slides. Once — a return from a page over it is not an
    // arrival, and the page leaving is not one either.
    const [validatorSheet, setValidatorSheet] = useState(false);
    const arrived = useRef(false);
    useEffect(() => {
        if (intent !== 'move') return;
        return navigation.addListener('transitionEnd', event => {
            if (event.data.closing || arrived.current) return;
            arrived.current = true;
            setValidatorSheet(true);
        });
    }, [intent, navigation]);
    const [busy, setBusy] = useState(false);
    const [completed, setCompleted] = useState(false);
    const [submitStatus, setSubmitStatus] = useState<'signing' | 'submitting' | null>(null);
    const amountInputRef = useRef<TextInputInstance>(null);
    const scrollViewRef = useRef<ScrollViewInstance | null>(null);
    usePreventRemove(busy && ledgerProgress === null, () => {});
    useEffect(() => {
        if (completed && !busy && navigation.isFocused()) navigation.goBack();
    }, [completed, busy, navigation]);

    // Each opening reads the chain again — a new review.
    const [reading, setReading] = useState(0);
    useEffect(() => {
        if (isFocused) setReading(count => count + 1);
    }, [isFocused]);
    const rereadAll = useCallback(() => setReading(count => count + 1), []);
    const reviewScope = JSON.stringify([generation, address, wallet.activeWallet?.id]);
    const reviewScopeRef = useRef(reviewScope);
    reviewScopeRef.current = reviewScope;
    const replyOwner = useRef<object | null>(null);
    useEffect(() => {
        replyOwner.current = null;
        setBusy(false);
        setCompleted(false);
        // The understanding, the validator and the mode were this account's word on this
        // network — never inherited. The mode starts again from the chain's flag.
        setUnderstood(false);
        setChosenHotkey(null);
        setMode(null);
        cancelLedger();
    }, [isFocused, reviewScope, cancelLedger]);

    // --- what is read: the locks, the balances, the fee ---------------------------------
    const stakedPairs = useMemo(
        () => (stakeInfo ?? []).map(info => ({ netuid: info.netuid, hotkey: info.hotkey })),
        [stakeInfo]
    );
    const pairsKey = useMemo(
        () =>
            stakedPairs
                .map(pair => `${pair.netuid}:${pair.hotkey}`)
                .sort()
                .join(','),
        [stakedPairs]
    );
    const readsEnabled = isFocused && address !== null;
    const lockReading = useKeyedEstimate<StakeLockSnapshot>({
        key: `${generation}:${address}:${pairsKey}:${reading}`,
        enabled: readsEnabled,
        label: 'LockAction locks',
        connected: Boolean(subtensor.isConnected),
        estimate: () => subtensor.getStakeLockSnapshot(address!, stakedPairs),
    });
    const snapshot = lockReading.isCurrent ? lockReading.value : null;
    const data = snapshot !== null && snapshot.kind === 'data' ? snapshot : null;
    const balancesReading = useKeyedEstimate<{ spendableRao: bigint } | null>({
        key: `${generation}:${address}:${reading}`,
        enabled: readsEnabled,
        label: 'LockAction balances',
        connected: Boolean(subtensor.isConnected),
        estimate: async () => {
            const [balances, existentialDepositRao] = await Promise.all([
                subtensor.getAccountBalancesRaoStrict(address!),
                subtensor.getExistentialDepositRao(),
            ]);
            if (existentialDepositRao === null) return null;
            return { spendableRao: spendableRao(balances, existentialDepositRao) };
        },
    });
    const spendable = balancesReading.isCurrent ? balancesReading.value : null;

    // --- subnets and validators the form can choose -------------------------------------
    const subnetNames = useMemo(
        () => new Map(presentationSubnets.map(subnet => [subnet.netuid, subnet.subnetName])),
        [presentationSubnets]
    );
    // The amount is written in the chosen subnet's own sign, as Locked stake writes it.
    const unit = subnetUnitSymbol(
        presentationSubnets.find(subnet => subnet.netuid === netuid)?.tokenSymbol
    );
    // Staked subnets, root excluded: locking root has no takeover meaning (UI policy).
    const lockableNetuids = useMemo(
        () =>
            [...new Set(stakedPairs.map(pair => pair.netuid))]
                .filter(id => id !== 0)
                .sort((a, b) => a - b),
        [stakedPairs]
    );
    // The subnet sheet is the app's one subnet picker (Swap's), fed the same way: the
    // subnets as the swap names them, the holdings valued at the same spot.
    const lockableSubnets = useMemo(
        () => presentationSubnets.filter(subnet => lockableNetuids.includes(subnet.netuid)),
        [presentationSubnets, lockableNetuids]
    );
    const heldPositions = useMemo(
        () => valueHoldingPositions(stakeInfo ?? [], spot.rao),
        [stakeInfo, spot.rao]
    );
    const stakeRaoForNetuid = useCallback(
        (id: number) =>
            heldPositions
                .filter(position => position.netuid === id)
                .reduce((sum, position) => sum + position.alphaRao, 0n),
        [heldPositions]
    );
    const spotPriceRaoFor = useCallback((id: number) => spot.rao[String(id)], [spot.rao]);
    // In place of a price: the mode of the lock a subnet already holds, as Locked stake says it.
    const lockStatusFor = useCallback(
        (id: number) => {
            const lock = data?.locks.find(entry => entry.netuid === id);
            return lock ? lockModeBadge(lock.perpetual) : null;
        },
        [data]
    );
    const holdingWorth = useCallback(
        (side: SwapSide, rao: bigint) =>
            holdingWorthText({
                side,
                rao,
                usdRate: null,
                fiat,
                priceRao: side.kind === 'netuid' ? spot.rao[String(side.netuid)] : undefined,
            }),
        [fiat, spot.rao]
    );
    const existingLock = useMemo(
        () =>
            data !== null && netuid !== null
                ? (data.locks.find(lock => lock.netuid === netuid) ?? null)
                : null,
        [data, netuid]
    );
    const subnetHotkeys = useMemo(() => {
        if (netuid === null) return [];
        const staked = stakedPairs.filter(pair => pair.netuid === netuid).map(pair => pair.hotkey);
        const pinned = existingLock !== null ? [existingLock.hotkey] : [];
        return [...new Set([...pinned, ...staked])];
    }, [netuid, stakedPairs, existingLock]);
    const targetHotkey = chosenHotkey ?? existingLock?.hotkey ?? subnetHotkeys[0] ?? null;
    // The account's own validators here, and the one chosen: named in the field and the sheet.
    const namedHotkeys = useMemo(
        () =>
            targetHotkey && !subnetHotkeys.includes(targetHotkey)
                ? [...subnetHotkeys, targetHotkey]
                : subnetHotkeys.length > 0
                  ? subnetHotkeys
                  : null,
        [subnetHotkeys, targetHotkey]
    );
    const names = useValidatorIdentities(namedHotkeys).byHotkey;
    // Named as the swap names validators: identity, else the short hotkey (TAO.app by its label).
    const nameFor = useCallback(
        (hotkey: string) => validatorNameOr(hotkey, names.get(hotkey)?.name),
        [names]
    );
    const moveNeeded =
        existingLock !== null &&
        targetHotkey !== null &&
        lockMoveNeeded(existingLock.hotkey, targetHotkey);
    // Who owns the hotkeys decides whether the chain takes the validator at all and whether a
    // move keeps the conviction.
    const ownedHotkeys =
        targetHotkey === null ? [] : lockOwnedHotkeys(existingLock?.hotkey ?? null, targetHotkey);
    const ownersAsked = readsEnabled && ownedHotkeys.length > 0;
    const ownersReading = useKeyedEstimate<Map<string, string | null>>({
        key: `${generation}:${ownedHotkeys.join(',')}:${reading}`,
        enabled: ownersAsked,
        label: 'LockAction owners',
        connected: Boolean(subtensor.isConnected),
        estimate: () => readLockOwners(ownedHotkeys),
    });
    const ownership: LockTargetOwnership =
        targetHotkey === null
            ? 'keeps'
            : lockTargetOwnership({
                  existing: existingLock?.hotkey ?? null,
                  to: targetHotkey,
                  owners: ownersReading.isCurrent ? ownersReading.value : null,
              });
    // The mode is the chain's flag for the subnet, lock or no lock: a lock made where the
    // flag stands Perpetual would be perpetual, so the form opens on what it would get.
    const flag = data !== null && netuid !== null ? data.perpetualFlags.get(netuid) : undefined;
    const { currentMode, chosenMode, setPerpetual } = resolveLockMode({ flag, picked: mode });
    useEffect(() => {
        // "Switch mode" arrives meaning the other one: offer it switched, still editable.
        if (intent === 'mode' && mode === null && currentMode !== null) {
            setMode(currentMode === 'perpetual' ? 'decaying' : 'perpetual');
        }
    }, [intent, mode, currentMode]);

    // --- the amount, in rao --------------------------------------------------------------
    const amountRao = useMemo(() => taoStringToRao(amount), [amount]);
    const availability =
        data !== null && netuid !== null ? data.availability.get(netuid) : undefined;
    // The ceiling is the chain's own available figure — conservative, like the extension.
    const ceilingRao = availability?.availableRao ?? null;
    const nothingToDo = !lockHasWork({
        hasLock: existingLock !== null,
        amountRao,
        moveNeeded,
        setPerpetual,
    });

    const fillShare = useCallback(
        (percent: AmountShare) => {
            if (ceilingRao === null) return;
            setAmount(raoToTaoString(shareOfRao(ceilingRao, percent)));
        },
        [ceilingRao]
    );

    // --- the fee, priced for the very calls that would be signed -------------------------
    const methods = useMemo(
        () =>
            netuid !== null && targetHotkey !== null
                ? composeLockBatch({
                      existingLockHotkey: existingLock?.hotkey ?? null,
                      targetHotkey,
                      netuid,
                      // The fee of a u64 amount does not depend on its value: 1 prices an
                      // amount the form has not settled yet.
                      amountRao: amountRao > 0n ? amountRao : nothingToDo ? 1n : 0n,
                      setPerpetual,
                  })
                : [],
        [netuid, targetHotkey, existingLock, amountRao, nothingToDo, setPerpetual]
    );
    const feeReading = useKeyedEstimate<bigint | null>({
        key: `${generation}:${address}:${netuid}:${targetHotkey}:${moveNeeded}:${String(setPerpetual)}:${amountRao > 0n}:${reading}`,
        enabled: readsEnabled && methods.length > 0,
        label: 'LockAction fee',
        connected: Boolean(subtensor.isConnected),
        estimate: async () => {
            const method =
                methods.length === 1 ? methods[0] : subtensor.buildBatchAllMethod(methods);
            return subtensor.estimateFeeRao(
                address!,
                method,
                wallet.activeWallet?.source === 'ledger' ? 'ledger' : 'standard'
            );
        },
    });
    const feeRao = feeReading.isCurrent ? feeReading.value : null;
    const feeState = resolveFeeBreakdownState({
        applicable: readsEnabled && methods.length > 0,
        loading: feeReading.loading,
        totalRao: feeRao,
    });

    // --- where the form stands -----------------------------------------------------------
    const readFailed = (estimate: { isCurrent: boolean; loading: boolean; value: unknown }) =>
        estimate.isCurrent && !estimate.loading && estimate.value === null;
    const issue: LockIssue | null = (() => {
        if (tradeCapability === 'view-only') {
            return { label: ownKeyRefusal(wallet.activeWallet, WATCH_ONLY_WORD) };
        }
        if (tradeCapability !== 'ready') return { label: ACCOUNT_NEEDED_LABEL };
        if (snapshot !== null && snapshot.kind === 'unsupported') {
            return { label: LOCK_READ_FAILED.word, sentence: LOCKS_NOT_HERE };
        }
        if (readFailed(lockReading)) return { label: LOCK_READ_FAILED.word };
        if (readFailed(balancesReading)) return { label: 'Balances unavailable' };
        if (data === null || spendable === null) return null;
        if (lockableNetuids.length === 0 && existingLock === null) {
            return { label: 'No staked subnets' };
        }
        if (netuid === null) return null;
        // Opened to move or re-mode a lock that this account does not hold here (switched
        // away from, or gone): say so, rather than ask for a choice that changes nothing.
        if (intent !== 'lock' && existingLock === null) return { label: 'No lock on this subnet' };
        // The mode is read for every subnet the account holds stake on.
        if (flag === undefined) {
            return lockableNetuids.includes(netuid)
                ? { label: LOCK_READ_FAILED.word }
                : { label: 'No stake on this subnet' };
        }
        // Only a read that was asked can fail: an unasked one reads empty, not failed.
        if (ownersAsked && readFailed(ownersReading)) return { label: 'Validator unavailable' };
        if (ownership === 'unregistered') return { label: 'Validator not registered' };
        if (amountRao > 0n && ceilingRao === null) {
            // A lock with an amount needs the chain's available figure for its subnet.
            return { label: 'Stake unavailable' };
        }
        if (readFailed(feeReading)) return { label: 'Fee unavailable' };
        if (ceilingRao !== null && amountRao > ceilingRao) {
            return {
                label: `At most ${formatRaoFixedDown(ceilingRao, TAO_DECIMALS)} ${unit}`,
                amount: true,
            };
        }
        if (feeRao !== null && feeRao > spendable.spendableRao) {
            return { label: 'Not enough TAO for the fee' };
        }
        return null;
    })();
    const checking = data === null || spendable === null || ownership === 'unread';
    const asks = lockFormAsks({ intent, amountRao, setPerpetual });
    const amountAsked = asks.amount;
    // The box stays where the form locks stake, so it does not jump in while typing; it is
    // required only where the lock grows or turns perpetual.
    const understandingShown = amountAsked || setPerpetual === true;
    const pendingLabel =
        issue !== null
            ? null
            : checking
              ? LOCKS_CHECKING_WORD
              : netuid === null
                ? 'Choose a subnet'
                : nothingToDo
                  ? lockNothingToDoWord(intent)
                  : asks.understanding && !understood
                    ? 'Confirm the understanding'
                    : feeRao === null
                      ? 'Pricing the fee…'
                      : null;
    const ready = issue === null && pendingLabel === null && !busy;
    const retryFor =
        issue === null
            ? undefined
            : readFailed(lockReading) ||
                readFailed(balancesReading) ||
                readFailed(feeReading) ||
                (ownersAsked && readFailed(ownersReading))
              ? rereadAll
              : undefined;

    // --- the attempt line, the hold, the slider ------------------------------------------
    const reviewStable = `${reviewScope}|${netuid}|${targetHotkey}|${amountRao}|${String(setPerpetual)}`;
    const lockReview = useReviewError<SliderLine>(`${reviewStable}|${reading}`, reviewStable);
    const labelOf = useMemo(() => accountLabelOf(wallet.wallets ?? []), [wallet.wallets]);
    const accountHold = useAccountBusy({ targets: address ? [address] : [], leaf: null });
    const [heldAtSlide, setHeldAtSlide] = useState<{
        blocks: number | null;
        address: string | null;
    } | null>(null);
    useEffect(() => setHeldAtSlide(null), [accountHold.answered, address, generation]);
    const held = busy
        ? null
        : (heldAtSlide ?? (accountHold.known && accountHold.busy ? accountHold : null));

    const subnetLabel = netuid === null ? '' : (subnetNames.get(netuid) ?? `Subnet ${netuid}`);

    const handleLock = useCallback(async () => {
        if (
            !navigation.isFocused() ||
            busy ||
            replyOwner.current !== null ||
            !ready ||
            address === null ||
            netuid === null ||
            targetHotkey === null ||
            flag === undefined ||
            feeRao === null ||
            (amountRao > 0n && ceilingRao === null)
        )
            return;
        const reply = {};
        replyOwner.current = reply;
        const ownsReply = () =>
            replyOwner.current === reply &&
            navigation.isFocused() &&
            reviewScopeRef.current === reviewScope;
        const at = lockReview.mark();
        lockReview.set(null, at);
        setBusy(true);
        try {
            const outcome = await submitLock({
                netuid,
                targetHotkey,
                existingLockHotkey: existingLock?.hotkey ?? null,
                amountRao,
                setPerpetual,
                reviewedPerpetual: flag,
                reviewedOwnership: ownership,
                reviewedFeeRao: feeRao,
                reviewedWalletId: wallet.activeWallet?.id,
                networkGeneration: generation,
                stakedPairs: stakedPairs.filter(pair => pair.netuid === netuid),
                labels: {
                    subnet: subnetLabel,
                    validator: nameFor(targetHotkey),
                    unit,
                },
                detachConfirmation: false,
                onStatus: status =>
                    setSubmitStatus(status === 'signing' ? 'signing' : 'submitting'),
            });
            if (!ownsReply()) return;
            if (
                outcome.status === 'success' ||
                outcome.status === 'submitted' ||
                outcome.status === 'waiting'
            ) {
                setCompleted(true);
                return;
            }
            if (outcome.status === 'timeout') {
                // It may still land: the account waits for the chain's answer.
                lockReview.set(
                    attemptLine('unconfirmed', UNCONFIRMED_WORD, 'The chain has not answered yet.'),
                    at
                );
                setHeldAtSlide({ blocks: null, address });
                accountHold.refresh();
                return;
            }
            lockReview.set(attemptLine('failed', 'Lock failed', outcome.message), at);
        } catch (error) {
            if (!ownsReply()) return;
            if (error instanceof LockConditionsChangedError) {
                if (lockReview.reread('lock', at)) rereadAll();
                else lockReview.set(attemptLine('failed', 'Review again', error.message), at);
                return;
            }
            if (error instanceof AccountSettlingError) {
                setHeldAtSlide({ blocks: error.blocks, address: error.address ?? address });
                accountHold.refresh();
                return;
            }
            if (error instanceof SignatureCheckFailedError) {
                lockReview.set(attemptLine('failed', error.word, error.message), at);
                return;
            }
            if (isSignerDeclined(error, wallet.activeWallet?.source !== 'ledger')) {
                showToast('Transaction cancelled', { type: 'info' });
                return;
            }
            captureError(error, 'transaction', 'lock', {
                wallet_type: wallet.activeWallet?.source ?? 'unknown',
            });
            lockReview.set(
                attemptLine(
                    'failed',
                    'Lock failed',
                    error instanceof Error ? error.message : 'The lock failed'
                ),
                at
            );
        } finally {
            accountHold.refresh();
            if (ownsReply()) {
                replyOwner.current = null;
                setBusy(false);
                setSubmitStatus(null);
            }
        }
    }, [
        navigation,
        busy,
        ready,
        address,
        netuid,
        targetHotkey,
        feeRao,
        ceilingRao,
        reviewScope,
        lockReview,
        submitLock,
        existingLock,
        amountRao,
        setPerpetual,
        flag,
        ownership,
        wallet,
        generation,
        stakedPairs,
        subnetLabel,
        nameFor,
        unit,
        accountHold,
        rereadAll,
        showToast,
    ]);

    const statusLabel = busy
        ? (ledgerProgressLabel(ledgerProgress, submitStatus ?? 'signing') ??
          transactionStepLabel(submitStatus ?? undefined, wallet.activeWallet?.source !== 'ledger'))
        : undefined;
    const keypadShown = amountFocused && !busy;
    const slider = useSigningSlider({
        flight: null,
        chainWait:
            held !== null
                ? {
                      sentence: settlingSentence(
                          held.blocks,
                          held.address ? labelOf(held.address) : 'this account'
                      ),
                  }
                : null,
        gate: busy || !isFocused || !accountHold.known,
        issue: lockSliderIssue({
            issue,
            ...(retryFor
                ? {
                      remedy: {
                          press: retryFor,
                          hint: readFailed(lockReading) ? 'Reads the locks again' : 'Tries again',
                      },
                  }
                : {}),
            pendingLabel,
            checking,
        }),
        attempt: lockReview.error,
        // Said for what this slide actually does — a lock, a move, a mode switch.
        ready: lockSlideWords(lockActionKind({ amountRao, moveNeeded, setPerpetual })),
        strip: keypadShown && held === null,
    });
    const slotTenant =
        keypadShown && held === null
            ? resolveAmountSlot({
                  busy,
                  amountAtFault: issue?.amount === true || slider.stripLine !== null,
                  entered: amount !== '',
              })
            : 'slider';
    const fontScale = useFontScale();
    useEffect(() => {
        if (!keypadShown) return;
        requestAnimationFrame(() => scrollViewRef.current?.scrollToEnd({ animated: true }));
    }, [keypadShown]);

    // One line above the slider: the account held or an unconfirmed attempt first, then the
    // irreversibility the chosen form carries.
    // Money before ownership: a stake that can never be freed outranks a conviction reset.
    const notice =
        slider.note !== null
            ? slider.note
            : lockTurnsPerpetual({ chosenMode, amountRao, setPerpetual })
              ? {
                    tone: 'warning' as const,
                    text: 'A perpetual lock cannot be freed until switched back to decaying',
                    helpTopic: 'lock-perpetual' as const,
                }
              : moveNeeded && ownership === 'resets'
                ? {
                      tone: 'warning' as const,
                      text: 'Moving the lock resets its conviction to zero',
                      helpTopic: 'lock-conviction' as const,
                  }
                : null;

    const lockedAfterRao =
        existingLock !== null ? existingLock.lockedMassRao + amountRao : amountRao;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title={
                    intent === 'move'
                        ? 'Move lock'
                        : intent === 'mode'
                          ? 'Switch mode'
                          : 'Lock stake'
                }
                testID="LockActionTitle"
                onBack={() => navigation.goBack()}
                help="locked-stake"
            />
            <Divider />
            <View style={s.accountRow}>
                <AccountHeaderRow
                    signing
                    disabled={busy}
                    onPress={() => {
                        if (!busy) openAccountSheet({ view: 'switcher' });
                    }}
                />
            </View>
            <Divider />
            <ScrollView
                ref={scrollViewRef}
                contentContainerStyle={{
                    flexGrow: 1,
                    paddingBottom:
                        Math.max(insets.bottom, spacing.md) + (keypadShown ? 0 : spacing.lg),
                }}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                showsVerticalScrollIndicator={false}
            >
                <Pressable
                    style={s.content}
                    accessible={false}
                    onPress={() => amountInputRef.current?.blur()}
                >
                    <View style={s.form}>
                        {/* The subnet and the validator the lock points at, as every field
                            chosen in a sheet is drawn. A move or a mode switch is about the lock
                            it was opened from: its subnet stays. */}
                        <PickerField
                            label="Subnet"
                            value={
                                netuid === null
                                    ? 'Choose'
                                    : (subnetNames.get(netuid) ?? `Subnet ${netuid}`)
                            }
                            caption={netuid === null ? null : `SN ${netuid}`}
                            mark={
                                netuid === null ? undefined : (
                                    <SubnetLogo netuid={netuid} size="md" />
                                )
                            }
                            disabled={busy || intent !== 'lock' || lockableNetuids.length === 0}
                            onPress={() => setSubnetSheet(true)}
                            accessibilityHint="Opens the subnets"
                            testID="lock-subnet-row"
                        />
                        <PickerField
                            label="Validator"
                            value={targetHotkey === null ? '—' : nameFor(targetHotkey)}
                            caption={existingLock !== null && !moveNeeded ? 'Holds the lock' : null}
                            mark={
                                targetHotkey === null ? undefined : (
                                    // A validator is an account: its identicon in front.
                                    <SubstrateIdenticon
                                        value={targetHotkey}
                                        size={SUBNET_LOGO_DIMENSIONS.md.width}
                                        padding={0}
                                    />
                                )
                            }
                            disabled={busy || netuid === null || subnetHotkeys.length === 0}
                            onPress={() => setValidatorSheet(true)}
                            accessibilityHint="Opens the validators"
                            testID="lock-validator-row"
                        />
                        {amountAsked && (
                            <SwapAmountCard
                                compact
                                label="You lock"
                                value={amount}
                                onChangeValue={setAmount}
                                unit={unit}
                                unitName="alpha"
                                equivalentText={null}
                                showEquivalent={false}
                                onMax={() => fillShare(100)}
                                maxDisabled={ceilingRao === null || ceilingRao === 0n || busy}
                                active={amountFocused}
                                error={issue?.amount === true}
                                onFocusChange={setAmountFocused}
                                inputRef={amountInputRef}
                                testID="lock-amount"
                            />
                        )}
                        <ChoiceField
                            label="Mode"
                            options={[
                                { value: 'decaying', label: 'Decaying' },
                                { value: 'perpetual', label: 'Perpetual' },
                            ]}
                            value={chosenMode}
                            onChange={value => setMode(value as LockMode)}
                            help="lock-decay"
                        />
                        {understandingShown && (
                            <TouchableOpacity
                                style={s.understandRow}
                                onPress={() => setUnderstood(checked => !checked)}
                                disabled={busy}
                                accessibilityRole="checkbox"
                                accessibilityLabel={UNDERSTANDING}
                                accessibilityState={{ checked: understood, disabled: busy }}
                                testID="lock-understood"
                            >
                                <CheckboxMark checked={understood} disabled={busy} />
                                <Text style={s.understandText}>{UNDERSTANDING}</Text>
                            </TouchableOpacity>
                        )}
                        <View>
                            {amountAsked && (
                                <DetailsRow
                                    first
                                    label="Available to lock"
                                    value={
                                        ceilingRao === null
                                            ? '—'
                                            : `${formatRaoFixedDown(ceilingRao, TAO_DECIMALS)} ${unit}`
                                    }
                                />
                            )}
                            <DetailsRow
                                first={!amountAsked}
                                label="Locked after"
                                value={
                                    netuid === null
                                        ? '—'
                                        : `${formatRaoFixedUp(lockedAfterRao, TAO_DECIMALS)} ${unit}`
                                }
                            />
                            <DetailsRow
                                label="Network fee"
                                // A fee not asked for yet is no figure and no fault: the dash
                                // its neighbours show, never the error's word.
                                value={
                                    feeState === 'idle' ? '—' : feeBreakdownValue(feeState, feeRao)
                                }
                            />
                        </View>
                        {notice !== null ? (
                            <InlineNotice
                                tone={notice.tone}
                                text={notice.text}
                                helpTopic={notice.helpTopic}
                                testID="lock-notice"
                            />
                        ) : null}
                        {slotTenant === 'chips' ? (
                            <AmountShares
                                ready={ceilingRao !== null && ceilingRao > 0n}
                                onFill={fillShare}
                                verb="Lock"
                                height={swipeTrackHeight(fontScale)}
                                testIDPrefix="lock"
                            />
                        ) : slotTenant === 'fault' && issue !== null ? (
                            <AmountFaultPill
                                label={issue.label}
                                fontScale={fontScale}
                                onPress={slider.onBlockedPress}
                                accessibilityHint={slider.accessibilityHint}
                                testID="lock-issue"
                            />
                        ) : (
                            <SwipeToConfirm
                                testID="lock-confirm-slider"
                                onConfirm={handleLock}
                                slideLabel={slider.slideLabel}
                                releaseLabel={slider.releaseLabel}
                                labelTone={slider.labelTone}
                                onBlockedPress={slider.onBlockedPress}
                                accessibilityHint={slider.accessibilityHint}
                                disabled={slider.disabled}
                                held={slider.held}
                                status={
                                    !busy
                                        ? 'idle'
                                        : submitStatus === 'signing'
                                          ? 'signing'
                                          : 'submitting'
                                }
                                statusLabel={statusLabel}
                                resetToken={`${reviewScope}:${reading}`}
                                colors={colors}
                            />
                        )}
                    </View>
                    {keypadShown && (
                        <View style={s.keypadArea}>
                            <NumericKeypad
                                onKey={key => setAmount(current => applyAmountKey(current, key))}
                                onHoldClear={() => setAmount('')}
                                testIDPrefix="lock"
                            />
                        </View>
                    )}
                </Pressable>
            </ScrollView>
            <SwapSidePicker
                visible={subnetSheet}
                onClose={() => setSubnetSheet(false)}
                title="Select stake to lock"
                subnets={lockableSubnets}
                selected={netuid === null ? null : netuidSide(netuid)}
                freeTaoRao={null}
                getStakeRaoForNetuid={stakeRaoForNetuid}
                holdingWorth={holdingWorth}
                priceRaoFor={spotPriceRaoFor}
                statusFor={lockStatusFor}
                filters={false}
                onSelect={side => {
                    if (side.kind !== 'netuid') return;
                    setNetuid(side.netuid);
                    setChosenHotkey(null);
                    setSubnetSheet(false);
                }}
            />
            <SwapValidatorPicker
                unit={unit}
                visible={validatorSheet && netuid !== null}
                onClose={() => setValidatorSheet(false)}
                netuid={netuid}
                selectedHotkey={targetHotkey ?? ''}
                // A move goes somewhere else; the lock's own validator is where it is now.
                {...(intent === 'move' && existingLock !== null
                    ? { excludeHotkey: existingLock.hotkey }
                    : {})}
                recommends={false}
                // Its own stake and lock stay choosable though the subnet no longer pays them.
                alsoList={subnetHotkeys.map(hotkey => ({
                    hotkey,
                    name: names.get(hotkey)?.name ?? '',
                    totalStake: null,
                }))}
                onSelect={hotkey => {
                    setChosenHotkey(hotkey);
                    setValidatorSheet(false);
                }}
            />
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        accountRow: { paddingTop: spacing.sm },
        content: { flexGrow: 1, paddingTop: spacing.sm },
        form: { gap: layout.sectionGap },
        keypadArea: {
            flexGrow: 1,
            justifyContent: 'center',
            paddingVertical: layout.sectionGap,
        },
        understandRow: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        understandText: {
            ...textStyles(colors).caption,
            color: colors.text.primary,
            flexShrink: 1,
        },
    })
);
