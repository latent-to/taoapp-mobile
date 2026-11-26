import { ledgerProgressLabel, ReviewMovedError } from '@/src/types/ledger';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { StaleNotice } from '@/src/components/ui/StaleNotice';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { ownKeyRefusal } from '@/src/lib/signer-descriptor';
import { WATCH_ONLY_WORD } from '@/src/lib/signing-slider';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { attemptLine, UNCONFIRMED_WORD, unconfirmedSentence } from '@/src/lib/transaction-copy';
import type { SliderLine } from '@/src/lib/signing-slider';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { useDirectSigning } from '@/src/hooks/useDirectSigning';
import { assertAccountFree } from '@/src/lib/routed-signing';
import { AccountSettlingError, CHECKING_ON_CHAIN } from '@/src/lib/pending-transactions';
/**
 * Claim Root: the root dividends the selected account can redeem from each root
 * validator's basket, as the runtime previews the claim — what it pays and what it leaves
 * behind as dust. The page selects one validator or every one that pays (the chain has no
 * claim for a set in between), and the pinned slider claims the selection, with its
 * totals and the fee of that very call above it.
 *
 * A claim restakes the TAO on root for the same validator; nothing lands on the free
 * balance. The figures are read once more right before signing, and a claim whose
 * figures got worse stops and shows the new ones instead of signing the old.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
    AccessibilityInfo,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { Divider } from '@/src/components/ui/Divider';
import { useActionModals } from '@/src/contexts/action-modals';
import { SettingsSection, settingsSectionStyles } from '@/src/components/SettingsRow';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { AmountText } from '@/src/components/ui/AmountText';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { DetailsRow } from '@/src/components/swap/DetailsGroup';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { ValidatorLogo } from '@/src/components/ui/ValidatorLogo';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import type { TransactionMethod } from '@/src/types/wallet';
import { useWallet } from '@/src/hooks/useWallet';
import { truncateAddress } from '@/src/lib/address-format';
import {
    ALL_CLAIM_SELECTION,
    buildClaimRootAllMethod,
    claimAllPossible,
    buildClaimRootWithHotkeyMethod,
    claimRecheckStops,
    claimRowSelected,
    claimRowState,
    defaultClaimSelection,
    isClaimable,
    NO_CLAIM_SELECTION,
    normalizeClaimSelection,
    paysOut,
    resolveClaimSelection,
    sumPreviews,
    claimSlideWords,
    claimSliderIssue,
    toggleClaimSelection,
    tooHeavyRowLabel,
    TOO_MANY_AT_ONCE_LABEL,
    type ClaimPreview,
    type ClaimRowState,
    type ClaimSelection,
    type RootClaimSnapshot,
    type WalkedHotkey,
} from '@/src/lib/root-claim';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { rootClaimFeed, ledgerRootClaimFeed } from '@/src/lib/chain-feeds';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    componentSizes,
    dataListMarkSlot,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { ROOT_CLAIMS_NOT_HERE } from '@/src/backendless/wording';

type ReadySnapshot = Extract<RootClaimSnapshot, { kind: 'ready' }>;
type Step = 'signing' | 'submitting' | 'confirming';
/** A claim for one validator, by hotkey, or the coldkey-wide one. */
type ClaimTarget = string | 'all';

const ALL: ClaimTarget = 'all';
/**
 * A claim's figures at full precision: all nine places of a TAO, straight from rao. Exact,
 * so nothing is rounded — not the payout, not the dust, not the fee ceiling.
 */
const exactTao = (rao: string | bigint) => `${formatRaoFixedDown(BigInt(rao), 9)} τ`;

/**
 * Accounts with a claim between tap and verdict. Module-wide, not per screen: leaving the
 * page does not stop a claim, and a page opened again while it confirms must not offer a
 * second one that would be paid for and do nothing.
 */
const claimsInFlight = new Set<string>();
const inFlightListeners = new Set<() => void>();
const setClaimInFlight = (address: string, inFlight: boolean) => {
    if (inFlight) claimsInFlight.add(address);
    else claimsInFlight.delete(address);
    inFlightListeners.forEach(listener => listener());
};
const subscribeInFlight = (listener: () => void) => {
    inFlightListeners.add(listener);
    return () => inFlightListeners.delete(listener);
};

