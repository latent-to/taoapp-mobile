import type { TransactionValidity } from '@/src/lib/pending-transactions';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { useLedgerTransaction } from './useLedgerTransaction';
/**
 * Signing and sending a basket buy, and keeping its trace.
 *
 * Carried exactly as a swap is (`executePreparedStakingTransaction`, always behind the MEV
 * shield: every leg of the buy trades at `max_price()`), journalled the moment the node
 * accepts it, and settled only on a verdict. A buy whose fate is unknown keeps its journal
 * entry, and a new buy from the same sheet is refused while that entry stands — the first
 * may still be landing.
 */
import { useCallback, useContext, useRef, useState } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { useExecutorDependencies } from '@/src/hooks/useExecutorDependencies';
import {
    basketBuyResult,
    basketCoverage,
    buildStakeIntoBasketMethod,
    buyAdmission,
    buyMinimumRao,
    buyMaximumForMode,
    coverageDropped,
    type BasketCoverage,
} from '@/src/lib/basket-buy';
import { estimateFeeForMode } from '@/src/lib/swap/fee';
import {
    basketBuyOutcome,
    basketBuySettlement,
    BUY_UNRESOLVED_MESSAGE,
    type BasketBuyOutcome,
} from '@/src/lib/basket-buy-outcome';
import { swapDeliveryFor } from '@/src/lib/swap/execution';
import {
    assertAccountCanSign,
    noteUnsettledVerdict,
    readPendingTransactions,
    type PendingTransaction,
    type TransactionSettlement,
} from '@/src/lib/pending-transactions';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import { assertAccountFree } from '@/src/lib/routed-signing';
import { captureError } from '@/src/lib/sentry-utils';
import {
    executePreparedStakingTransaction,
    nodeRefused,
    stakingSettlement,
    type PreparedStakingStatus,
} from '@/src/lib/staking-executor';
import type { SwapMevMode } from '@/src/lib/swap/mev-mode';
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import { describeTransaction, type TransactionStory } from '@/src/lib/transaction-copy';
import { isInAppSource } from '@/src/types/wallet';
import { holdBackgroundExecution } from '@/src/lib/background-hold';

/** What was reviewed: the buy is sent exactly as this, or not at all. */
export interface BasketBuyReview {
    readonly address: string;
    readonly signingProfile?: 'standard' | 'ledger';
    readonly walletId?: string;
    readonly hotkey: string;
    readonly amountRao: bigint;
    readonly reviewedFeeRao?: bigint;
    /** The share of the buy shown as coming back ("You get"): checked again before signing. */
    readonly coverage: BasketCoverage;
    /** Never `off`: a basket buy is not sent without the shield. */
    readonly mode: Exclude<SwapMevMode, 'off'>;
    readonly relay: TaoNetworkRelay | null;
    readonly personalRelay: { walletId: string; address: string } | null;
    readonly story: TransactionStory;
}

export class BasketBuyConditionsChangedError extends Error {
    constructor() {
        super('The basket, balance or fee changed. Check the amount and buy again.');
        this.name = 'BasketBuyConditionsChangedError';
    }
}

