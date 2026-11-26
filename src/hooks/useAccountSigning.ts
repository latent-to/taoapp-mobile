import { useCallback, useContext, useRef } from 'react';
import { useDirectSigning, type DirectSigningStatus } from './useDirectSigning';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useTransactionMonitor } from '@/src/contexts/TransactionMonitorContext';
import { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { monitorSettlement } from '@/src/lib/monitor-settlement';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { holdBackgroundExecution } from '@/src/lib/background-hold';
import { accountSs58 } from '@/src/lib/proxy-relations';
import { isSameAccount } from '@/src/lib/address-format';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import {
    assertAccountCanSign,
    noteUnsettledVerdict,
    readPendingTransactions,
    releaseNonce,
    reserveNonce,
    type PendingTransaction,
} from '@/src/lib/pending-transactions';
import {
    holdRoutedStage,
    planRoutedSignature,
    signRoutedForSite,
    signRoutedStage,
    type RoutedSiteResult,
    type RoutedHold,
    type RoutedPlan,
    type RoutedPlanResult,
    type RoutedRequest,
    type RoutedStageDeps,
    type RoutedStageResult,
} from '@/src/lib/routed-signing';
import { holdsOwnKey } from '@/src/lib/signer-descriptor';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { invalidateDefault, readRoutePreference } from '@/src/lib/route-preferences';
import { preferenceStanding } from '@/src/lib/route-resolver';
import { describeTransaction, type TransactionStory } from '@/src/lib/transaction-copy';
import type { ExtrinsicMonitorOutcome } from '@/src/contexts/TransactionMonitorContext';
import type { LedgerOperationOptions } from '@/src/types/ledger';
import type { TransactionPayload } from '@/src/types/wallet';

export interface SignRouteInput {
    readonly request: Omit<RoutedRequest, 'wallets'>;
    /** The plan the person reviewed; it is read again before anything is signed. */
    readonly reviewed: RoutedPlan;
    readonly journal: Pick<PendingTransaction, 'kind' | 'summary'> &
        Partial<Pick<PendingTransaction, 'accountChange' | 'pendingItem'>>;
    readonly story: TransactionStory;
    /** The sheet's lifetime: a closed sheet cancels a Ledger leaf and sends nothing. */
    readonly signing?: LedgerOperationOptions;
    /** Awaited with the signed entry before it is journalled or sent (`RoutedStageDeps`). */
    beforePublish?(entry: PendingTransaction): Promise<void>;
    /**
     * A site's request started in the app: whom it acts for — the account it names
     * while its session grants it — and the leaf's signature for that site, with its own
     * Face ID. Absent, the account in view, signed as any routed step is.
     */
    site?: {
        actsFor(): string | null;
        signAsLeaf(payload: TransactionPayload): Promise<string>;
    };
    onStatus(status: DirectSigningStatus): void;
}

/** A site's transaction signed through a route for the site to send. */
export interface SignRouteForSiteInput {
    readonly request: Omit<RoutedRequest, 'wallets'>;
    readonly reviewed: RoutedPlan;
    readonly journal: Pick<PendingTransaction, 'kind' | 'summary'>;
    /** The runtime the site built its call for (`payload.specVersion`, `transactionVersion`). */
    readonly siteRuntime: {
        readonly specVersion: number;
        readonly transactionVersion: number;
        readonly eraPeriod?: number;
    };
    /** Whether the site still waits for the answer: nothing is signed for one that left. */
    stillWaiting(): Promise<boolean>;
    /** Whom it acts for: the account the request names, while the session grants it. */
    actsFor(): string | null;
    signForSite(
        payload: TransactionPayload
    ): Promise<{ readonly signature: string; readonly signedExtrinsic: string }>;
}

export type SignRouteOutcome =
    | { readonly status: 'refused'; readonly result: Extract<RoutedStageResult, { ok: false }> }
    | ExtrinsicMonitorOutcome;

/**
 * Signing for an account: through a route (`planRoute` → `signRoute`), or with its own key
 * (`signDirect`, today's pipeline). The one place the routed engine is wired to this device —
 * the chain client, the journal, the nonce bookings, the account in view and the leaf's key —
 * so every flow that signs for another account is carried the same way.
 */
export function useAccountSigning() {
    const direct = useDirectSigning();
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { confirmAfterSubmit } = useTransactionMonitor();
    const { beginTransaction, updateTransaction, finishTransaction } = useTransactionActivity();
    const { record, remove, settle, notifyHandedOff } = usePendingTransactions();
    const { refresh: refreshPortfolio } = usePortfolio();
    // The account in view as of the last render; `signAsLeaf` checks the live one again.
    const inView = useRef<string | null>(null);
    inView.current = wallet?.activeWallet?.address ?? null;

    /**
     * The routes this device can sign for `request.target` through, on one finalized block. The
     * account's remembered route is read here, the one place every flow plans through,
     * unless the request names its own.
     */
    const planRoute = useCallback(
        async (
            request: Omit<RoutedRequest, 'wallets' | 'preference'> &
                Partial<Pick<RoutedRequest, 'preference'>>
        ): Promise<RoutedPlanResult> => {
            const scopeOf = () => {
                try {
                    return JSON.stringify(captureNetworkCacheScope());
                } catch {
                    return null;
                }
            };
            const scopeBefore = scopeOf();
            const preference =
                request.preference !== undefined
                    ? request.preference
                    : await readRoutePreference(request.target);
            const result = await planRoutedSignature(getActiveSubtensorClient(), {
                ...request,
                preference,
                wallets: wallet?.wallets ?? [],
            });
            // Read-driven cleaning: a set default whose prefix no live
            // chain completes with the face it was set with is removed here, where every flow
            // plans, with the one-shot marker saying why. Only a whole read that judged routes
            // on the network the default belongs to says so: a failed or truncated read
            // removes nothing (not searched is never dead), and neither does one that
            // straddled a network switch. The account's own key as its default is not a chain
            // to read: it goes only when that key is no longer on this phone.
            const sameScope = () => scopeBefore !== null && scopeOf() === scopeBefore;
            const ownKey = preference !== null && preference.prefix.length === 0;
            if (preference && ownKey && request.preference === undefined) {
                // Any row of this account that holds the key keeps it, as the signature itself
                // looks for one (a watched row of the same address beside it does not count).
                const keyHere = (wallet?.wallets ?? []).some(
                    entry => isSameAccount(entry.address, request.target) && holdsOwnKey(entry)
                );
                if (!keyHere && sameScope()) {
                    void invalidateDefault(request.target, preference, 'gone').catch(
                        () => undefined
                    );
                }
            }
            if (preference && !ownKey && request.preference === undefined && result.ok) {
                const { routes, truncated } = result.plan;
                if (routes.length > 0 && !truncated) {
                    const standing = preferenceStanding(routes, preference);
                    if (standing !== 'kept' && sameScope()) {
                        void invalidateDefault(request.target, preference, standing).catch(
                            () => undefined
                        );
                    }
                }
            }
            if (
                preference &&
                !ownKey &&
                request.preference === undefined &&
                !result.ok &&
                result.refusal.kind === 'resolve' &&
                result.refusal.refusal === 'no-route' &&
                result.fold &&
                result.fold.edges.every(edge => edge.kind === 'dead-end') &&
                sameScope()
            ) {
                void invalidateDefault(request.target, preference, 'gone').catch(() => undefined);
            }
            return result;
        },
        [wallet?.wallets]
    );

    /**
     * A reviewed route held for a signature this hook does not make itself — a routed swap's
     * shield, which the staking executor signs — through the same checks as `signRoute`.
     */
    const holdRoute = useCallback(
        (request: Omit<RoutedRequest, 'wallets'>, reviewed: RoutedPlan): Promise<RoutedHold> => {
            if (!subtensor || !wallet) throw new Error('Wallet not connected');
            const scope = captureNetworkCacheScope();
            return holdRoutedStage(
                {
                    chain: getActiveSubtensorClient(),
                    scope,
                    accountCanSign: address =>
                        assertAccountCanSign(address, {
                            accountNonce: subtensor.getAccountNonce,
                            headBlockNumber: subtensor.getBlockNumber,
                        }),
                    accountInView: () => inView.current,
                    pending: at => readPendingTransactions(at, { strict: true }),
                    headBlockNumber: subtensor.getBlockNumber,
                },
                { ...request, wallets: wallet.wallets },
                reviewed
            );
        },
        [subtensor, wallet]
    );

    const signRoute = useCallback(
        async (input: SignRouteInput): Promise<SignRouteOutcome> => {
            if (!subtensor || !wallet) throw new Error('Wallet not connected');
            const scope = captureNetworkCacheScope();
            // Shown under the account it acts for, not the key that signs it (`shownUnder`).
            const token = beginTransaction(input.journal.kind, accountSs58(input.request.target), {
                summary: describeTransaction(input.story),
            });
            const deps: RoutedStageDeps = {
                chain: getActiveSubtensorClient(),
                scope,
                accountCanSign: address =>
                    assertAccountCanSign(address, {
                        accountNonce: subtensor.getAccountNonce,
                        headBlockNumber: subtensor.getBlockNumber,
                    }),
                reserveNonce,
                releaseNonce,
                buildPayload: subtensor.buildTransactionPayload,
                signAsLeaf: input.site
                    ? (_route, payload) => input.site!.signAsLeaf(payload)
                    : wallet.signAsLeaf,
                accountInView: input.site ? input.site.actsFor : () => inView.current,
                hashExtrinsic: subtensor.hashExtrinsic,
                pending: at => readPendingTransactions(at, { strict: true }),
                headBlockNumber: subtensor.getBlockNumber,
                record: (entry, at) => record(entry, at, { notify: false }),
                remove: (id, at) => remove(id, at),
                submit: subtensor.submitSignedExtrinsic,
                onHandedOff: notifyHandedOff,
                // The hash is this signature's before its journal entry exists: a resume of the
                // journal in between finds the transaction already followed here, and says
                // nothing twice — as the direct path claims it.
                beforePublish: async entry => {
                    updateTransaction(token, { extrinsicHash: entry.extrinsicHash });
                    if (input.beforePublish) await input.beforePublish(entry);
                },
            };
            const request: RoutedRequest = { ...input.request, wallets: wallet.wallets };
            // Claimed before the signature: a Ledger leaf signs on its device while the JS waits.
            const releaseBackgroundHold = holdBackgroundExecution('send-submit');
            try {
                input.onStatus('signing');
                const result = await signRoutedStage(
                    deps,
                    request,
                    input.reviewed,
                    input.journal,
                    input.signing
                );
                if (!result.ok) return { status: 'refused', result };
                const { entry } = result;
                updateTransaction(token, { extrinsicHash: entry.extrinsicHash });
                input.onStatus(result.status === 'uncertain' ? 'verifying' : 'accepted');
                const outcome = await confirmAfterSubmit({
                    extrinsicHash: entry.extrinsicHash,
                    story: input.story,
                    fromBlockNumber: entry.signedValidity!.firstValidBlock,
                    ...(entry.route ? { route: entry.route.layers } : {}),
                });
                const settlement = monitorSettlement(outcome);
                // A verdict closes the entry, as a transfer's does; anything less leaves it to
                // the journal, which asks the chain again shortly.
                if (settlement)
                    await settle(entry.id, settlement, scope, { landed: true }).catch(
                        () => undefined
                    );
                else if (isNetworkCacheScopeActive(scope)) noteUnsettledVerdict();
                return outcome;
            } finally {
                releaseBackgroundHold();
                finishTransaction(token);
                void refreshPortfolio();
            }
        },
        [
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

    /**
     * Signs a site's transaction through a route, journalled with its booking and handed back
     * for the site to send: through the same checks as `signRoute`, for the account the
     * request names. The journal follows it to its verdict as any routed entry.
     */
    const signRouteForSite = useCallback(
        (input: SignRouteForSiteInput): Promise<RoutedSiteResult> => {
            if (!subtensor || !wallet) throw new Error('Wallet not connected');
            const scope = captureNetworkCacheScope();
            return signRoutedForSite(
                {
                    chain: getActiveSubtensorClient(),
                    scope,
                    accountCanSign: address =>
                        assertAccountCanSign(address, {
                            accountNonce: subtensor.getAccountNonce,
                            headBlockNumber: subtensor.getBlockNumber,
                        }),
                    accountInView: input.actsFor,
                    pending: at => readPendingTransactions(at, { strict: true }),
                    headBlockNumber: subtensor.getBlockNumber,
                    reserveNonce,
                    releaseNonce,
                    buildPayload: subtensor.buildTransactionPayload,
                    hashExtrinsic: subtensor.hashExtrinsic,
                    record: (entry, at) => record(entry, at, { notify: false }),
                    signForSite: input.signForSite,
                    stillWaiting: input.stillWaiting,
                },
                { ...input.request, wallets: wallet.wallets },
                input.reviewed,
                input.journal,
                input.siteRuntime
            );
        },
        [subtensor, wallet, record]
    );

    return {
        planRoute,
        holdRoute,
        signRoute,
        signRouteForSite,
        signDirect: direct.signDirect,
        cancelLedger: direct.cancelLedger,
        ledgerProgress: direct.ledgerProgress,
    };
}