/** The figures moved under the review: nothing was signed. */
class ClaimMovedError extends Error {
    constructor() {
        super('Amounts changed — review them and claim again.');
    }
}

export function ClaimRootScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const s = styles(colors);
    const insets = useSafeAreaInsets();
    const { address, activeWallet } = useWallet();
    const { signDirect, cancelLedger, ledgerProgress } = useDirectSigning();
    const signingProfile = getTransactionSigningProfile(activeWallet);
    useEffect(() => navigation.addListener('blur', cancelLedger), [navigation, cancelLedger]);
    const {
        getRootClaim,
        getRootClaimCheck,
        estimateFeeRao,
        isConnected,
        getAccountNonce,
        getBlockNumber,
    } = useSubtensor();
    const { refresh: refreshPortfolio } = usePortfolio();
    const { generation } = useNetwork();
    const { openAccountSheet } = useActionModals();

    const claimFeed = signingProfile === 'ledger' ? ledgerRootClaimFeed : rootClaimFeed;
    const feed = useCachedFeed(claimFeed, address ?? null, coldkey =>
        getRootClaim(coldkey, signingProfile)
    );
    const snapshot = feed.data;
    // Names and logos of the validators listed — from the backend, or the chain without one.
    const identityFor = useValidatorIdentities(
        snapshot?.kind === 'ready' ? snapshot.previews.map(preview => preview.hotkey) : null
    ).byHotkey;

    const [active, setActive] = useState<{ target: ClaimTarget; step: Step } | null>(null);
    // What the last claim said: the slider's one-line word, and the sentence above it.
    const [message, setMessage] = useState<SliderLine | null>(null);
    // One claim at a time, decided in the tap itself: two signatures in flight would race
    // for the same nonce, and `active` only locks the buttons after a redraw.
    const claimingRef = useRef(false);
    // A claim this account started from an earlier visit to the page, still confirming.
    const elsewhereInFlight = useSyncExternalStore(
        subscribeInFlight,
        () => address !== null && claimsInFlight.has(address) && !claimingRef.current
    );
    const mountedRef = useRef(true);
    useEffect(
        () => () => {
            mountedRef.current = false;
        },
        []
    );
    // A message about one account's claim is not shown over another account's page —
    // neither one left from before a switch, nor one a claim reports after it.
    const addressRef = useRef(address);
    addressRef.current = address;
    // The network in view, so a claim's word is not said over another network's page.
    const generationRef = useRef(generation);
    generationRef.current = generation;
    useEffect(() => setMessage(null), [address]);

    const watchOnly = activeWallet?.source === 'viewonly';
    const ready = snapshot?.kind === 'ready' ? snapshot : null;
    const fundOf = (funds: readonly WalkedHotkey[], hotkey: string) =>
        funds.find(fund => fund.hotkey === hotkey);
    const stateOf = (snapshotRead: ReadySnapshot, preview: ClaimPreview) =>
        claimRowState(
            preview,
            snapshotRead.claimFeeRao !== null ? BigInt(snapshotRead.claimFeeRao) : null,
            BigInt(snapshotRead.thresholdRao),
            fundOf(snapshotRead.funds, preview.hotkey),
            snapshotRead.subnetLimit
        );
    /**
     * The validators a coldkey-wide claim pays out from: every one above the threshold —
     * including a fund too large to claim alone, which `claim_root` walks within its own,
     * larger budget. Its payout and its dust belong in the Claim all totals.
     */
    const claimable = (snapshotRead: ReadySnapshot) =>
        snapshotRead.previews.filter(preview => paysOut(stateOf(snapshotRead, preview)));

    // One validator or every one that pays: the chain has no claim for a set in between.
    // Every paying validator is selected when the page opens, and again after a claim.
    const selectionScope = JSON.stringify([feed.key, address]);
    const [chosen, setChosen] = useState<{ scope: string; selection: ClaimSelection } | null>(null);
    // Another selection is another claim: the last one's word goes with it.
    useEffect(() => setMessage(null), [chosen]);
    const choose = (next: ClaimSelection) => setChosen({ scope: selectionScope, selection: next });
    const rowStates =
        ready === null
            ? []
            : ready.previews.map(preview => ({
                  hotkey: preview.hotkey,
                  state: stateOf(ready, preview),
              }));
    const payingHotkeys = rowStates.filter(row => paysOut(row.state)).map(row => row.hotkey);
    const payingCount = payingHotkeys.length;
    const allPossible = claimAllPossible(rowStates, ready?.claimAll ?? null);
    const openingSelection = defaultClaimSelection(rowStates, ready?.claimAll ?? null);
    const held = chosen?.scope === selectionScope ? chosen.selection : openingSelection;
    // "All" the chain no longer takes is not kept: the page falls back to what it opens on.
    const selection = normalizeClaimSelection(
        held.kind === 'all' && !allPossible ? openingSelection : held,
        payingHotkeys
    );
    const verdict = resolveClaimSelection(selection, rowStates, ready?.claimAll ?? null);
    const selectedMethod = verdict.kind === 'one' || verdict.kind === 'all' ? verdict.method : null;
    // What the selection pays and leaves behind, said before anything is signed.
    const selectedPreviews =
        ready === null
            ? []
            : ready.previews.filter(preview =>
                  claimRowSelected(selection, preview.hotkey, stateOf(ready, preview))
              );
    const selectedTotals = selectedPreviews.length > 0 ? sumPreviews(selectedPreviews) : null;
    // The fee of the very call the slider signs: the same method, signer and profile. A
    // re-check that found it higher prices it again (`feeEpoch`), so the next slide is
    // measured against the fee as it now stands rather than stopping on the old one.
    const [feeEpoch, setFeeEpoch] = useState(0);
    const fee = useKeyedEstimate<bigint>({
        key:
            selectedMethod === null || address === null
                ? ''
                : JSON.stringify([generation, address, signingProfile, selectedMethod, feeEpoch]),
        enabled: selectedMethod !== null && address !== null,
        label: 'ClaimRoot fee',
        connected: isConnected,
        estimate: () =>
            estimateFeeRao(address as string, selectedMethod as TransactionMethod, signingProfile),
    });
    const feeRao = selectedMethod !== null && fee.isCurrent ? fee.value : null;
    const feePending = selectedMethod !== null && (fee.loading || !fee.isCurrent);

    const claim = async (target: ClaimTarget) => {
        if (claimingRef.current || ready === null || feed.key === null) return;
        const signer = address;
        if (signer === null || signer !== ready.coldkey || claimsInFlight.has(signer)) return;
        // What the person is looking at when they tap: the figures the claim must match.
        const shown =
            target === ALL
                ? sumPreviews(claimable(ready))
                : ready.previews.find(preview => preview.hotkey === target);
        if (shown === undefined) return;
        const key = feed.key;

        const signedOn = generationRef.current;
        const report = (
            sentence: string,
            word: string,
            outcome: 'failed' | 'unconfirmed' = 'failed'
        ) => {
            if (
                mountedRef.current &&
                addressRef.current === signer &&
                generationRef.current === signedOn
            ) {
                setMessage(attemptLine(outcome, word, sentence));
            }
        };
        // The fee the person saw, priced on this very call: a re-check that finds it
        // higher stops the claim too.
        const shownFee = feeRao;
        claimingRef.current = true;
        setClaimInFlight(signer, true);
        setMessage(null);
        setActive({ target, step: 'signing' });
        const checkClaimConditions = async () => {
            // The previews move every block: read them again and sign only what was shown.
            // One validator: its preview, fund size and fee; Claim all: the whole page.
            let freshFigures: Pick<ClaimPreview, 'redeemableRao' | 'forfeitedRao'> | undefined;
            let stillClaimable: boolean;
            let freshFee: bigint | null;
            if (target === ALL) {
                await feed.refresh();
                const state = claimFeed.read(key);
                const fresh = state.data;
                if (state.failed || fresh === null || fresh.kind !== 'ready') {
                    throw new Error('Could not re-check the amounts. Review and try again.');
                }
                freshFigures = sumPreviews(claimable(fresh));
                stillClaimable = fresh.claimAll?.fits === true;
                freshFee = fresh.claimAll?.feeRao != null ? BigInt(fresh.claimAll.feeRao) : null;
            } else {
                let check: Awaited<ReturnType<typeof getRootClaimCheck>>;
                try {
                    check = await getRootClaimCheck(signer, target, signingProfile);
                } catch {
                    throw new Error('Could not re-check the amounts. Review and try again.');
                }
                freshFigures = check.preview;
                freshFee = check.feeRao;
                stillClaimable =
                    check.preview !== undefined &&
                    isClaimable(
                        claimRowState(
                            check.preview,
                            check.feeRao,
                            check.thresholdRao,
                            check.fund,
                            check.subnetLimit
                        )
                    );
            }
            if (
                claimRecheckStops({
                    stillClaimable,
                    shownFeeRao: shownFee,
                    freshFeeRao: freshFee,
                    shown,
                    fresh: freshFigures,
                })
            ) {
                // Show the figures that stopped the claim — the fee among them.
                if (target !== ALL) void feed.refresh();
                if (
                    mountedRef.current &&
                    (shownFee === null || freshFee === null || freshFee > shownFee)
                )
                    setFeeEpoch(epoch => epoch + 1);
                throw new ClaimMovedError();
            }
        };
        try {
            const method =
                target === ALL ? buildClaimRootAllMethod() : buildClaimRootWithHotkeyMethod(target);
            // A claim of this account whose outcome is not known yet holds it, as a transfer's
            // does: a second claim signed beside it would pay its fee for nothing.
            await assertAccountFree(
                { targets: [signer], leaf: null },
                { accountNonce: getAccountNonce, headBlockNumber: getBlockNumber }
            );
            // The one signing pipeline (`signDirect`): the journal entry before the bytes
            // leave, the chain's verdict announced once, its record kept for Activity. A
            // verdict not reached here is the journal's to chase.
            const outcome = await signDirect({
                method,
                signingProfile,
                story: {
                    kind: 'claim',
                    amount: null,
                    from: truncateAddress(signer),
                    to: 'root claim',
                },
                journal: {
                    kind: 'claim',
                    summary: {
                        operation: 'claim',
                        sourceLabel: truncateAddress(signer),
                        destLabel: 'root claim',
                        amountRao: null,
                        outputRao: null,
                    },
                },
                check: checkClaimConditions,
                // The account signing is the one the figures were read for: an account
                // switched during the reads would otherwise sign for a claim it never saw.
                assertCurrent: () => {
                    if (addressRef.current !== signer) throw new ClaimMovedError();
                },
                detachConfirmation: false,
                onStatus: status =>
                    setActive({
                        target,
                        step:
                            status === 'signing'
                                ? 'signing'
                                : status === 'submitting'
                                  ? 'submitting'
                                  : 'confirming',
                    }),
            });
            // Landed either way: a step that waits (signed through a proxy) is said by its
            // verdict toast, and the page reads the chain again like after a claim that ran.
            if (outcome.status === 'success' || outcome.status === 'waiting') {
                // Included is not the same as paid: the chain also accepts a claim that
                // found nothing left to redeem. The page reads the result again to show it.
                if (mountedRef.current) setChosen(null);
                // The basket shrank and root stake grew: this page and Wallet read again.
                void feed.refresh();
                void refreshPortfolio();
                return;
            }
            if (outcome.status === 'failed' && outcome.landed === true) {
                report(outcome.message, 'Claim failed');
                return;
            }
            // Not a verdict: the entry stays in the journal, which asks the chain again and
            // announces the answer; the account waits with it.
            report(unconfirmedSentence('Activity'), UNCONFIRMED_WORD, 'unconfirmed');
        } catch (error) {
            if (error instanceof AccountSettlingError) {
                // Not a failure: the last claim is still being checked, and nothing was signed.
                report(error.message, CHECKING_ON_CHAIN, 'unconfirmed');
                return;
            }
            report(
                error instanceof Error ? error.message : 'Signing failed.',
                // The slider's word is all a failure shows: a claim that moved says so.
                error instanceof ClaimMovedError || error instanceof ReviewMovedError
                    ? 'Review again'
                    : 'Claim failed'
            );
        } finally {
            claimingRef.current = false;
            setClaimInFlight(signer, false);
            if (mountedRef.current) setActive(null);
        }
    };

    const signingStatus =
        active?.step === 'signing' ? (ledgerProgressLabel(ledgerProgress) ?? 'Signing…') : null;
    useEffect(() => {
        // Android announces the live region; iOS needs an explicit status announcement.
        if (Platform.OS === 'ios' && signingStatus)
            AccessibilityInfo.announceForAccessibility(signingStatus);
    }, [signingStatus]);

    const stepLabel = (step: Step) =>
        step === 'signing' ? 'Signing…' : step === 'submitting' ? 'Submitting…' : 'Confirming…';
    const busyLabel = active
        ? stepLabel(active.step)
        : elsewhereInFlight
          ? 'Claim in progress…'
          : null;

    const reviewToken = JSON.stringify([
        feed.key,
        snapshot,
        address,
        activeWallet?.id,
        selection,
        feeRao?.toString() ?? null,
    ]);
    const hasSelection = selectedTotals !== null;
    const feeExceedsPayout =
        feeRao !== null &&
        selectedTotals !== null &&
        BigInt(selectedTotals.redeemableRao) <= feeRao;
    const forfeitedSelected = selectedTotals ? BigInt(selectedTotals.forfeitedRao) : 0n;
    const feeFailed = selectedMethod !== null && !feePending && feeRao === null;
    const feeText =
        selectedMethod === null
            ? '—'
            : feePending
              ? 'Estimating…'
              : feeRao === null
                ? 'Unavailable'
                : `≤ ${exactTao(feeRao)}`;
    // Once the claim's era has passed it can no longer land: the slider opens again.
    const wasInFlight = useRef(elsewhereInFlight);
    useEffect(() => {
        if (wasInFlight.current && !elsewhereInFlight) {
            setMessage(previous => (previous?.cause === 'unconfirmed' ? null : previous));
        }
        wasInFlight.current = elsewhereInFlight;
    }, [elsewhereInFlight]);
    // The slider's face, by the one rule every signing slider follows (`signingSlider`).
    const slider = useSigningSlider({
        flight: busyLabel !== null ? { word: busyLabel } : null,
        chainWait: null,
        gate: selectedMethod === null,
        issue: claimSliderIssue({
            cannotSign: watchOnly ? ownKeyRefusal(activeWallet, WATCH_ONLY_WORD) : null,
            verdict,
            feePending,
            feeFailed,
            retryFee: fee.retry,
        }),
        attempt: message,
        ready: claimSlideWords(verdict.kind === 'all'),
        strip: false,
    });
    // Select all exists only where "all" is a claim the chain takes. Where several pay and
    // together pass one claim, the line says so instead; a row's own tap clears it.
    const tooManyForOne = payingCount > 1 && !allPossible;
    const selectionCommand: { label: string; next: ClaimSelection } | null =
        payingCount === 0 || tooManyForOne
            ? null
            : allPossible
              ? selection.kind === 'all'
                  ? { label: 'Deselect all', next: NO_CLAIM_SELECTION }
                  : { label: 'Select all', next: ALL_CLAIM_SELECTION }
              : selection.kind === 'one'
                ? { label: 'Deselect', next: NO_CLAIM_SELECTION }
                : null;
    const selectedCount =
        selection.kind === 'all' ? payingCount : selectedPreviews.length > 0 ? 1 : 0;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Claim dividends"
                testID="ClaimRootTitle"
                onBack={() => navigation.goBack()}
                help="root-claim"
            />
            {/* Whose dividends these are, and the door to another account — as on Buy into
                basket. Held still while this page's claim is under way. */}
            <Divider />
            <View style={s.accountRow}>
                <AccountHeaderRow
                    signing
                    disabled={active !== null}
                    onPress={() => {
                        if (active === null) openAccountSheet({ view: 'switcher' });
                    }}
                />
            </View>
            <Divider />
            {address === null ? (
                <PageMessage text="Add or watch an account to see its root dividends." />
            ) : snapshot === null ? (
                <LoadingState
                    status={feed.failed ? 'failed' : 'loading'}
                    loadingLabel="Reading your root dividends"
                    failedLabel="Could not read your root dividends"
                    onRetry={() => void feed.refresh()}
                />
            ) : snapshot.kind === 'unsupported' ? (
                <PageMessage text={ROOT_CLAIMS_NOT_HERE} testID="ClaimRootUnsupported" />
            ) : (
                <>
                    <ScrollView
                        style={s.scroll}
                        contentContainerStyle={[
                            s.content,
                            // With nothing pinned below, the last row clears the home
                            // indicator itself.
                            snapshot.previews.length === 0 && {
                                flexGrow: 1,
                                paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg,
                            },
                        ]}
                        showsVerticalScrollIndicator={false}
                    >
                        {signingStatus && (
                            <View style={s.noteRow}>
                                <Text
                                    style={s.noteText}
                                    accessible
                                    accessibilityLiveRegion="polite"
                                    accessibilityLabel={signingStatus}
                                    testID="claim-ledger-status"
                                >
                                    {signingStatus}
                                </Text>
                            </View>
                        )}
                        {feed.failed ? (
                            <StaleNotice
                                what="amounts"
                                onRetry={() => void feed.refresh()}
                                style={s.stale}
                            />
                        ) : null}
                        {snapshot.previews.length === 0 ? (
                            <PageMessage text="Nothing to claim yet." testID="ClaimRootEmpty" />
                        ) : (
                            <>
                                {/* Nothing pays: no count of nothing, and no command over it. */}
                                {payingCount > 0 ? (
                                    <View style={s.selectionRow}>
                                        <View style={s.selectionPart}>
                                            <Text
                                                style={s.selectionText}
                                                testID="ClaimRootSelectedCount"
                                            >
                                                {selectedCount} of {payingCount} selected
                                            </Text>
                                            <HelpHint topic="root-claim-selection" />
                                        </View>
                                        {tooManyForOne ? (
                                            <View style={s.selectionPart} testID="ClaimRootTooMany">
                                                <Text style={s.selectionText}>
                                                    {TOO_MANY_AT_ONCE_LABEL}
                                                </Text>
                                                <HelpHint topic="root-claim-all" />
                                            </View>
                                        ) : selectionCommand !== null ? (
                                            <TouchableOpacity
                                                onPress={() => choose(selectionCommand.next)}
                                                disabled={busyLabel !== null}
                                                accessibilityRole="button"
                                                accessibilityState={{
                                                    disabled: busyLabel !== null,
                                                }}
                                                hitSlop={{ left: spacing.sm, right: spacing.sm }}
                                                style={s.selectAllTarget}
                                                testID="ClaimRootSelectAll"
                                            >
                                                <Text
                                                    style={[
                                                        s.selectAll,
                                                        busyLabel !== null && s.selectAllDisabled,
                                                    ]}
                                                >
                                                    {selectionCommand.label}
                                                </Text>
                                            </TouchableOpacity>
                                        ) : null}
                                    </View>
                                ) : null}
                                <SettingsSection testID="ClaimRootList">
                                    {snapshot.previews.map(preview => {
                                        const state = stateOf(snapshot, preview);
                                        return (
                                            <ClaimRow
                                                key={preview.hotkey}
                                                preview={preview}
                                                identity={identityFor.get(preview.hotkey)}
                                                state={state}
                                                claimWithAll={allPossible}
                                                selected={claimRowSelected(
                                                    selection,
                                                    preview.hotkey,
                                                    state
                                                )}
                                                locked={busyLabel !== null}
                                                dimmed={selection.kind === 'one'}
                                                onToggle={() =>
                                                    choose(
                                                        toggleClaimSelection(
                                                            selection,
                                                            preview.hotkey,
                                                            payingHotkeys
                                                        )
                                                    )
                                                }
                                            />
                                        );
                                    })}
                                </SettingsSection>
                            </>
                        )}
                    </ScrollView>
                    {snapshot.previews.length > 0 ? (
                        // Pinned under the list: what the selection pays, leaves and costs,
                        // and the one slider that claims it.
                        <ScreenFooter>
                            {/* Its own wider step between the totals and the slider. */}
                            <View style={s.footerStack}>
                                {/* Kept in place while nothing is selected, so the slider never moves. */}
                                <View
                                    style={!hasSelection && s.veiled}
                                    pointerEvents={hasSelection ? 'auto' : 'none'}
                                    accessibilityElementsHidden={!hasSelection}
                                    importantForAccessibility={
                                        hasSelection ? 'auto' : 'no-hide-descendants'
                                    }
                                    testID="ClaimRootSummary"
                                >
                                    <DetailsRow
                                        first
                                        label="Added to root stake"
                                        value={`≈ ${exactTao(selectedTotals?.redeemableRao ?? '0')}`}
                                    />
                                    {forfeitedSelected > 0n ? (
                                        <DetailsRow
                                            label="Dust"
                                            value={`≈ ${exactTao(forfeitedSelected)}`}
                                            help="root-claim-dust"
                                        />
                                    ) : null}
                                    <DetailsRow
                                        label="Network fee"
                                        value={feeText}
                                        help="root-claim-network-fee"
                                        // The fee can cost more than the selection pays: said here,
                                        // for one validator and for all alike.
                                        warning={feeExceedsPayout ? 'root-claim-fee' : undefined}
                                    />
                                </View>
                                {/* No "Transaction details" here: the slider's note — an
                                    account held, a claim not confirmed yet — is the one line
                                    above it; an error is the slider's red word. */}
                                {slider.note ? (
                                    <InlineNotice
                                        tone={slider.note.tone}
                                        text={slider.note.text}
                                        {...(slider.note.helpTopic
                                            ? { helpTopic: slider.note.helpTopic }
                                            : {})}
                                        testID="ClaimRootMessage"
                                    />
                                ) : null}
                                <SwipeToConfirm
                                    slideLabel={slider.slideLabel}
                                    releaseLabel={slider.releaseLabel}
                                    labelTone={slider.labelTone}
                                    onBlockedPress={slider.onBlockedPress}
                                    accessibilityHint={slider.accessibilityHint}
                                    disabled={slider.disabled}
                                    held={slider.held}
                                    status={
                                        active === null
                                            ? 'idle'
                                            : active.step === 'signing'
                                              ? 'signing'
                                              : 'submitting'
                                    }
                                    statusLabel={busyLabel ?? undefined}
                                    onConfirm={() => {
                                        if (verdict.kind === 'one') void claim(verdict.hotkey);
                                        else if (verdict.kind === 'all') void claim(ALL);
                                    }}
                                    resetToken={reviewToken}
                                    colors={colors}
                                    testID="root-claim-slider"
                                />
                            </View>
                        </ScreenFooter>
                    ) : null}
                </>
            )}
        </ScreenWrapper>
    );
}

