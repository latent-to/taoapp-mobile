import { useCallback, useContext } from 'react';
import type { RouteLayer } from '@/src/lib/route-calls';
import { useLedgerTransaction } from './useLedgerTransaction';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import {
    useTransactionMonitor,
    type ExtrinsicMonitorOutcome,
} from '@/src/contexts/TransactionMonitorContext';
import { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { monitorSettlement } from '@/src/lib/monitor-settlement';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { holdBackgroundExecution } from '@/src/lib/background-hold';
import {
    assertAccountCanSign,
    transactionValidityFromPayload,
    noteUnsettledVerdict,
    type PendingTransaction,
    type TransactionValidity,
} from '@/src/lib/pending-transactions';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    isNetworkCacheScopeVerified,
} from '@/src/lib/network-cache-scope';
import { ExtrinsicSubmissionUncertainError, ReviewMovedError } from '@/src/types/ledger';
import { nodeRefused } from '@/src/lib/staking-executor';
import { describeTransaction, type TransactionStory } from '@/src/lib/transaction-copy';
import type { PreparedStakingStatus } from '@/src/lib/staking-executor';
import type { TransactionMethod, TransactionSigningProfile } from '@/src/types/wallet';

/** The steps a direct signature walks — a plain swap's, named the same (`transactionStepLabel`). */
export type DirectSigningStatus = Extract<
    PreparedStakingStatus,
    'signing' | 'submitting' | 'accepted' | 'verifying'
>;

export interface DirectSigningInput {
    /** The call, signed by the account in view with its own key. */
    method: TransactionMethod;
    signingProfile: TransactionSigningProfile;
    /** Every word said about it, on screen, in the journal and on the lock screen. */
    story: TransactionStory;
    journal: Pick<PendingTransaction, 'kind' | 'summary'> &
        Partial<Pick<PendingTransaction, 'accountChange' | 'pendingItem'>>;
    /**
     * What was reviewed, checked against the chain right before signing — by a Ledger's own
     * transaction owner after preparation and again before publication. Throws to stop.
     */
    check(): Promise<void>;
    /** Throws when the network or the account the review was made for is no longer current. */
    assertCurrent(): void;
    /**
     * The wrappers whose events carry the verdict, when the call's own success does not
     * (`verdictLayersOf`: `proxy_announced`).
     */
    layers?: readonly RouteLayer[];
    /**
     * Awaited once the bytes are signed and before they are written or sent, with what will
     * name them on chain: a step that must be findable later records it here. A throw sends
     * nothing.
     */
    beforePublish?(signed: {
        readonly extrinsicHash: string;
        readonly signedValidity: TransactionValidity;
    }): Promise<void>;
    /** Return once handed over, watching on in the background. */
    detachConfirmation: boolean;
    onStatus(status: DirectSigningStatus): void;
}

export type DirectSigningOutcome =
    { status: 'submitted'; extrinsicHash: string } | ExtrinsicMonitorOutcome;

/**
 * Signing with the account's own key: the account in view signs, the journal holds the bytes
 * before they leave, and the chain's verdict is watched — the one pipeline a transfer and an
 * account's own operations go through. A Ledger signs through its transaction owner, which
 * checks again and journals for it; an in-app key is journalled here before publication.
 */
