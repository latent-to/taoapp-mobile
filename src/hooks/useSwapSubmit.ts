import {
    recheckLockFigures,
    LOCK_READ_FAILED,
    LOCK_REVIEW_MOVED,
} from '@/src/lib/swap/source-locks';
import type { LedgerProgress, LedgerTransactionOrigin } from '@/src/types/ledger';
import { ReviewMovedError } from '@/src/types/ledger';
import { captureNetworkCacheScope, type NetworkCacheScope } from '@/src/lib/network-cache-scope';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { estimateFeeForMode } from '@/src/lib/swap/fee';
import { useLedgerTransaction } from './useLedgerTransaction';
/**
 * Signing and submitting a frozen swap.
 *
 * The trade comes from the snapshot and nowhere else, so what reaches the chain is what
 * was reviewed. The lifecycle belongs to this hook and to the pending-transaction
 * journal, not to whether a sheet happens to be on screen — closing the host mid-flight
 * does not abandon a transaction that is already in the air.
 */
import { useCallback, useContext, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { captureError } from '@/src/lib/sentry-utils';
import {
    executePreparedStakingTransaction,
    nodeRefused,
    stakingSettlement,
    type PreparedStakingStatus,
} from '@/src/lib/staking-executor';
import {
    AccountSettlingError,
    SignatureCheckFailedError,
    assertAccountCanSign,
    noteUnsettledVerdict,
    type TransactionSettlement,
    type TransactionValidity,
} from '@/src/lib/pending-transactions';
import { useExecutorDependencies } from '@/src/hooks/useExecutorDependencies';
import { isSignerDeclined, TransactionConfirmationError } from '@/src/lib/signer-declined';
import { parseSubtensorErrorFromMessage } from '@/src/lib/subtensor-dispatch-errors';
import { buildMethodsForPlan, combineMethods } from '@/src/hooks/useSwapFee';
import {
    encodeSwapSnapshot,
    relayTermsMatch,
    routedRelayTermsMatch,
    type SwapCallPlan,
} from '@/src/lib/swap/snapshot';
import { swapDeliveryFor } from '@/src/lib/swap/execution';
import {
    describeShieldOutcome,
    describeTransaction,
    relayRefusedSentence,
    shieldOutcomeWord,
    type TransactionStory,
    UNCONFIRMED_WORD,
    unconfirmedSentence,
} from '@/src/lib/transaction-copy';
import type { SwapSnapshot } from '@/src/lib/swap/types';
import { isInAppSource, type TransactionMethod } from '@/src/types/wallet';
import { holdBackgroundExecution } from '@/src/lib/background-hold';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import type { PendingRoute } from '@/src/lib/pending-transactions';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import { routedRefusalSentence, routedRefusalWord } from '@/src/lib/signing-route';
import {
    assertAccountFree,
    pendingRouteOf,
    routedSubmissionRefusal,
    type RoutedEnvelopeRequest,
    type RoutedPlan,
} from '@/src/lib/routed-signing';

export type SwapTxStatus = 'idle' | 'validating' | PreparedStakingStatus | 'failed';

/** Where a swap whose result is not known yet shows whether it went through. */
const SWAP_CHECK_PLACE = 'Activity';
/** Written the moment a hash exists, so a hard kill leaves something to resume from. */
export interface PendingSwapRecord {
    ledgerOrigin?: LedgerTransactionOrigin;
    scope?: NetworkCacheScope;
    extrinsicHash: string;
    /** Present for an encrypted swap: the courier, whose fate decides what to say. */
    wrapperHash?: string;
    /** Encrypted even where the courier is the relay's own extrinsic and its hash is not ours. */
    shielded?: boolean;
    /** The nonce the trade booked; a verdict reached later frees it. */
    bookedNonce?: number;
    signedValidity?: TransactionValidity;
    blockNumberAtSubmit: number;
    address: string;
    snapshot: SwapSnapshot;
    /** Signed through a route: the leaf signs (`address`), the target's view shows it. */
    route?: PendingRoute;
}

/**
 * A swap signed through a route: the plan reviewed beside the frozen snapshot, for the
 * very call it was made from. A plan with an envelope goes in the leaf's own shield;
 * without one it goes plain, as a routed signature does.
 */
export interface RoutedSwap {
    readonly plan: RoutedPlan;
    readonly intent: TransactionMethod;
    /** What the swap spends from the target's free TAO, from the calls it encodes. */
    readonly intentSpendRao: bigint;
    /** The envelope the plan was asked for; read again with it, or it reads as changed. */
    readonly envelope?: RoutedEnvelopeRequest;
    readonly labelOf: (account: PublicKeyHex) => string;
}

export interface UseSwapSubmitParams {
    onSuccess: () => void;
    /** Resolves once the entry is durable: a failed write stops the send. */
    onPending?: (record: PendingSwapRecord) => Promise<void>;
    /**
     * The chain gave a verdict on the trade recorded by `onPending`: it landed and ran,
     * it landed and was rejected, it provably did not run, or the relay refused it before
     * it left the device. The journal entry can go. Anything that only means we stopped
     * looking — a transport error, a timeout, an undetermined shield — is not a verdict
     * and is deliberately not reported here. Waited for: the entry is gone before the watch ends.
     * `settlement` is the verdict as Activity records it; absent only on a take-back of a
     * trade whose refusal was never announced.
     */
    onSettled?: (
        extrinsicHash: string,
        scope?: NetworkCacheScope,
        settlement?: TransactionSettlement
    ) => Promise<void>;
    /** The bytes of the trade written by `onPending` are leaving: its receipt starts here. */
    onSent?: (record: PendingSwapRecord) => void;
    /**
     * The relay account on the settings now, resolved by the controller. Not what signs —
     * the snapshot's relay does — but what that is checked against before anything is.
     */
    personalRelay: { walletId: string; address: string } | null;
    /**
     * The signature found the account still waiting for its last transaction (a booking, an
     * entry of its own or for it, a routed signature under way): no error — the form holds its
     * slider shut until the account is read free again.
     */
    onAccountHeld?: (held: { blocks: number | null; address: string | null }) => void;
    /**
     * What the swap was reviewed on moved on chain before anything was signed — the relay, the
     * fee, a nonce: the form drops its review and freezes the trade again. No error is said;
     * the same move met twice in a row is said after all.
     */
    onReviewMoved?: () => void;
    /** Invalidate source figures before dropping a review whose fresh plan moved. */
    onLockFiguresMoved?: () => void;
}

/** The way the swap goes: the snapshot's mode, or through a route its plan's envelope. */
function mevModeOf(snapshot: SwapSnapshot, routed: RoutedSwap | undefined) {
    return routed ? (routed.plan.envelope?.kind ?? 'off') : snapshot.mevMode;
}

export function useSwapSubmit({
    onSuccess,
    onPending,
    onSettled,
    onSent,
    personalRelay,
    onAccountHeld,
    onReviewMoved,
    onLockFiguresMoved,
}: UseSwapSubmitParams) {
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { profile } = useNetwork();
    const dependencies = useExecutorDependencies();
    const ledger = useLedgerTransaction();
    const { holdRoute, signRoute } = useAccountSigning();
    const signingProfile = getTransactionSigningProfile(wallet?.activeWallet);
    const { beginTransaction, updateTransaction, finishTransaction } = useTransactionActivity();
    const { refresh: refreshPortfolio } = usePortfolio();

    const [status, setStatus] = useState<SwapTxStatus>('idle');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // The last move the form was sent to read again for; a second in a row is said.
    const lastMove = useRef<string | null>(null);
    /** The slider's word for `error`: one short line; the sentence is the notice's. */
    const [errorWord, setErrorWord] = useState<string | null>(null);
    /**
     * Whether the failure on screen cost the user a fee.
     *
     * Only true for a wrapper that landed without its trade — and in personal mode that fee
     * left the relay account, so the trading balance shows nothing. That is exactly when
     * the message needs somewhere to explain itself.
     */
    const [feeWasSpent, setFeeWasSpent] = useState(false);
    /**
     * How loudly to say it.
     *
     * An encrypted swap that did not happen is not a disaster: the amount is untouched and
     * the answer is "try again". Painting it the same red as a rejected trade or a lost
     * session tells the user their money is in trouble when it is not.
     */
    const [errorTone, setErrorTone] = useState<'error' | 'warning'>('error');
    /**
     * The trade left the device and we never learned what became of it.
     *
     * The control stays shut while this stands. Re-arming it over the same frozen review
     * would let a second slide sign the same trade while the first is still in the air; the
     * only safe next step is for the user to change something, which refreezes the review
     * and clears this along with the message.
     */
    const [unresolved, setUnresolved] = useState(false);
    const txIdRef = useRef(0);
    // A swap signed through a route: its leaf's progress, and a way to stop it.
    const routedSigning = useRef<AbortController | null>(null);
    const [leafProgress, setLeafProgress] = useState<LedgerProgress | null>(null);

    const isInAppWallet = wallet?.activeWallet != null && isInAppSource(wallet.activeWallet.source);

    const reset = useCallback(() => {
        // The form disowns the submission it was showing: a flight already in the air
        // carries on — the registry keeps following it — but its late status changes
        // must not repaint a form that has moved on to another account or trade.
        ledger.cancel();
        routedSigning.current?.abort();
        txIdRef.current += 1;
        setStatus('idle');
        setIsSubmitting(false);
        setError(null);
        setErrorWord(null);
        setFeeWasSpent(false);
        setErrorTone('error');
        setUnresolved(false);
    }, []);

    const dropOutcome = useCallback(() => {
        setFeeWasSpent(false);
        setErrorTone('error');
        setError(previous => (previous === null ? previous : null));
        setErrorWord(previous => (previous === null ? previous : null));
        setStatus(previous => (previous === 'failed' ? 'idle' : previous));
    }, []);
    const unresolvedNow = useRef(unresolved);
    unresolvedNow.current = unresolved;
    /**
     * Drops a failure that belongs to a trade the form has since moved on from.
     *
     * Deliberately narrower than `reset`: it leaves an in-flight submission alone, because
     * a transaction already in the air is not cancelled by the user typing — and an outcome
     * not known yet, which keeps the control shut with its words until its review goes.
     */
    const dropError = useCallback(() => {
        if (!unresolvedNow.current) dropOutcome();
    }, [dropOutcome]);
    const clearError = useCallback(() => {
        dropOutcome();
        setUnresolved(false);
    }, [dropOutcome]);

    /**
     * Sends the form to read again for a move under its review, once: true when it went (the
     * caller says nothing), false the second time in a row (the caller says it).
     */
    const readAgain = useCallback(
        (move: string, snapshot: SwapSnapshot) => {
            // The same move on the same trade (account, amount): a refreeze in between is the
            // re-read itself, not another review.
            const key = `${move}|${snapshot.address}|${snapshot.actualTotalRao}`;
            if (lastMove.current === key || !onReviewMoved) {
                lastMove.current = null;
                return false;
            }
            lastMove.current = key;
            setStatus('idle');
            onReviewMoved();
            return true;
        },
        [onReviewMoved]
    );

    const submit = useCallback(
        /** `story`: what the trade is, for every word said about it while it is in the air. */
        async (
            snapshot: SwapSnapshot,
            calls: readonly SwapCallPlan[],
            story: TransactionStory,
            routed?: RoutedSwap
        ) => {
            if (!subtensor || !dependencies || !wallet?.address || calls.length === 0) return;

            if (
                (snapshot.signingProfile ?? 'standard') !== signingProfile ||
                (snapshot.walletId !== undefined && snapshot.walletId !== wallet.activeWallet?.id)
            ) {
                setError('The signing account changed. Review again.');
                setErrorWord('Review again');
                return;
            }
            const reviewedMethod = combineMethods(buildMethodsForPlan(calls, subtensor), subtensor);
            // What a routed swap asks of its route, read again with it right before signing.
            const routedRequest = routed
                ? {
                      target: snapshot.address,
                      intent: routed.intent,
                      preference: null,
                      intentSpendRao: routed.intentSpendRao,
                      chosen: routed.plan.route.hops,
                      ...(routed.envelope ? { envelope: routed.envelope } : {}),
                  }
                : null;
            const checkSourceLocks = async () => {
                let matches: boolean;
                try {
                    matches = await recheckLockFigures(snapshot, subtensor);
                } catch {
                    throw new SignatureCheckFailedError(
                        LOCK_READ_FAILED.sentence,
                        LOCK_READ_FAILED.word
                    );
                }
                if (!matches) {
                    onLockFiguresMoved?.();
                    throw new ReviewMovedError('state', LOCK_REVIEW_MOVED);
                }
            };
            const checkLedgerReview = async () => {
                await checkSourceLocks();
                if (!reviewedMethod) throw new Error('Nothing to submit');
                const fee = await estimateFeeForMode(subtensor, {
                    address: snapshot.address,
                    method: reviewedMethod,
                    mode: snapshot.mevMode,
                    relay: snapshot.relay,
                    profile: 'ledger',
                    wrapperAddress: snapshot.personalRelay?.address,
                });
                if (!fee || snapshot.feeRao === null || fee.totalRao > snapshot.feeRao)
                    throw new ReviewMovedError(
                        'fee',
                        'The network fee changed. Review and approve again.'
                    );
            };
            let request: ReturnType<typeof ledger.begin>;
            const txId = ++txIdRef.current;
            // Claimed before the first signature: switching apps mid-hand-off (to a
            // wallet, to anything) must not suspend the JS between signing and the
            // journal write. Released with the verdict; iOS caps it regardless.
            let releaseBackgroundHold: (() => void) | undefined;
            let activityToken: ReturnType<typeof beginTransaction> | undefined;
            const isActive = () =>
                txIdRef.current === txId && (!request || request.tracking.isVisible());

            setError(null);
            setErrorWord(null);
            setFeeWasSpent(false);
            setErrorTone('error');
            setUnresolved(false);
            setStatus('validating');
            setIsSubmitting(true);

            // The point of no return: once the signed bytes have been handed to the node or
            // the relay, the trade may already be in flight, and a failure after that is a
            // failure to *confirm*. The session errors below include plain timeouts, so
            // retrying past this point would sign and broadcast the same trade twice.
            // Set by the executor's own hand-off signal, fired just before the bytes go:
            // not on `onSubmitted`, which a submit that times out after the node accepted
            // never reaches, and not on a status, which the shield announces while it is
            // still holding the envelope — a connection lost there sent nothing.
            let handedOff = false;

            const execute = async () => {
                await checkSourceLocks();
                const address = wallet.address!;
                // Structural, not cosmetic: whatever the screen did or failed to do, a
                // reviewed trade is never signed by an account other than the one it was
                // reviewed for. Checked on the address that will actually sign.
                if (address !== snapshot.address) {
                    setError('This swap was reviewed for a different account. Review it again.');
                    setErrorWord('Review again');
                    setStatus('failed');
                    return;
                }
                // Same rule for who carries it. The review refreezes by itself when the relay
                // or the relay account changes, but a slide can land in between: then the
                // trade on screen is not the one about to be signed. Nothing is signed, and
                // the new review arrives with a slide of its own. Returned, not thrown: nothing
                // failed, the trade only waits for its new review.
                const carriedAsReviewed = routed
                    ? routedRelayTermsMatch(snapshot, routed.plan.envelope, { personalRelay })
                    : relayTermsMatch(snapshot, { relay: profile.relay, personalRelay });
                if (!carriedAsReviewed) {
                    if (readAgain('relay', snapshot)) return;
                    setError('The relay changed after this swap was reviewed. Review it again.');
                    setErrorWord('Review again');
                    setStatus('failed');
                    return;
                }
                // An encrypted trade from this account — or from the relay account that is
                // about to sign an envelope — may still hold the nonce this one would be
                // given. Checked on the chain, right before anything is built.
                const chain = {
                    accountNonce: subtensor.getAccountNonce,
                    headBlockNumber: subtensor.getBlockNumber,
                };
                // Through a route the leaf signs, and the route's hold checks it.
                if (!request && !routed) await assertAccountCanSign(address, chain);
                // The relay account signs its wrapper on its own nonce: checked unless it is the
                // trade's own signer — the account, or a route's leaf.
                if (
                    (routed
                        ? routed.plan.envelope?.kind === 'personal'
                        : snapshot.mevMode === 'personal') &&
                    snapshot.personalRelay &&
                    snapshot.personalRelay.address !== (routed ? routed.plan.leaf.address : address)
                ) {
                    await assertAccountCanSign(snapshot.personalRelay.address, chain, 'relay');
                }
                const envelope = routed?.plan.envelope ?? null;
                if (
                    envelope?.kind === 'personal' &&
                    envelope.signer !== snapshot.personalRelay?.address
                ) {
                    if (readAgain('relay', snapshot)) return;
                    setError('The relay changed after this swap was reviewed. Review it again.');
                    setErrorWord('Review again');
                    setStatus('failed');
                    return;
                }
                // A trade of this account (or of the relay that pays beside it) whose outcome is
                // not known yet holds it: the next one waits for the chain's answer. Asked before
                // the route's hold, which would otherwise count this signature as under way.
                await assertAccountFree(
                    {
                        targets: [
                            address,
                            ...((routed
                                ? routed.plan.envelope?.kind === 'personal'
                                : snapshot.mevMode === 'personal') &&
                            snapshot.personalRelay &&
                            snapshot.personalRelay.address !==
                                (routed ? routed.plan.leaf.address : address)
                                ? [snapshot.personalRelay.address]
                                : []),
                        ],
                        leaf: routed ? routed.plan.leaf.address : null,
                    },
                    chain
                );
                // A routed swap's shield: the leaf signs its route's own call.
                const signer = routed ? routed.plan.leaf.address : address;
                const method = routed ? routed.plan.route.stages[0].method : reviewedMethod;
                if (!method) throw new Error('Nothing to submit');

                // The mode is read off the snapshot and nowhere else: what executes is what
                // the review screen stated — through a route, the envelope its plan priced.
                const mode = envelope ? envelope.kind : snapshot.mevMode;
                // Ledger's owner checks the fee after payload preparation, before signing.

                // Recorded before submission: resuming after a restart has to know which
                // block to start looking from, and the head will have moved on by then.
                // A fallback only. The head is read again at the moment the node accepts
                // the extrinsic, because signing can take minutes on a connected wallet
                // and a window measured before that starts too early: the resume scan
                // then looks at blocks the trade could not be in, and an encrypted swap,
                // whose era is a handful of blocks, reads as one that never happened.
                const blockBeforeSigning = (await subtensor.getBlockInfo()).blockNumber;

                // The hash the journal was given, so the verdict below can take it back.
                let submittedHash: string | null = null;
                // ...and the write itself, because it waits on an RPC. A take-back issued
                // while that is still in flight could land first and be overtaken,
                // leaving a record of a trade that was never sent.
                let journalWrite: Promise<unknown> = Promise.resolve();
                // The network the trade is written on: a switch since does not move its entry.
                const scope = captureNetworkCacheScope();
                // The entry on its way out with the bytes, whose receipt starts at the hand-off.
                let written: PendingSwapRecord | null = null;
                const settle = (hash: string, settlement?: TransactionSettlement) => {
                    if (request) return request.settle(settlement);
                    return journalWrite
                        .then(() => onSettled?.(hash, scope, settlement))
                        .catch(error => {
                            console.warn('[Swap] could not clear the journal entry:', error);
                        });
                };

                const hold =
                    routed && routedRequest ? await holdRoute(routedRequest, routed.plan) : null;
                if (hold && !hold.ok) {
                    if (hold.refusal.kind === 'in-flight') {
                        setStatus('idle');
                        onAccountHeld?.({ blocks: null, address });
                        return;
                    }
                    setError(routedRefusalSentence(hold.refusal, routed!.labelOf, hold.routes));
                    setErrorWord(routedRefusalWord(hold.refusal, routed!.labelOf, hold.routes));
                    setStatus('failed');
                    return;
                }
                const route = routed ? pendingRouteOf(hold?.ok ? hold.plan : routed.plan) : null;
                let outcome: Awaited<ReturnType<typeof executePreparedStakingTransaction>>;
                // The route stays held through both signatures and the verdict.
                try {
                    outcome = await executePreparedStakingTransaction(
                        {
                            address: signer,
                            method,
                            mode,
                            // Fixed with the review: from the first signature on, the trade goes
                            // by the courier that was reviewed, whatever the settings do next.
                            relay: routed ? null : snapshot.relay,
                            personalRelay:
                                routed && envelope?.kind !== 'personal'
                                    ? null
                                    : snapshot.personalRelay,
                            // In-app keys sign in milliseconds; a Ledger cannot make the
                            // shield's one-block window twice, so no silent retries. A route's
                            // shield is signed only by an in-app leaf.
                            localWrapperSigner: routed ? true : isInAppWallet,
                            signingProfile: routed ? 'standard' : signingProfile,
                            ledger: request,
                            story,
                            ...(routed && hold?.ok
                                ? {
                                      leaf: {
                                          walletId: hold.plan.leaf.id,
                                          target: snapshot.address,
                                          methodHex: hold.plan.stageHex[0],
                                          genesisHash: hold.plan.genesisHash,
                                          specVersion: hold.plan.specVersion,
                                          layers: hold.plan.route.stages[0].layers,
                                      },
                                  }
                                : {}),
                            onHandedOff: () => {
                                handedOff = true;
                                if (written) onSent?.(written);
                            },
                            onStatus: next => {
                                updateTransaction(activityToken!, { step: next });
                                if (isActive()) setStatus(next);
                            },
                            onRejected: record => {
                                if (!request) void settle(record.extrinsicHash);
                            },
                            onBeforeSubmit: async record => {
                                submittedHash = record.extrinsicHash;
                                // The hash on the activity is what stops a foreground resume
                                // pass from putting a second watcher on this very trade.
                                updateTransaction(activityToken!, {
                                    extrinsicHash: record.extrinsicHash,
                                });
                                const entry: PendingSwapRecord = {
                                    ...(request
                                        ? {
                                              scope: request.tracking.scope,
                                              ledgerOrigin: request.tracking.origin,
                                          }
                                        : { scope }),
                                    extrinsicHash: record.extrinsicHash,
                                    wrapperHash: record.wrapperHash,
                                    shielded: record.shielded,
                                    signedValidity: record.signedValidity,
                                    bookedNonce: record.bookedNonce,
                                    blockNumberAtSubmit: record.blockNumberAtSubmit,
                                    address: signer,
                                    snapshot,
                                    ...(route ? { route } : {}),
                                };
                                written = entry;
                                const write = journalWrite.then(() => onPending?.(entry));
                                // The chain heals so later links (the accepted-time rewrite,
                                // the verdict's take-back) still run; the failure itself is
                                // this caller's to raise — an unwritten journal stops the send.
                                journalWrite = write.catch(() => undefined);
                                await write;
                            },
                            onSubmitted: record => {
                                submittedHash = record.extrinsicHash;
                                updateTransaction(activityToken!, {
                                    extrinsicHash: record.extrinsicHash,
                                });
                                if (request) return;
                                const write = (blockNumberAtSubmit: number) =>
                                    onPending?.({
                                        scope,
                                        extrinsicHash: record.extrinsicHash,
                                        wrapperHash: record.wrapperHash,
                                        shielded: record.shielded,
                                        signedValidity: record.signedValidity,
                                        bookedNonce: record.bookedNonce,
                                        blockNumberAtSubmit,
                                        address: signer,
                                        snapshot,
                                        ...(route ? { route } : {}),
                                    });
                                journalWrite =
                                    record.blockNumberAtSubmit !== undefined
                                        ? Promise.resolve()
                                              .then(() => write(record.blockNumberAtSubmit!))
                                              .catch(() => undefined)
                                        : subtensor
                                              .getBlockInfo()
                                              .then(({ blockNumber }) => write(blockNumber))
                                              // The entry matters more than the precision of its
                                              // starting block: an unwritable journal is a trade with
                                              // no trace at all.
                                              .catch(() => write(blockBeforeSigning))
                                              // Even the fallback write can fail; the chain must not
                                              // stay poisoned or the verdict's settle never runs.
                                              .catch(() => undefined);
                                void journalWrite;
                            },
                        },
                        dependencies
                    );
                } finally {
                    if (hold?.ok) hold.release();
                }

                // Settle the journal before asking whether the form is still on screen: the
                // entry outlives the sheet, so its cleanup must not depend on the sheet.
                // Only a verdict closes it. A trade that landed and reverted is one — left
                // in place, it would be found again on the next launch and announced a second
                // time. "Undetermined" is not: nothing was seen, so the entry stays and the
                // resume pass chases it.
                const settlement = stakingSettlement(outcome, story.kind);
                if (submittedHash !== null && settlement !== null) {
                    await settle(submittedHash, settlement);
                } else if (
                    !request &&
                    handedOff &&
                    !(outcome.status === 'failed' && outcome.refused === true)
                ) {
                    // Nobody is watching it any more: the journal asks the chain from here.
                    noteUnsettledVerdict();
                }

                if (!isActive()) return;
                if (outcome.status === 'included') {
                    // Back to where it started, because that is what the form does: the
                    // trade is over and the fields are cleared. A "confirmed" status that
                    // nothing clears would leave the slider reading "Swapping…" on a host that
                    // stays mounted — the Lite page — and the next trade could not be
                    // signed at all. Success has already been said by the monitor's toast.
                    setStatus('idle');
                    lastMove.current = null;
                    onSuccess();
                } else if (outcome.status === 'failed') {
                    setStatus('failed');
                    // The chain saw it and refused it: said already, and signing again is
                    // an ordinary retry. Anything else is our failure to confirm, and past
                    // the hand-off the bytes are out there — a second slide would sign the
                    // same trade while the first may still be landing.
                    if (outcome.refused === true) {
                        // The relay said no before anything was sent. Retrying is right,
                        // and the toast that said so may already be gone.
                        setError(relayRefusedSentence('swap'));
                        setErrorWord('Relay declined');
                    } else if (outcome.landed !== true && handedOff) {
                        setError(unconfirmedSentence(SWAP_CHECK_PLACE));
                        setErrorWord(UNCONFIRMED_WORD);
                        setErrorTone('warning');
                        setUnresolved(true);
                    }
                } else if (outcome.status === 'shield_missed') {
                    // The trade did not run. Which way it did not run decides whether a fee
                    // was spent, and that is the part the user cannot work out alone.
                    setStatus('failed');
                    setError(describeShieldOutcome(outcome.outcome, 'swap'));
                    setErrorWord(shieldOutcomeWord(outcome.outcome));
                    // Nothing was lost but time: the amount is untouched and a retry is the
                    // whole remedy. Red is for a trade that went wrong with the money in it.
                    setErrorTone('warning');
                    // Only when a fee is known to have been spent. An undetermined outcome
                    // has nothing to explain, and pointing at an explanation of who paid
                    // would imply somebody did.
                    setFeeWasSpent(outcome.outcome.status === 'wrapper_landed_trade_did_not');
                    // "Undetermined" past the hand-off is not a verdict: the trade may be
                    // landing. The other two shield outcomes are, and a retry is right.
                    if (outcome.outcome.status === 'undetermined' && handedOff) {
                        setUnresolved(true);
                    }
                } else {
                    // Timeout: the trade was handed to the node or the relay and we
                    // stopped waiting. Going quietly idle would put the armed slider back under
                    // the same frozen review, and a second slide could sign the same trade
                    // again while the first is still in the air. It is said, and the
                    // review is taken down so nothing can be signed without a fresh one.
                    setStatus('failed');
                    setError(unconfirmedSentence(SWAP_CHECK_PLACE));
                    setErrorWord(UNCONFIRMED_WORD);
                    setErrorTone('warning');
                    setUnresolved(true);
                }
            };

            const summary = {
                operation: snapshot.operation,
                sourceLabel: story.from,
                destLabel: story.to,
                amountRao: snapshot.actualTotalRao.toString(),
                amountUnit: story.amount?.unit,
                outputRao: snapshot.outputRao?.toString() ?? null,
            };

            /**
             * A swap through a route that goes plain — one that waits for approvals or a delay,
             * or one its leaf cannot shield: signed by the leaf as every routed signature is,
             * its verdict read from the route's own layers. Opening an operation or announcing
             * the call is not the swap: it is said as waiting, and the form starts over.
             */
            const executeRoutedPlain = async () => {
                if (!routed || !routedRequest) return;
                if (wallet.address !== snapshot.address) {
                    setError('This swap was reviewed for a different account. Review it again.');
                    setErrorWord('Review again');
                    setStatus('failed');
                    return;
                }
                // No relay carries a plain routed swap: its route is read again instead.
                await assertAccountFree(
                    { targets: [snapshot.address], leaf: routed.plan.leaf.address },
                    {
                        accountNonce: subtensor.getAccountNonce,
                        headBlockNumber: subtensor.getBlockNumber,
                    }
                );
                await checkSourceLocks();
                const own = new AbortController();
                routedSigning.current = own;
                let outcome: Awaited<ReturnType<typeof signRoute>>;
                try {
                    outcome = await signRoute({
                        request: routedRequest,
                        reviewed: routed.plan,
                        journal: { kind: 'swap', summary },
                        story,
                        // The leaf's own device, when a Ledger signs: its steps, and a way out.
                        signing: { signal: own.signal, onProgress: setLeafProgress },
                        onStatus: next => {
                            if (isActive()) setStatus(next);
                        },
                    });
                } finally {
                    routedSigning.current = null;
                    setLeafProgress(null);
                }
                if (!isActive()) return;
                if (outcome.status === 'refused') {
                    if (outcome.result.refusal.kind === 'in-flight') {
                        setStatus('idle');
                        onAccountHeld?.({ blocks: null, address: snapshot.address });
                        return;
                    }
                    setError(
                        routedRefusalSentence(
                            outcome.result.refusal,
                            routed.labelOf,
                            outcome.result.routes
                        )
                    );
                    setErrorWord(
                        routedRefusalWord(
                            outcome.result.refusal,
                            routed.labelOf,
                            outcome.result.routes
                        )
                    );
                    setStatus('failed');
                    return;
                }
                if (outcome.status === 'success' || outcome.status === 'waiting') {
                    setStatus('idle');
                    lastMove.current = null;
                    onSuccess();
                    return;
                }
                setStatus('failed');
                if (outcome.status === 'failed' && outcome.landed === true) {
                    setError(outcome.message);
                    setErrorWord('Swap failed');
                    return;
                }
                // Out of our hands without an answer: a second slide could sign it again.
                setError(unconfirmedSentence(SWAP_CHECK_PLACE));
                setErrorWord(UNCONFIRMED_WORD);
                setErrorTone('warning');
                setUnresolved(true);
            };

            try {
                if (routed && !routed.plan.envelope) {
                    await executeRoutedPlain();
                    return;
                }
                // A routed shield is signed by its in-app leaf, never by a Ledger in view.
                request = routed
                    ? undefined
                    : ledger.begin(wallet.activeWallet?.id, checkLedgerReview, {
                          kind: 'swap',
                          snapshot: encodeSwapSnapshot(snapshot),
                          summary,
                      });
                releaseBackgroundHold = holdBackgroundExecution('swap-submit');
                activityToken = beginTransaction('swap', snapshot.address, {
                    ...(request ? { tracking: request.tracking } : {}),
                    summary: describeTransaction(story),
                    delivery: swapDeliveryFor(mevModeOf(snapshot, routed)),
                    snapshot,
                });
                request?.attachActivity(activityToken);
                await execute();
            } catch (thrown) {
                // The bytes are out and the answer is lost: the journal asks the chain from here.
                if (!request && handedOff && !nodeRefused(thrown)) noteUnsettledVerdict();
                if (isActive()) handleError(thrown);
            } finally {
                request?.finish();
                releaseBackgroundHold?.();
                if (activityToken !== undefined) finishTransaction(activityToken);
                if (isActive()) setIsSubmitting(false);
                // Whatever came of it — ran, refused, never opened, or unknown — the
                // account is read again from the chain, so the balance and stake on
                // screen are the ones the outcome left behind.
                if (isActive()) void refreshPortfolio();
            }

            function handleError(thrown: unknown) {
                if (thrown instanceof ReviewMovedError && readAgain(thrown.moved, snapshot)) return;
                // Nothing could be checked, nothing was signed: sliding again asks again.
                if (thrown instanceof SignatureCheckFailedError) {
                    setStatus('failed');
                    setError(thrown.message);
                    setErrorWord(thrown.word);
                    setErrorTone('warning');
                    return;
                }
                if (thrown instanceof AccountSettlingError) {
                    setStatus('idle');
                    onAccountHeld?.({ blocks: thrown.blocks, address: thrown.address });
                    return;
                }
                setStatus('failed');
                const message = (thrown as Error)?.message || String(thrown);
                // Through a route the leaf signed: its key decides what a decline looks like.
                const cancelled = isSignerDeclined(
                    thrown,
                    routed ? isInAppSource(routed.plan.leaf.source) : isInAppWallet
                );

                // A decline is the person's word, not an error: it must not
                // reach the console (production ships console logs to Sentry).
                if (!cancelled) console.error('[Swap] Transaction error:', thrown);

                if (!cancelled) {
                    captureError(thrown, 'transaction', snapshot.operation, {
                        subtensor_error: parseSubtensorErrorFromMessage(message) ?? undefined,
                        wallet_type: isInAppWallet ? 'in_app' : 'ledger',
                        crypto_type: wallet?.activeWallet?.cryptoType,
                        source_netuid:
                            snapshot.source.kind === 'netuid' ? snapshot.source.netuid : null,
                        destination_netuid:
                            snapshot.dest.kind === 'netuid' ? snapshot.dest.netuid : null,
                        mev_mode: snapshot.mevMode,
                        amount_rao: snapshot.amountRao.toString(),
                        fee_rao: snapshot.feeRao?.toString(),
                        allow_partial: snapshot.allowPartial,
                        full_exit: snapshot.fullExit,
                        handed_off: handedOff,
                    });
                }

                if (cancelled) {
                    // A lockout-declined confirmation is not the person
                    // saying no — say what actually stopped it.
                    const declineBody =
                        thrown instanceof TransactionConfirmationError
                            ? thrown.message
                            : 'You declined the transaction.';
                    Alert.alert('Transaction Cancelled', declineBody, [
                        { text: 'OK', onPress: () => setStatus('idle') },
                    ]);
                    return;
                }

                setError(
                    (routed ? routedSubmissionRefusal(thrown)?.sentence : null) ??
                        parseSubtensorErrorFromMessage(message) ??
                        message
                );
                setErrorWord('Swap failed');
                // Past the hand-off the signed bytes are with the node or the relay, and
                // what went wrong here is our failure to *confirm*. Sliding again would
                // sign a second copy of a trade that may be landing. A node that answered no
                // holds nothing: the entry went with its answer, and a retry is right.
                if (handedOff && (request || !nodeRefused(thrown))) setUnresolved(true);
            }
        },
        [
            subtensor,
            wallet,
            // The live relay, read at submit time, is only held against the snapshot's: a
            // Testnet relay applied or cleared after the review stops the slide rather than
            // being signed against.
            profile,
            isInAppWallet,
            beginTransaction,
            updateTransaction,
            finishTransaction,
            refreshPortfolio,
            dependencies,
            onSuccess,
            onPending,
            onSettled,
            onSent,
            personalRelay,
            onAccountHeld,
            onLockFiguresMoved,
            readAgain,
            holdRoute,
            signRoute,
        ]
    );

    // Leaving the page cancels a Ledger waiting on its device, the account's or a route's leaf.
    const cancelLedger = useCallback(() => {
        ledger.cancel();
        routedSigning.current?.abort();
    }, [ledger.cancel]);

    return {
        cancelLedger,
        /** A routed swap's Ledger leaf, while it signs on its device. */
        leafProgress,
        ledgerProgress: ledger.progress,
        status,
        isSubmitting,
        error,
        errorWord,
        errorTone,
        unresolved,
        feeWasSpent,
        submit,
        reset,
        clearError,
        dropError,
    };
}