export function useBasketBuySubmit() {
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const dependencies = useExecutorDependencies();
    const ledger = useLedgerTransaction();
    const signingProfile = getTransactionSigningProfile(wallet?.activeWallet);
    const { record, remove, settle: settleEntry, notifyHandedOff } = usePendingTransactions();
    const { beginTransaction, updateTransaction, finishTransaction } = useTransactionActivity();
    const { refresh: refreshPortfolio } = usePortfolio();
    const [status, setStatus] = useState<PreparedStakingStatus | 'idle'>('idle');
    /** The journal entry of a buy whose fate is not known; none signs over it. */
    const unresolvedId = useRef<string | null>(null);
    const inAppSigner = wallet?.activeWallet != null && isInAppSource(wallet.activeWallet.source);

    /** Whether an earlier buy from this sheet is still unsettled in the journal. */
    const stillUnresolved = useCallback(async () => {
        const id = unresolvedId.current;
        if (id === null) return false;
        const entries = await readPendingTransactions();
        if (entries.some(entry => entry.id === id)) return true;
        unresolvedId.current = null;
        return false;
    }, []);

    const submit = useCallback(
        async (review: BasketBuyReview, isCurrent?: () => boolean): Promise<BasketBuyOutcome> => {
            const assertCurrent = () => {
                if (isCurrent && !isCurrent()) throw new BasketBuyConditionsChangedError();
            };
            assertCurrent();
            if (!subtensor || !dependencies || !wallet?.address) {
                throw new Error('The wallet is not ready to sign.');
            }
            if (
                wallet.address !== review.address ||
                (review.signingProfile ?? 'standard') !== signingProfile ||
                (review.walletId !== undefined && review.walletId !== wallet.activeWallet?.id)
            ) {
                throw new Error('This buy was reviewed for a different account. Review it again.');
            }
            const method = buildStakeIntoBasketMethod(review.hotkey, review.amountRao);
            const checkReview = async () => {
                assertCurrent();
                const [check, balances, existentialDepositRao, minimum, fee] = await Promise.all([
                    subtensor.getBasketBuyCheck(review.address, review.hotkey),
                    subtensor.getAccountBalancesRaoStrict(review.address),
                    subtensor.getExistentialDepositRao(),
                    subtensor.getMinStakeRao(),
                    estimateFeeForMode(subtensor, {
                        address: review.address,
                        method,
                        mode: review.mode,
                        relay: review.relay,
                        profile: signingProfile,
                        wrapperAddress: review.personalRelay?.address,
                    }),
                ]);
                assertCurrent();
                if (
                    !fee ||
                    (signingProfile === 'ledger' &&
                        (review.reviewedFeeRao === undefined ||
                            fee.totalRao > review.reviewedFeeRao))
                )
                    throw new BasketBuyConditionsChangedError();
                if (
                    existentialDepositRao === null ||
                    minimum === null ||
                    buyAdmission({
                        check,
                        amountRao: review.amountRao,
                        minimumRao: buyMinimumRao(minimum, check.summary.holdings, check.queue),
                        maximumRao: buyMaximumForMode({
                            balances,
                            existentialDepositRao,
                            fee,
                            mode: review.mode,
                        }),
                    }).block !== null ||
                    coverageDropped(review.coverage, basketCoverage(check.summary))
                )
                    throw new BasketBuyConditionsChangedError();
            };
            const request = ledger.begin(wallet.activeWallet?.id, checkReview, {
                kind: 'basket',
                summary: {
                    operation: 'basket',
                    sourceLabel: review.story.from,
                    destLabel: review.story.to,
                    amountRao: review.amountRao.toString(),
                    amountUnit: review.story.amount?.unit,
                    outputRao: null,
                },
            });
            try {
                // Ledger's owner checks the same review immediately before device signing.
                if (!request) await checkReview();
                if (await stillUnresolved()) {
                    return { status: 'unknown', message: BUY_UNRESOLVED_MESSAGE };
                }
                const chain = {
                    accountNonce: subtensor.getAccountNonce,
                    headBlockNumber: subtensor.getBlockNumber,
                };
                if (!request) await assertAccountCanSign(review.address, chain);
                if (review.mode === 'personal' && review.personalRelay) {
                    await assertAccountCanSign(review.personalRelay.address, chain, 'relay');
                }
                // A transaction of this account or its relay whose outcome is not known yet
                // holds it: the next one waits for the chain's answer.
                await assertAccountFree(
                    {
                        targets: [
                            review.address,
                            ...(review.mode === 'personal' &&
                            review.personalRelay &&
                            review.personalRelay.address !== review.address
                                ? [review.personalRelay.address]
                                : []),
                        ],
                        leaf: null,
                    },
                    chain
                );

                // Read before anything is held: a failed read leaves no hold and no open activity.
                const blockBeforeSigning = (await subtensor.getBlockInfo()).blockNumber;
                assertCurrent();
                const releaseBackgroundHold = holdBackgroundExecution('basket-buy');
                const activity = beginTransaction('basket', review.address, {
                    ...(request ? { tracking: request.tracking } : {}),
                    summary: describeTransaction(review.story),
                    delivery: swapDeliveryFor(review.mode),
                });
                request?.attachActivity(activity);
                let submittedHash: string | null = null;
                let handedOff = false;
                let journalWrite: Promise<unknown> = Promise.resolve();
                // The network the buy is written on: a switch since does not move its entry.
                const scope = captureNetworkCacheScope();
                // The entry on its way out with the bytes, whose receipt starts at the hand-off.
                let written: PendingTransaction | null = null;
                const entry = (
                    hashes: {
                        extrinsicHash: string;
                        wrapperHash?: string;
                        shielded?: boolean;
                        signedValidity?: TransactionValidity;
                    },
                    bookedNonce: number | undefined,
                    blockNumberAtSubmit: number
                ) => ({
                    ...(request ? { ledgerOrigin: request.tracking.origin } : {}),
                    id: hashes.extrinsicHash,
                    kind: 'basket' as const,
                    address: review.address,
                    extrinsicHash: hashes.extrinsicHash,
                    wrapperHash: hashes.wrapperHash,
                    shielded: hashes.shielded,
                    signedValidity: hashes.signedValidity,
                    bookedNonce,
                    blockNumberAtSubmit,
                    summary: {
                        operation: 'basket',
                        sourceLabel: review.story.from,
                        destLabel: review.story.to,
                        amountRao: review.amountRao.toString(),
                        amountUnit: review.story.amount?.unit ?? 'τ',
                        outputRao: null,
                    },
                    submittedAt: Date.now(),
                });
                // Awaited where a verdict ends the buy: the entry is gone before the page reads
                // the account again, so a buy that ended does not read as one still waiting.
                const settle = (hash: string, settlement?: TransactionSettlement) => {
                    if (request) return request.settle(settlement);
                    return journalWrite
                        .then(() =>
                            settlement ? settleEntry(hash, settlement, scope) : remove(hash, scope)
                        )
                        .catch(() => undefined);
                };

                try {
                    const outcome = await executePreparedStakingTransaction(
                        {
                            address: review.address,
                            method,
                            mode: review.mode,
                            relay: review.relay,
                            personalRelay: review.personalRelay,
                            localWrapperSigner: inAppSigner,
                            signingProfile,
                            ledger: request,
                            story: review.story,
                            onHandedOff: () => {
                                handedOff = true;
                                if (written) notifyHandedOff(written);
                            },
                            onStatus: next => {
                                updateTransaction(activity, { step: next });
                                if (!request || request.tracking.isVisible()) setStatus(next);
                            },
                            onRejected: rejected => {
                                if (!request) void settle(rejected.extrinsicHash);
                            },
                            onBeforeSubmit: async before => {
                                submittedHash = before.extrinsicHash;
                                updateTransaction(activity, {
                                    extrinsicHash: before.extrinsicHash,
                                });
                                const kept: PendingTransaction = entry(
                                    before,
                                    before.bookedNonce,
                                    before.blockNumberAtSubmit
                                );
                                written = kept;
                                const write = journalWrite.then(() =>
                                    record(kept, scope, { notify: false })
                                );
                                journalWrite = write.catch(() => undefined);
                                await write;
                            },
                            onSubmitted: submitted => {
                                submittedHash = submitted.extrinsicHash;
                                updateTransaction(activity, {
                                    extrinsicHash: submitted.extrinsicHash,
                                });
                                if (request) return;
                                const write = (blockNumber: number) =>
                                    record(
                                        entry(submitted, submitted.bookedNonce, blockNumber),
                                        scope,
                                        {
                                            notify: false,
                                        }
                                    );
                                journalWrite =
                                    submitted.blockNumberAtSubmit !== undefined
                                        ? Promise.resolve()
                                              .then(() => write(submitted.blockNumberAtSubmit!))
                                              .catch(() => undefined)
                                        : subtensor
                                              .getBlockInfo()
                                              .then(({ blockNumber }) => write(blockNumber))
                                              .catch(() => write(blockBeforeSigning))
                                              .catch(() => undefined);
                            },
                        },
                        dependencies
                    );

                    // Only an included buy has an event to read, and only its event proves it.
                    const result =
                        outcome.status === 'included' && outcome.inner
                            ? await subtensor
                                  .getExtrinsicEvents(outcome.inner)
                                  .then(events =>
                                      basketBuyResult(events, {
                                          coldkey: review.address,
                                          hotkey: review.hotkey,
                                          amountRao: review.amountRao,
                                      })
                                  )
                                  .catch(() => null)
                            : null;
                    const decided = basketBuyOutcome({ outcome, result, handedOff });
                    if (submittedHash !== null && decided.settled)
                        await settle(
                            submittedHash,
                            basketBuySettlement(
                                decided.outcome,
                                stakingSettlement(outcome, review.story.kind)
                            )
                        );
                    else if (!request && decided.unresolved) noteUnsettledVerdict();
                    if (
                        (!request || request.tracking.isVisible()) &&
                        submittedHash !== null &&
                        decided.unresolved
                    ) {
                        unresolvedId.current = submittedHash;
                    }
                    if (outcome.status === 'included' && result === null) {
                        captureError(
                            new Error('Basket buy ran without a readable BasketStakedIn'),
                            'transaction',
                            'basket'
                        );
                    }
                    return decided.outcome;
                } catch (error) {
                    // Past the hand-off the signed bytes are out: a failure here is a failure to
                    // confirm, and the entry stays until the journal settles it.
                    if (handedOff) {
                        if (!request && !nodeRefused(error)) noteUnsettledVerdict();
                        if ((!request || request.tracking.isVisible()) && submittedHash !== null)
                            unresolvedId.current = submittedHash;
                        return { status: 'unknown', message: BUY_UNRESOLVED_MESSAGE };
                    }
                    throw error;
                } finally {
                    releaseBackgroundHold();
                    finishTransaction(activity);
                    if (!request || request.tracking.isVisible()) setStatus('idle');
                    // Whatever came of it, the wallet — free balance and baskets — is read again.
                    if (!request || request.tracking.isVisible()) void refreshPortfolio();
                }
            } finally {
                request?.finish();
            }
        },
        [
            subtensor,
            dependencies,
            wallet,
            stillUnresolved,
            inAppSigner,
            beginTransaction,
            updateTransaction,
            finishTransaction,
            record,
            remove,
            settleEntry,
            refreshPortfolio,
        ]
    );

    return {
        submit,
        status,
        inAppSigner,
        cancelLedger: ledger.cancel,
        ledgerProgress: ledger.progress,
    };
}