export function useDirectSigning() {
    const ledger = useLedgerTransaction();
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { confirmAfterSubmit } = useTransactionMonitor();
    const { beginTransaction, updateTransaction, finishTransaction } = useTransactionActivity();
    const { record, remove, settle, notifyHandedOff } = usePendingTransactions();
    const { refresh: refreshPortfolio } = usePortfolio();

    const signDirect = useCallback(
        async (input: DirectSigningInput): Promise<DirectSigningOutcome> => {
            if (!subtensor || !wallet?.address) {
                throw new Error('Wallet not connected');
            }
            // What was reviewed is for this account and network, before any device is asked.
            input.assertCurrent();
            const sender = wallet.address;
            const scope = captureNetworkCacheScope();
            // The caller's own check first, in its own words; then the network the payload and
            // the journal entry are for, so a caller that checks only its account (a claim)
            // still never publishes on a network it did not sign for.
            const assertCurrent = () => {
                input.assertCurrent();
                if (!isNetworkCacheScopeActive(scope) || !isNetworkCacheScopeVerified(scope))
                    throw new ReviewMovedError(
                        'state',
                        'The network changed. Review and sign again.'
                    );
            };
            // Its verdict layers ride with the journal, so a resumed entry is judged the same.
            const request = ledger.begin(wallet.activeWallet?.id, input.check, {
                ...input.journal,
                ...(input.layers ? { verdictLayers: [...input.layers] } : {}),
            });
            try {
                // A swap from this account may hold the very nonce this signature would be given.
                if (!request)
                    await assertAccountCanSign(sender, {
                        accountNonce: subtensor.getAccountNonce,
                        headBlockNumber: subtensor.getBlockNumber,
                    });

                // What was reviewed is checked against the chain as it is now. Ledger's owner
                // runs this after payload preparation and again before publication.
                if (!request) {
                    await input.check();
                    assertCurrent();
                }

                const story = input.story;
                const token = beginTransaction(input.journal.kind, sender, {
                    ...(request ? { tracking: request.tracking } : {}),
                    summary: describeTransaction(story),
                });
                request?.attachActivity(token);
                // Claimed before the signature, as a swap's is: a connected wallet signs in
                // another app, and the JS must not be suspended between the hand-off and the
                // trail being written.
                const releaseBackgroundHold = holdBackgroundExecution('send-submit');
                // One way out, whatever came of it: the hold goes, the activity ends, and the
                // account is read again, so the balance on screen is the one the outcome left.
                const end = () => {
                    releaseBackgroundHold();
                    finishTransaction(token);
                    if (!request || request.tracking.isVisible()) void refreshPortfolio();
                };
                let detached = false;
                try {
                    const payload = await subtensor.buildTransactionPayload(
                        sender,
                        input.method,
                        input.signingProfile
                    );
                    // The account or network may have moved while the payload was built:
                    // checked again before any key is asked to sign it.
                    assertCurrent();
                    input.onStatus('signing');
                    const signedExtrinsic = request
                        ? await request.sign(payload, wallet.signTransaction)
                        : await wallet.signTransaction(payload);
                    input.onStatus('submitting');
                    let submission;
                    if (request) {
                        await input.beforePublish?.({
                            extrinsicHash: subtensor.hashExtrinsic(signedExtrinsic),
                            signedValidity: transactionValidityFromPayload(payload),
                        });
                        submission = await request.submit(
                            payload,
                            signedExtrinsic,
                            subtensor.submitSignedExtrinsic
                        );
                    } else {
                        assertCurrent();
                        const extrinsicHash = subtensor.hashExtrinsic(signedExtrinsic);
                        const signedValidity = transactionValidityFromPayload(payload);
                        await input.beforePublish?.({ extrinsicHash, signedValidity });
                        assertCurrent();
                        const entry: PendingTransaction = {
                            id: extrinsicHash,
                            kind: input.journal.kind,
                            address: sender,
                            extrinsicHash,
                            blockNumberAtSubmit: signedValidity.firstValidBlock,
                            signedValidity,
                            summary: input.journal.summary,
                            ...(input.layers ? { verdictLayers: [...input.layers] } : {}),
                            ...(input.journal.accountChange
                                ? { accountChange: input.journal.accountChange }
                                : {}),
                            ...(input.journal.pendingItem
                                ? { pendingItem: input.journal.pendingItem }
                                : {}),
                            submittedAt: Date.now(),
                        };
                        // Claim the hash before persistence so resume cannot race the live watcher.
                        updateTransaction(token, { extrinsicHash });
                        let handedOff = false;
                        let status: 'accepted' | 'uncertain' = 'accepted';
                        try {
                            // A failed write must prevent publication. The receipt starts at handoff.
                            await record(entry, scope, { notify: false });
                            assertCurrent();
                            await subtensor.submitSignedExtrinsic(signedExtrinsic, {
                                check: async () => assertCurrent(),
                                assertCurrent,
                                onHandedOff: () => {
                                    handedOff = true;
                                    notifyHandedOff(entry);
                                },
                            });
                        } catch (error) {
                            if (error instanceof ExtrinsicSubmissionUncertainError) {
                                // These signed bytes may already be in a block. Keep their identity
                                // and follow the same confirmation path; never re-sign or resubmit.
                                status = 'uncertain';
                            } else {
                                if (!handedOff || nodeRefused(error)) {
                                    try {
                                        await remove(extrinsicHash, scope);
                                    } catch (cleanupError) {
                                        console.warn(
                                            '[useDirectSigning] could not clear unpublished entry:',
                                            cleanupError
                                        );
                                    }
                                }
                                throw error;
                            }
                        }
                        submission = {
                            extrinsicHash,
                            status,
                            blockNumberAtSubmit: signedValidity.firstValidBlock,
                        };
                    }
                    const { extrinsicHash } = submission;
                    if (request) updateTransaction(token, { extrinsicHash });
                    if (!request || request.tracking.isVisible())
                        input.onStatus(
                            submission.status === 'uncertain' ? 'verifying' : 'accepted'
                        );
                    const confirmation = confirmAfterSubmit({
                        ...(request ? { tracking: request.tracking } : {}),
                        extrinsicHash,
                        story,
                        ...(input.layers ? { route: input.layers } : {}),
                        ...(submission.blockNumberAtSubmit !== undefined
                            ? { fromBlockNumber: submission.blockNumberAtSubmit }
                            : {}),
                    }).then(async outcome => {
                        const settlement = monitorSettlement(outcome);
                        // After the write, so the take-back cannot land first and be overtaken;
                        // and before the watch ends, so a resume pass never finds a settled
                        // entry unwatched and says its verdict a second time.
                        if (settlement) {
                            if (request) await request.settle(settlement);
                            else
                                await settle(extrinsicHash, settlement, scope, {
                                    landed: true,
                                }).catch(() => undefined);
                        } else if (!request && isNetworkCacheScopeActive(scope)) {
                            noteUnsettledVerdict();
                        }
                        return outcome;
                    });
                    if (input.detachConfirmation) {
                        detached = true;
                        void confirmation.then(end, end);
                        return { status: 'submitted', extrinsicHash };
                    }
                    return await confirmation;
                } finally {
                    if (!detached) end();
                }
            } finally {
                request?.finish();
            }
        },
        [
            ledger,
            subtensor,
            wallet,
            confirmAfterSubmit,
            beginTransaction,
            updateTransaction,
            finishTransaction,
            record,
            remove,
            settle,
            notifyHandedOff,
            refreshPortfolio,
        ]
    );

    return { signDirect, cancelLedger: ledger.cancel, ledgerProgress: ledger.progress };
}