/**
 * One validator, as the wallet lists an asset — with the selection mark before it: its
 * logo, its name over its address, and on the trailing edge what a claim adds to root
 * stake and what it leaves behind as dust. A row nothing would pay out from cannot be
 * selected, and says why.
 */
function ClaimRow({
    preview,
    identity,
    state,
    claimWithAll,
    selected,
    locked,
    dimmed,
    onToggle,
}: {
    preview: ClaimPreview;
    identity: { name: string; image?: string } | undefined;
    state: ClaimRowState;
    /** Every paying validator fits one claim: the way a row too large on its own is claimed. */
    claimWithAll: boolean;
    selected: boolean;
    /** A claim is under way: the selection holds still until it settles. */
    locked: boolean;
    /** One validator is selected: every other row reads as set aside, yet stays tappable. */
    dimmed: boolean;
    onToggle: () => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const row = settingsSectionStyles(colors, layout);
    const s = styles(colors);
    const forfeited = BigInt(preview.forfeitedRao);
    const name = identity?.name;
    const selectable = paysOut(state);
    const disabled = !selectable || locked;
    const quiet = dimmed && !selected && selectable;
    return (
        <TouchableOpacity
            style={row.row}
            onPress={onToggle}
            disabled={disabled}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled }}
            accessibilityLabel={`${name ?? truncateAddress(preview.hotkey)}, about ${exactTao(
                preview.redeemableRao
            )}${
                state === 'below-threshold'
                    ? ', below the minimum, cannot be claimed'
                    : state === 'too-heavy'
                      ? `, ${tooHeavyRowLabel(claimWithAll).toLowerCase()}`
                      : ''
            }`}
            testID={`root-claim-${preview.hotkey}`}
        >
            <CheckboxMark checked={selected} disabled={disabled || quiet} />
            <View style={dataListMarkSlot}>
                <ValidatorLogo hotkey={preview.hotkey} url={identity?.image} />
            </View>
            <View style={s.claimText}>
                <Text style={[s.claimName, quiet && s.quiet]} numberOfLines={1}>
                    {name ?? truncateAddress(preview.hotkey)}
                </Text>
                {name ? (
                    <Text style={s.claimAddress} numberOfLines={1}>
                        {truncateAddress(preview.hotkey)}
                    </Text>
                ) : null}
                {state === 'too-heavy' ? (
                    <View style={s.inlineHint}>
                        <Text style={s.hintText}>{tooHeavyRowLabel(claimWithAll)}</Text>
                        <HelpHint topic="root-claim-too-heavy" />
                    </View>
                ) : state === 'below-threshold' ? (
                    <Text style={s.claimAddress}>Below minimum</Text>
                ) : null}
            </View>
            <View style={s.claimSide}>
                <View style={s.inlineHint}>
                    <AmountText style={[s.claimAmount, quiet && s.quiet]} {...figureFitProps}>
                        ≈ {exactTao(preview.redeemableRao)}
                    </AmountText>
                    {state === 'claimable-fee-warning' ? <HelpHint topic="root-claim-fee" /> : null}
                </View>
                {forfeited > 0n ? (
                    <View style={s.inlineHint}>
                        <AmountText style={s.dustText} {...figureFitProps}>
                            Dust ≈ {exactTao(forfeited)}
                        </AmountText>
                        <HelpHint topic="root-claim-dust" />
                    </View>
                ) : null}
            </View>
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The stale line's breath before the next block: this page stacks without a gap.
        stale: { marginBottom: spacing.md },
        // The bottom inset rides on the container inline, measured from the device.
        content: {
            paddingTop: spacing.lg,
        },
        // A line of its own on the rows' edge: a stale notice, the Ledger status.
        noteRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,

            marginBottom: spacing.md,
        },
        noteText: textStyles(colors).caption,
        claimText: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs,
        },
        claimName: textStyles(colors).rowTitle,
        claimAddress: {
            ...textStyles(colors).label,
        },
        // Shrinks before the glyph does: the hint stays inside the name column, beside its words.
        hintText: {
            ...textStyles(colors).label,
            flexShrink: 1,
        },
        dustText: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.status.warning,
            flexShrink: 1,
        },
        claimSide: {
            alignItems: 'flex-end',
            gap: spacing.xs,
        },
        claimAmount: {
            ...textStyles(colors).rowTitle,
            ...amountFigures,
            textAlign: 'right',
        },
        inlineHint: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        scroll: {
            flex: 1,
        },
        accountRow: {
            paddingTop: spacing.sm,
        },
        // The list's own line: how much is selected, and the one control that selects
        // every validator or none.
        selectionRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,

            // The command's own target height: the line is as tall whatever it offers.
            minHeight: componentSizes.touchTarget,
        },
        // Each half of the line gives way rather than pushing the other off: at a narrow
        // width or large text a label wraps beside its (?), which stays in place.
        selectionPart: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            flexShrink: 1,
        },
        selectionText: {
            ...textStyles(colors).caption,
            flexShrink: 1,
        },
        selectAllTarget: {
            minHeight: componentSizes.touchTarget,
            justifyContent: 'center',
        },
        selectAll: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        selectAllDisabled: {
            color: colors.text.tertiary,
        },
        footerStack: { gap: spacing.base },
        veiled: {
            opacity: 0,
        },
        quiet: {
            color: colors.text.tertiary,
        },
    })
);
