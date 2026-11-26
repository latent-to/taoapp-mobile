/**
 * Signing a lock action with the account's own key: the composed calls (move first, then
 * lock, then the mode) go through the direct pipeline, and everything the person reviewed
 * is read again from the chain right before the signature.
 */
import { useCallback, useContext } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import type { DirectSigningOutcome, DirectSigningStatus } from '@/src/hooks/useDirectSigning';
import { combineMethods } from '@/src/hooks/useSwapFee';
import { assertAccountFree } from '@/src/lib/routed-signing';
import { SignatureCheckFailedError } from '@/src/lib/pending-transactions';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    isNetworkCacheScopeVerified,
} from '@/src/lib/network-cache-scope';
import { spendableRao } from '@/src/lib/send-transfer';
import {
    getActiveSubtensorClient,
    getActiveSubtensorClientBoundaryState,
} from '@/src/lib/subtensor-client-owner';
import {
    composeLockBatch,
    LockConditionsChangedError,
    lockModeBadge,
    lockModeStillHolds,
    lockMoveNeeded,
    lockOwnedHotkeys,
    lockTargetOwnership,
    type LockTargetOwnership,
} from '@/src/lib/stake-locks';
import { readHotkeyOwners } from '@/src/lib/proxy-relations';
import { lockOperation, type LockStep, type TransactionStory } from '@/src/lib/transaction-copy';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';

export interface SubmitLockInput {
    netuid: number;
    /** The validator the lock points at after this action. */
    targetHotkey: string;
    /** The lock's current hotkey, when one exists — a different target means a move first. */
    existingLockHotkey: string | null;
    /** Alpha to add to the lock; 0 moves or re-modes without deepening. */
    amountRao: bigint;
    /** The mode change the person chose, if any. */
    setPerpetual: boolean | undefined;
    /** The chain's mode flag for the subnet as the person reviewed it (true: Perpetual). */
    reviewedPerpetual: boolean;
    /** What the owners of the hotkeys meant at review: taken, or a move that resets. */
    reviewedOwnership: LockTargetOwnership;
    reviewedFeeRao: bigint;
    reviewedWalletId?: string;
    networkGeneration: number;
    /** The staked pairs the snapshot re-read asks about (this subnet's positions). */
    stakedPairs: { netuid: number; hotkey: string }[];
    /** `unit`: the subnet's own sign, as the form writes the amount. */
    labels: { subnet: string; validator: string; unit: string };
    detachConfirmation: boolean;
    onStatus(status: DirectSigningStatus): void;
}

/** The owners `lockTargetOwnership` reads, at the chain's head: the form and the pre-sign check alike. */
export async function readLockOwners(
    hotkeys: readonly string[]
): Promise<Map<string, string | null>> {
    const client = getActiveSubtensorClient();
    const reader = await client.pinnedStateReader(await client.getHeadBlockHash());
    return readHotkeyOwners(reader, hotkeys);
}

