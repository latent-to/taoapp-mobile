import { nodeRefused } from '@/src/lib/staking-executor';
import type { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import type { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { describeTransaction, storyOfEntry } from '@/src/lib/transaction-copy';
import {
    assertAccountCanSign,
    reserveNonce,
    releaseNonce,
    reservationFromPayload,
    transactionValidityFromPayload,
    noteUnsettledVerdict,
    type PendingTransaction,
    type TransactionSettlement,
} from '@/src/lib/pending-transactions';
import type { LedgerTransactionJournal, LedgerPublicationRecord } from '@/src/types/ledger';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import {
    LedgerOperationError,
    ExtrinsicSubmissionUncertainError,
    ReviewMovedError,
    type LedgerTransactionRequest,
    type LedgerOperationOptions,
    type LedgerProgress,
    type TransactionPublicationGuard,
} from '@/src/types/ledger';
import type { TransactionPayload, WalletContextValue } from '@/src/types/wallet';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import { payloadEraBirth } from '@/src/lib/subnet-admin';

interface LedgerTransactionServices {
    wallet:
        | Pick<WalletContextValue, 'activeWallet' | 'captureLedgerOperation' | 'isAccountActive'>
        | undefined;
    journal: Pick<
        ReturnType<typeof usePendingTransactions>,
        'record' | 'remove' | 'settle' | 'notifyHandedOff'
    >;
    activity: Pick<
        ReturnType<typeof useTransactionActivity>,
        'beginTransaction' | 'updateTransaction' | 'finishTransaction'
    >;
}

/** Consumer lifetime and durable publication policy, independent of React rendering. */
export function createLedgerTransactionOwner(
    services: () => LedgerTransactionServices,
    onProgress: (progress: LedgerProgress | 'preparing' | null) => void
) {
    let activeRequest: LedgerTransactionRequest | null = null;
    const cancel = () => activeRequest?.cancel();
    const begin = (
        expectedWalletId: string | undefined,
        checkConditions: (() => Promise<void>) | undefined,
        context: LedgerTransactionJournal
    ): LedgerTransactionRequest | undefined => {
        const currentWallet = services().wallet;
        const account = currentWallet?.activeWallet;
        if (account?.source !== 'ledger') return undefined;
        if (expectedWalletId !== undefined && expectedWalletId !== account.id)
            throw new LedgerOperationError('cancelled');
        activeRequest?.cancel();
        const operation = currentWallet!.captureLedgerOperation(account.id);
        const client = getActiveSubtensorClient();
        const walletId = account.id;
        const address = account.address;
        let cancelled = false;
        let handedOff = false;
        let entry: PendingTransaction | undefined;
        let activityToken:
            ReturnType<LedgerTransactionServices['activity']['beginTransaction']> | undefined;
        let ownsActivity = false;
        let booking: ReturnType<typeof reservationFromPayload> | undefined;
        let signedOnce = false;
        let publicationStarted = false;
        const isCurrent = () => !cancelled && activeRequest === request && operation.isCurrent();
        const assertCurrent = () => {
            if (!isCurrent()) throw new LedgerOperationError('cancelled');
        };
        const checkReview = async (
            payload: TransactionPayload,
            phase: 'signing' | 'publication'
        ) => {
            assertCurrent();
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'review:start', phase);
            if (phase === 'signing') onProgress('preparing');
            await checkConditions?.();
            assertCurrent();
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'review:conditions-done', phase);
            // A slow condition read can outlive the reviewed era or nonce. Read
            // publication freshness afterwards, then nonce; ownership alone does
            // not detect chain changes. The relay target-window check stays last.
            if (phase === 'publication')
                await client.assertLedgerPayloadCurrent(payload, {
                    signal: operation.signal,
                    isCurrent,
                });
            assertCurrent();
            const nonce = await client.getAccountNonce(address);
            assertCurrent();
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'review:nonce-done', phase);
            if (BigInt(nonce) !== BigInt(payload.nonce))
                throw new ReviewMovedError(
                    'nonce',
                    'The account nonce changed. Review and approve again.'
                );
        };
        const options: LedgerOperationOptions = {
            signal: operation.signal,
            // A handed-off transaction outlives this UI. Only its device session is
            // handed back; late callbacks still require the strict request owner.
            isCurrent: () => (handedOff ? operation.isCurrent() : isCurrent()),
            onProgress: next => {
                if (isCurrent()) onProgress(next);
            },
        };
        const publication = (
            payload: TransactionPayload,
            onHandedOff?: () => void,
            checkConditions?: () => Promise<void>
        ): TransactionPublicationGuard => ({
            check: async () => {
                await checkReview(payload, 'publication');
                // The relay's narrow target-block window must follow the slower inner checks.
                await checkConditions?.();
                assertCurrent();
            },
            assertCurrent,
            onHandedOff: () => {
                assertCurrent();
                if (typeof __DEV__ !== 'undefined' && __DEV__)
                    console.log('[LedgerTiming]', Date.now(), 'publication:handoff');
                handedOff = true;
                onProgress(null);
                if (entry) services().journal.notifyHandedOff(entry);
                onHandedOff?.();
            },
        });
        let reviewedBlock: number | undefined;
        const anchor = (payload: TransactionPayload) => {
            const block = payloadEraBirth(payload.blockNumber);
            if (block === null) throw new Error('Could not prepare the transaction. Review again.');
            if (reviewedBlock !== undefined && reviewedBlock !== block)
                throw new LedgerOperationError('cancelled');
            reviewedBlock = block;
            return block;
        };
        const prepare = async <T>(
            payload: TransactionPayload | undefined,
            action: () => Promise<T>
        ): Promise<T> => {
            assertCurrent();
            if (payload) anchor(payload);
            const result = await action();
            assertCurrent();
            return result;
        };
        const cacheScope = Object.freeze(captureNetworkCacheScope());
        const tracking = Object.freeze({
            scope: cacheScope,
            origin: Object.freeze({
                version: 1 as const,
                genesisHash: cacheScope.genesisHash,
                backendIdentity: cacheScope.backendIdentity,
                customSessionId: cacheScope.customSessionId,
                walletId,
            }),
            client,
            address,
            walletId,
            get fromBlockNumber() {
                return reviewedBlock;
            },
            isVisible: () =>
                currentWallet!.isAccountActive(walletId, address) &&
                isNetworkCacheScopeActive(tracking.scope),
        });
        // `landed`: the chain gave its verdict, so the entry's item stays held until a Pending
        // read reaches it; a send that never left lets it go at once. A verdict passes its
        // `settlement` and leaves a record for Activity; a take-back passes none.
        const settle = async (landed = false, settlement?: TransactionSettlement) => {
            if (entry) {
                if (settlement)
                    await services().journal.settle(entry.id, settlement, cacheScope, { landed });
                else await services().journal.remove(entry.id, cacheScope, { landed });
            }
            entry = undefined;
            if (booking) await releaseNonce(address, booking.nonce, cacheScope);
            booking = undefined;
        };
        const persist = async (payload: TransactionPayload, record: LedgerPublicationRecord) => {
            assertCurrent();
            if (!context) throw new Error('Ledger transaction recovery context is required');
            booking = reservationFromPayload(address, payload);
            await reserveNonce(booking, cacheScope);
            assertCurrent();
            entry = {
                ...context,
                ...record,
                id: record.extrinsicHash,
                address,
                ledgerOrigin: tracking.origin,
                signedValidity: transactionValidityFromPayload(payload),
                bookedNonce: booking.nonce,
                submittedAt: Date.now(),
            };
            // Protect the durable intent from a concurrent foreground recovery pass.
            if (activityToken === undefined) {
                activityToken = services().activity.beginTransaction(context.kind, address, {
                    tracking,
                    summary: describeTransaction(storyOfEntry(entry)),
                });
                ownsActivity = true;
            }
            services().activity.updateTransaction(activityToken, {
                extrinsicHash: entry.extrinsicHash,
            });
            await services().journal.record(entry, cacheScope, { notify: false });
            assertCurrent();
        };
        const publish = async <T>(
            payload: TransactionPayload,
            record: LedgerPublicationRecord,
            dispatch: () => Promise<T>,
            isDefinitive: (error: unknown) => boolean = () => false
        ): Promise<T> => {
            assertCurrent();
            if (publicationStarted) throw new LedgerOperationError('cancelled');
            publicationStarted = true;
            try {
                if (typeof __DEV__ !== 'undefined' && __DEV__)
                    console.log('[LedgerTiming]', Date.now(), 'persist:start');
                await persist(payload, record);
                if (typeof __DEV__ !== 'undefined' && __DEV__)
                    console.log('[LedgerTiming]', Date.now(), 'persist:done');
                return await dispatch();
            } catch (error) {
                if (!handedOff || isDefinitive(error)) await settle();
                throw error;
            }
        };
        const request: LedgerTransactionRequest = {
            tracking,
            attachActivity: token => {
                assertCurrent();
                if (activityToken !== undefined) throw new LedgerOperationError('busy');
                activityToken = token;
            },
            prepare,
            sign: async (payload, signer) => {
                assertCurrent();
                if (signedOnce) throw new LedgerOperationError('cancelled');
                signedOnce = true;
                await assertAccountCanSign(address, {
                    accountNonce: value => client.getAccountNonce(value),
                    headBlockNumber: () => client.getBlockNumber(),
                });
                assertCurrent();
                anchor(payload);
                await checkReview(payload, 'signing');
                if (typeof __DEV__ !== 'undefined' && __DEV__)
                    console.log('[LedgerTiming]', Date.now(), 'signer:start');
                const signed = await signer(payload, options);
                if (typeof __DEV__ !== 'undefined' && __DEV__)
                    console.log('[LedgerTiming]', Date.now(), 'signer:returned');
                assertCurrent();
                // The provider checked chain freshness after the device returned. Business
                // conditions and nonce are checked once more at the publication boundary,
                // after any persistence/encryption/hold, not twice back to back here.
                onProgress('validating-transaction');
                return signed;
            },
            submit: async (payload, signed, submit, extra) => {
                const blockNumberAtSubmit = anchor(payload);
                try {
                    const extrinsicHash = String(
                        await publish(
                            payload,
                            extra?.record ?? {
                                extrinsicHash: client.hashExtrinsic(signed),
                                blockNumberAtSubmit,
                            },
                            () =>
                                submit(
                                    signed,
                                    publication(payload, extra?.onHandedOff, extra?.checkConditions)
                                ),
                            nodeRefused
                        )
                    );
                    return { extrinsicHash, status: 'accepted', blockNumberAtSubmit };
                } catch (error) {
                    if (!(error instanceof ExtrinsicSubmissionUncertainError)) throw error;
                    return {
                        extrinsicHash: error.extrinsicHash,
                        status: 'uncertain',
                        blockNumberAtSubmit,
                    };
                }
            },
            publish: (payload, dispatch, onHandedOff, record) =>
                publish(payload, record, async () => {
                    const guard = publication(payload, onHandedOff);
                    await guard.check();
                    guard.assertCurrent();
                    guard.onHandedOff?.();
                    // Fetch enters its handoff synchronously: no await is allowed here.
                    return dispatch();
                }),
            settle: async settlement => {
                // A persistence failure cannot change a known chain verdict into a
                // transaction failure. Keep the remaining record for normal recovery.
                try {
                    await settle(true, settlement);
                } catch (error) {
                    console.warn('[Ledger] Could not clear settled transaction records:', error);
                    if (entry && isNetworkCacheScopeActive(cacheScope)) noteUnsettledVerdict();
                }
            },
            cancel: () => {
                if (handedOff || cancelled) return;
                cancelled = true;
                operation.cancel();
                if (activeRequest === request) {
                    activeRequest = null;
                    onProgress(null);
                }
            },
            finish: () => {
                if (ownsActivity && activityToken !== undefined)
                    services().activity.finishTransaction(activityToken);
                if (!handedOff) request.cancel();
                else operation.cancel();
                if (activeRequest === request) {
                    activeRequest = null;
                    onProgress(null);
                }
            },
        };
        activeRequest = request;
        onProgress('preparing');
        return request;
    };
    return { begin, cancel };
}
