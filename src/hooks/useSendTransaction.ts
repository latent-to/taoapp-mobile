import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import type { DirectSigningOutcome, DirectSigningStatus } from './useDirectSigning';
import { useAccountSigning, type SignRouteOutcome } from './useAccountSigning';
import type { TransactionMethod, TransactionSigningProfile } from '@/src/types/wallet';
import { assertAccountFree, type RoutedPlan } from '@/src/lib/routed-signing';
import { SignatureCheckFailedError } from '@/src/lib/pending-transactions';
import type { LedgerProgress } from '@/src/types/ledger';
import { useCallback, useContext } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { offers } from '@/src/backendless/features';
import { sendUnavailableMessage } from '@/src/backendless/wording';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import { getActiveSubtensorClientBoundaryState } from '@/src/lib/subtensor-client-owner';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    isNetworkCacheScopeVerified,
} from '@/src/lib/network-cache-scope';
import { leavesRecipientBelowMinimum, spendableRao } from '@/src/lib/send-transfer';
import type { TransactionStory } from '@/src/lib/transaction-copy';
import type { AccountBalancesRao } from '@/src/lib/subtensor-ws-client';

/** The steps a transfer walks — a plain swap's, named the same (see `transactionStepLabel`). */
export type SendTransactionStatus = DirectSigningStatus;

export interface SubmitTransferInput {
    recipientAddress: string;
    amountRao: bigint;
    /** The network fee the person reviewed; the transfer is checked against it once more. */
    reviewedFeeRao: bigint;
    reviewedProfile?: TransactionSigningProfile;
    reviewedWalletId?: string;
    /** The network session the review was made in; another one is another transfer. */
    networkGeneration: number;
    /** Who sends and who receives, as they are named on screen: "Main", "5Abc…wxyz". */
    labels: { from: string; to: string };
    detachConfirmation: boolean;
    onStatus(status: SendTransactionStatus): void;
}

export type SubmitTransferOutcome = DirectSigningOutcome;

/** A transfer from the account in view through the route reviewed for it. */
export interface SubmitRoutedTransferInput {
    recipientAddress: string;
    amountRao: bigint;
    /** The very call the plan was made for: the transfer, or its marked repeat. */
    intent: TransactionMethod;
    /** The plan reviewed for exactly this transfer; read again before anything is signed. */
    reviewed: RoutedPlan;
    reviewedWalletId?: string;
    networkGeneration: number;
    labels: { from: string; to: string };
    /** The sheet's lifetime: a closed sheet cancels a Ledger leaf and sends nothing. */
    signal: AbortSignal;
    onLeafProgress?(progress: LedgerProgress): void;
    onStatus(status: SendTransactionStatus): void;
}

/**
 * What the person reviewed no longer holds at the moment of signing — the balance moved,
 * the recipient's did, the fee did, or the network changed — or it could not be checked.
 * Nothing was signed: the form stays, with its figures read again, and the transfer is
 * confirmed anew.
 */
export class TransferConditionsChangedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'TransferConditionsChangedError';
    }
}

/** Not a change: nothing could be read, and sliding again asks again. */
const couldNotCheckTransfer = () =>
    new SignatureCheckFailedError(
        'Could not check the transfer. Try again.',
        "Couldn't check transfer"
    );

/** A new account must still receive enough to exist, whatever path the transfer takes. */
function assertRecipientKeepsMinimum(input: {
    recipientFreeRao: bigint;
    amountRao: bigint;
    existentialDepositRao: bigint;
}): void {
    if (leavesRecipientBelowMinimum(input)) {
        throw new TransferConditionsChangedError(
            "The recipient's balance changed. Check the amount and confirm again."
        );
    }
}

/** Every word said about the transfer follows from the amount that is signed. */
function transferRecord(
    labels: { from: string; to: string },
    amountRao: bigint,
    recipient: string
) {
    const story: TransactionStory = {
        kind: 'send',
        amount: { rao: amountRao, unit: TAO_SYMBOL },
        from: labels.from,
        to: labels.to,
    };
    const journal = {
        kind: 'send' as const,
        summary: {
            operation: 'transfer',
            sourceLabel: labels.from,
            destLabel: labels.to,
            amountRao: amountRao.toString(),
            amountUnit: TAO_SYMBOL,
            outputRao: null,
            recipient,
        },
    };
    return { story, journal };
}