export function useLockSubmit() {
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { signDirect } = useAccountSigning();

    const submitLock = useCallback(
        async (input: SubmitLockInput): Promise<DirectSigningOutcome> => {
            if (!subtensor || !wallet?.activeWallet) throw new Error('Wallet not connected');
            const owner = wallet.activeWallet;
            const address = owner.address;
            const signingProfile = getTransactionSigningProfile(owner);
            const scope = captureNetworkCacheScope();
            const assertPublicationCurrent = () => {
                if (
                    scope.generation !== input.networkGeneration ||
                    !isNetworkCacheScopeActive(scope) ||
                    !isNetworkCacheScopeVerified(scope)
                )
                    throw new LockConditionsChangedError(
                        'The network changed. Check the lock and confirm it again.'
                    );
                if (!wallet.isAccountActive(owner.id, address))
                    throw new LockConditionsChangedError(
                        'The signing account changed. Review again.'
                    );
            };
            if (
                getActiveSubtensorClientBoundaryState().generation !== input.networkGeneration ||
                (input.reviewedWalletId !== undefined && input.reviewedWalletId !== owner.id)
            ) {
                throw new LockConditionsChangedError(
                    'The account or network changed. Review again.'
                );
            }
            const method = combineMethods(
                composeLockBatch({
                    existingLockHotkey: input.existingLockHotkey,
                    targetHotkey: input.targetHotkey,
                    netuid: input.netuid,
                    amountRao: input.amountRao,
                    setPerpetual: input.setPerpetual,
                }),
                subtensor
            );
            if (method === null) throw new Error('Nothing to sign');

            const checkLockConditions = async () => {
                // Not a change: nothing could be read, and sliding again asks again.
                const unchecked = new SignatureCheckFailedError(
                    'Could not check the lock. Try again.',
                    "Couldn't check lock"
                );
                const ownedHotkeys = lockOwnedHotkeys(input.existingLockHotkey, input.targetHotkey);
                let reads;
                try {
                    reads = await Promise.all([
                        subtensor.getStakeLockSnapshot(address, input.stakedPairs),
                        subtensor.getAccountBalancesRaoStrict(address),
                        subtensor.getExistentialDepositRao(),
                        subtensor.estimateFeeRao(address, method, signingProfile),
                        ownedHotkeys.length > 0 ? readLockOwners(ownedHotkeys) : null,
                    ]);
                } catch (error) {
                    console.warn('[useLockSubmit] pre-sign check failed:', error);
                    throw unchecked;
                }
                const [snapshot, balances, existentialDepositRao, feeRao, owners] = reads;
                if (snapshot.kind !== 'data' || existentialDepositRao === null || feeRao === null) {
                    throw unchecked;
                }
                if (
                    getActiveSubtensorClientBoundaryState().generation !== input.networkGeneration
                ) {
                    throw new LockConditionsChangedError(
                        'The network changed. Check the lock and confirm it again.'
                    );
                }
                const lock = snapshot.locks.find(entry => entry.netuid === input.netuid) ?? null;
                if ((lock?.hotkey ?? null) !== input.existingLockHotkey) {
                    throw new LockConditionsChangedError(
                        'The lock changed on chain. Check it and confirm again.'
                    );
                }
                // The mode the batch was composed against: a flag that moved since would turn
                // a chosen Decaying into Perpetual, or the other way, without the person's word.
                if (!lockModeStillHolds(snapshot, input.netuid, input.reviewedPerpetual)) {
                    throw new LockConditionsChangedError(
                        'The lock mode changed on chain. Check it and confirm again.'
                    );
                }
                // The validator as reviewed: still taken by the chain, and a move that kept or
                // reset the conviction still does the same.
                const ownership = lockTargetOwnership({
                    existing: input.existingLockHotkey,
                    to: input.targetHotkey,
                    owners,
                });
                if (ownership === 'unread') throw unchecked;
                if (ownership !== input.reviewedOwnership) {
                    throw new LockConditionsChangedError(
                        ownership === 'unregistered'
                            ? 'The validator is no longer registered. Choose another.'
                            : 'The validator changed owner. Check the move and confirm again.'
                    );
                }
                const availableRao = snapshot.availability.get(input.netuid)?.availableRao ?? 0n;
                if (input.amountRao > 0n && input.amountRao > availableRao) {
                    throw new LockConditionsChangedError(
                        'The available stake changed. Check the amount and confirm again.'
                    );
                }
                if (feeRao > input.reviewedFeeRao) {
                    throw new LockConditionsChangedError(
                        'The network fee changed. Check the lock and confirm it again.'
                    );
                }
                if (input.reviewedFeeRao > spendableRao(balances, existentialDepositRao)) {
                    throw new LockConditionsChangedError(
                        'The balance changed. Check the fee and confirm again.'
                    );
                }
            };

            // With no amount the lock only moves or switches its mode, or both, and says which.
            const moves = lockMoveNeeded(input.existingLockHotkey, input.targetHotkey);
            const switches = input.setPerpetual !== undefined;
            const lockStep: LockStep | undefined =
                input.amountRao > 0n
                    ? undefined
                    : moves && switches
                      ? 'move-mode'
                      : moves
                        ? 'move'
                        : switches
                          ? 'mode'
                          : undefined;
            const newMode = lockModeBadge(input.setPerpetual === true).label;
            const story: TransactionStory = {
                kind: 'lock',
                // A pure move or mode switch deepens nothing: no amount, or the words
                // would read "Locked 0 α".
                amount:
                    input.amountRao > 0n ? { rao: input.amountRao, unit: input.labels.unit } : null,
                from: input.labels.subnet,
                to:
                    lockStep === 'mode'
                        ? newMode
                        : lockStep === 'move-mode'
                          ? `${input.labels.validator}, ${newMode.toLowerCase()}`
                          : input.labels.validator,
                ...(lockStep ? { lockStep } : {}),
            };
            // A transaction of this account whose outcome is not known yet holds the slider.
            await assertAccountFree(
                { targets: [address], leaf: null },
                {
                    accountNonce: subtensor.getAccountNonce,
                    headBlockNumber: subtensor.getBlockNumber,
                }
            );
            return signDirect({
                method,
                signingProfile,
                story,
                journal: {
                    kind: 'lock',
                    summary: {
                        operation: lockOperation(lockStep),
                        sourceLabel: story.from,
                        destLabel: story.to,
                        amountRao: input.amountRao > 0n ? input.amountRao.toString() : null,
                        amountUnit: input.labels.unit,
                        outputRao: null,
                    },
                },
                check: checkLockConditions,
                assertCurrent: assertPublicationCurrent,
                detachConfirmation: input.detachConfirmation,
                onStatus: input.onStatus,
            });
        },
        [subtensor, wallet, signDirect]
    );

    return { submitLock };
}