export function useSendTransaction() {
    const { signDirect, signRoute, cancelLedger, ledgerProgress } = useAccountSigning();
    const { profile, capabilities } = useNetwork();
    // Why this network refuses a transfer, or null where it takes one.
    const sendRefusal = offers(capabilities, 'send') ? null : sendUnavailableMessage(profile);
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);

    const submitTransfer = useCallback(
        async (input: SubmitTransferInput): Promise<SubmitTransferOutcome> => {
            if (!subtensor || !wallet?.address) {
                throw new Error('Wallet not connected');
            }
            if (input.amountRao <= 0n) {
                throw new Error('Transfer amount must be positive');
            }
            if (sendRefusal !== null) throw new Error(sendRefusal);
            const sender = wallet.address;
            const walletId = wallet.activeWallet?.id;
            const scope = captureNetworkCacheScope();
            const assertPublicationCurrent = () => {
                if (
                    scope.generation !== input.networkGeneration ||
                    !isNetworkCacheScopeActive(scope) ||
                    !isNetworkCacheScopeVerified(scope)
                )
                    throw new TransferConditionsChangedError(
                        'The network changed. Check the transfer and confirm it again.'
                    );
                if (!walletId || !wallet.isAccountActive(walletId, sender))
                    throw new TransferConditionsChangedError(
                        'The signing account changed. Review again.'
                    );
            };
            const signingProfile = getTransactionSigningProfile(wallet.activeWallet);
            if (
                (input.reviewedProfile ?? 'standard') !== signingProfile ||
                (input.reviewedWalletId !== undefined &&
                    input.reviewedWalletId !== wallet.activeWallet?.id)
            )
                throw new TransferConditionsChangedError(
                    'The signing account changed. Review again.'
                );
            const method = subtensor.buildTransferMethod({
                dest: input.recipientAddress,
                amount: input.amountRao,
            });
            const checkTransferConditions = async () => {
                const unchecked = couldNotCheckTransfer();
                let reads: [AccountBalancesRao, bigint | null, AccountBalancesRao, bigint | null];
                try {
                    reads = await Promise.all([
                        subtensor.getAccountBalancesRaoStrict(sender),
                        subtensor.getExistentialDepositRao(),
                        subtensor.getAccountBalancesRaoStrict(input.recipientAddress),
                        subtensor.estimateFeeRao(sender, method, signingProfile),
                    ]);
                } catch (error) {
                    console.warn('[useSendTransaction] pre-sign check failed:', error);
                    throw unchecked;
                }
                const [balances, existentialDepositRao, recipient, feeRao] = reads;
                if (existentialDepositRao === null || feeRao === null) throw unchecked;
                // Read here, after every wait: a switch made while the reads were out is caught,
                // and from `beginTransaction` below the network cannot be switched at all.
                if (
                    getActiveSubtensorClientBoundaryState().generation !== input.networkGeneration
                ) {
                    throw new TransferConditionsChangedError(
                        'The network changed. Check the transfer and confirm it again.'
                    );
                }
                if (feeRao > input.reviewedFeeRao) {
                    throw new TransferConditionsChangedError(
                        'The network fee changed. Check the transfer and confirm it again.'
                    );
                }
                if (
                    input.amountRao + input.reviewedFeeRao >
                    spendableRao(balances, existentialDepositRao)
                ) {
                    throw new TransferConditionsChangedError(
                        'The balance changed. Check the amount and confirm again.'
                    );
                }
                assertRecipientKeepsMinimum({
                    recipientFreeRao: recipient.free,
                    amountRao: input.amountRao,
                    existentialDepositRao,
                });
            };
            const { story, journal } = transferRecord(
                input.labels,
                input.amountRao,
                input.recipientAddress
            );
            // A transfer of this account whose outcome is not known yet holds it: the next one
            // waits for the chain's answer, whatever key signed the first.
            await assertAccountFree(
                { targets: [sender], leaf: null },
                {
                    accountNonce: subtensor.getAccountNonce,
                    headBlockNumber: subtensor.getBlockNumber,
                }
            );
            return signDirect({
                method,
                signingProfile,
                story,
                journal,
                // What was reviewed is checked against the chain as it is now: a balance that
                // moved since would otherwise be signed into a transfer the chain refuses. The
                // fee is priced again for this very transfer; the reviewed one was priced for
                // the most the account could send, so under the same chain it is never less.
                check: checkTransferConditions,
                assertCurrent: assertPublicationCurrent,
                detachConfirmation: input.detachConfirmation,
                onStatus: input.onStatus,
            });
        },
        [subtensor, wallet, sendRefusal, signDirect]
    );

    const submitRoutedTransfer = useCallback(
        async (input: SubmitRoutedTransferInput): Promise<SignRouteOutcome> => {
            if (!subtensor || !wallet?.activeWallet) throw new Error('Wallet not connected');
            if (input.amountRao <= 0n) throw new Error('Transfer amount must be positive');
            if (sendRefusal !== null) throw new Error(sendRefusal);
            const target = wallet.activeWallet;
            if (
                getActiveSubtensorClientBoundaryState().generation !== input.networkGeneration ||
                (input.reviewedWalletId !== undefined && input.reviewedWalletId !== target.id)
            ) {
                throw new TransferConditionsChangedError(
                    'The account or network changed. Review again.'
                );
            }
            // The route's own reads cover every balance on it; the recipient is the one
            // account it does not read, and a new account must still receive enough to exist.
            let reads: [AccountBalancesRao, bigint | null];
            try {
                reads = await Promise.all([
                    subtensor.getAccountBalancesRaoStrict(input.recipientAddress),
                    subtensor.getExistentialDepositRao(),
                ]);
            } catch (error) {
                console.warn('[useSendTransaction] routed pre-sign check failed:', error);
                throw couldNotCheckTransfer();
            }
            const [recipient, existentialDepositRao] = reads;
            if (existentialDepositRao === null) throw couldNotCheckTransfer();
            assertRecipientKeepsMinimum({
                recipientFreeRao: recipient.free,
                amountRao: input.amountRao,
                existentialDepositRao,
            });
            const { story, journal } = transferRecord(
                input.labels,
                input.amountRao,
                input.recipientAddress
            );
            await assertAccountFree(
                { targets: [target.address], leaf: input.reviewed.leaf.address },
                {
                    accountNonce: subtensor.getAccountNonce,
                    headBlockNumber: subtensor.getBlockNumber,
                }
            );
            return signRoute({
                request: {
                    target: target.address,
                    intent: input.intent,
                    preference: null,
                    // The same rao the transfer encodes (Amount Invariant).
                    intentSpendRao: input.amountRao,
                    chosen: input.reviewed.route.hops,
                },
                reviewed: input.reviewed,
                journal,
                story,
                signing: {
                    signal: input.signal,
                    ...(input.onLeafProgress ? { onProgress: input.onLeafProgress } : {}),
                },
                onStatus: input.onStatus,
            });
        },
        [subtensor, wallet, sendRefusal, signRoute]
    );

    return { submitTransfer, submitRoutedTransfer, cancelLedger, ledgerProgress };
}
