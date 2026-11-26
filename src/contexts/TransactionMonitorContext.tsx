/**
 * Post-submit UX: a "Confirming …" toast naming the transaction, then its verdict — on screen
 * and, when the app is away, on the lock screen. The words come from `transaction-copy`.
 */

import type { LedgerTransactionTracking } from '@/src/types/ledger';
import React, { useMemo, createContext, useCallback, useContext } from 'react';
import { useToast } from '@/src/contexts/ToastContext';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { notifyTransactionOutcome } from '@/src/lib/transaction-notifications';
import type { ShieldOutcome, WatchedLookup } from '@/src/lib/swap/shield-outcome';
import type { InclusionReceipt, RoutedEffect } from '@/src/lib/subtensor-ws-client';
import { logChainFailure } from '@/src/lib/subtensor-ws-client';
import type { RouteLayer } from '@/src/lib/route-calls';
import {
    confirmingMessage,
    describeShieldOutcome,
    INCLUSION_UNCONFIRMED,
    landedVerdict,
    shieldVerdict,
    verdictCopy,
    verdictAnnouncement,
    type TransactionStory,
    type TransactionVerdict,
} from '@/src/lib/transaction-copy';
import { BLOCK_TIME_MS, type TransactionSettlement } from '@/src/lib/pending-transactions';
import { noteUnsettledVerdict } from '@/src/lib/pending-transactions';

const POLL_MS = 3000;
const DIRECT_DEADLINE_MS = 120_000;

export interface ConfirmAfterSubmitParams {
    tracking?: LedgerTransactionTracking;
    extrinsicHash: string;
    /** Original signed anchor, including blocks passed while the RPC answer was lost. */
    fromBlockNumber?: number;
    /** What is being confirmed; every word said about it follows from this. */
    story: TransactionStory;
    /** Signed through a route, its layers: the verdict is the call it carried, not the wrapper's. */
    route?: readonly RouteLayer[];
}

export interface RunSubmitWithConfirmingToastParams {
    tracking?: LedgerTransactionTracking;
    /**
     * Hands the transaction over. The "Confirming …" toast stays up after it resolves:
     * acceptance is not the outcome, and `reportShieldOutcome` replaces the toast once the
     * chain has answered.
     */
    submit: () => Promise<void>;
    story: TransactionStory;
    /**
     * The Activity row the "Confirming …" toast opens, once the journal holds it. A failed
     * hand-over's error toast never links: its entry is taken back.
     */
    activity?: string;
}

/** Who a transaction toast is about: a Ledger's tracking, and the Activity row it opens. */
export interface TransactionToastAbout {
    tracking?: LedgerTransactionTracking;
    /** The row's extrinsic hash, given only once the journal holds the entry. */
    activity?: string;
}

/**
 * Outcome after polling the chain for inclusion and dispatch success/failure. `settlement` is
 * the verdict as the journal records it (`settlePendingTransaction`), computed here — the one
 * place a monitor outcome is turned into a verdict — so no caller words it a second time.
 */
export type ExtrinsicMonitorOutcome =
    /** `receipt` says where it landed, so what it did can be read back. */
    | { status: 'success'; receipt: InclusionReceipt; settlement: TransactionSettlement }
    /**
     * A routed signature that landed without running its call yet: a multisig operation opened,
     * or the call announced. Never a success — nothing it carried has run.
     */
    | {
          status: 'waiting';
          effect: RoutedEffect;
          receipt: InclusionReceipt;
          settlement: TransactionSettlement;
      }
    /**
     * `landed` says the chain was seen to include the trade and reject it — a verdict, and
     * `settlement` is present. Without it the failure is ours: the socket dropped, the client
     * threw, nothing was ever seen. The two must not be confused: only a verdict may close a
     * journal entry.
     */
    | {
          status: 'failed';
          message: string;
          landed?: true;
          errorName?: string;
          settlement?: TransactionSettlement;
      }
    | { status: 'timeout' };

export interface WatchExtrinsicParams {
    tracking?: LedgerTransactionTracking;
    extrinsicHash: string;
    /** Where to start looking. Scanning from the head misses what already landed. */
    fromBlockNumber?: number;
    /** How many blocks it can still be in. Past that it is not late, it is absent. */
    blockWindow: number;
    /** Signed through a route, its layers: the verdict is the call it carried, not the wrapper's. */
    route?: readonly RouteLayer[];
}

interface TransactionMonitorContextValue {
    confirmAfterSubmit: (params: ConfirmAfterSubmitParams) => Promise<ExtrinsicMonitorOutcome>;
    /** A lookup with no announcement; the caller decides what the answer means. */
    watchExtrinsic: (params: WatchExtrinsicParams) => Promise<WatchedLookup>;
    /** Puts up the "Confirming …" toast for a transaction whose verdict comes later. */
    showConfirming: (story: TransactionStory, about?: TransactionToastAbout) => void;
    /** The single verdict on an encrypted swap, after both lookups have settled. */
    reportShieldOutcome: (
        outcome: ShieldOutcome,
        story: TransactionStory,
        about?: TransactionToastAbout
    ) => void;
    runSubmitWithConfirmingToast: (params: RunSubmitWithConfirmingToastParams) => Promise<void>;
}

/** Measured on Finney and Testnet: 12.000 s, stable enough to turn blocks into a deadline. */

const TransactionMonitorContext = createContext<TransactionMonitorContextValue | undefined>(
    undefined
);

export function TransactionMonitorProvider({ children }: { children: React.ReactNode }) {
    const { showToast } = useToast();

    const showConfirming = useCallback(
        (story: TransactionStory, about?: TransactionToastAbout) => {
            if (about?.tracking && !about.tracking.isVisible()) return;
            showToast(confirmingMessage(story), {
                type: 'info',
                position: 'top',
                loading: true,
                ...(about?.activity !== undefined ? { activity: about.activity } : {}),
            });
        },
        [showToast]
    );

    // A transaction's verdict is the one toast worth reading to the end, and it is said to
    // the lock screen too — raised there only when the app is away.
    const announceVerdict = useCallback(
        (
            story: TransactionStory,
            verdict: TransactionVerdict,
            reason?: string,
            activity?: string
        ) => {
            const said = verdictAnnouncement(story, verdict, reason, activity);
            showToast(said.text, said.options);
            void notifyTransactionOutcome(said.notice);
        },
        [showToast]
    );

    const confirmAfterSubmit = useCallback(
        async (params: ConfirmAfterSubmitParams): Promise<ExtrinsicMonitorOutcome> => {
            // Every caller has written its journal entry before handing the transaction over,
            // so each toast below can open its Activity row.
            const activity = params.extrinsicHash;
            showConfirming(params.story, {
                ...(params.tracking ? { tracking: params.tracking } : {}),
                activity,
            });

            try {
                const subtensorWS = params.tracking?.client ?? getActiveSubtensorClient();
                await subtensorWS.ensureConnected();
                const outcome = await subtensorWS.waitForExtrinsicOutcome(params.extrinsicHash, {
                    timeoutMs: DIRECT_DEADLINE_MS,
                    pollIntervalMs: POLL_MS,
                    ...(params.fromBlockNumber !== undefined
                        ? { fromBlockNumber: params.fromBlockNumber }
                        : {}),
                    ...(params.route ? { route: params.route } : {}),
                });

                if (outcome.status !== 'included') {
                    // Hedged on purpose: an ordinary extrinsic sitting in the pool really
                    // may still land, and its era outlives this deadline. An encrypted swap
                    // does not come through here — it is settled by its own two lookups.
                    // Said on screen only: the journal keeps the entry and settles it later,
                    // and that verdict is the one the lock screen hears.
                    if (!params.tracking || params.tracking.isVisible())
                        showToast(
                            verdictCopy(params.story, 'unknown', INCLUSION_UNCONFIRMED).toast,
                            {
                                type: 'info',
                                position: 'top',
                                duration: 8000,
                                activity,
                            }
                        );
                    return { status: 'timeout' };
                }

                const landed = landedVerdict(outcome, params.route !== undefined);
                const settlement: TransactionSettlement = {
                    verdict: landed.verdict,
                    ...(landed.reason !== undefined ? { reason: landed.reason } : {}),
                    blockNumber: outcome.blockNumber,
                    extrinsicIndex: outcome.extrinsicIndex,
                };
                if (outcome.dispatchSuccess) {
                    // A success that lands while the phone is down otherwise goes
                    // unannounced until the balances are compared. A route that opened or
                    // announced its call says so: nothing ran yet.
                    if (!params.tracking || params.tracking.isVisible())
                        announceVerdict(params.story, landed.verdict, undefined, activity);
                    const receipt = {
                        blockHash: outcome.blockHash,
                        extrinsicIndex: outcome.extrinsicIndex,
                        blockNumber: outcome.blockNumber,
                    };
                    return params.route && outcome.routedEffect
                        ? { status: 'waiting', effect: outcome.routedEffect, receipt, settlement }
                        : { status: 'success', receipt, settlement };
                }

                // A rejected transaction is exactly the thing the user walked away from.
                // Said once here, so the journal entry can be closed on the verdict instead
                // of kept only to announce it on relaunch.
                if (!params.tracking || params.tracking.isVisible())
                    announceVerdict(params.story, 'did_not_happen', landed.reason, activity);
                return {
                    status: 'failed',
                    message: outcome.message,
                    landed: true,
                    errorName: outcome.errorName,
                    settlement,
                };
            } catch (e) {
                logChainFailure('[TransactionMonitor]', e);
                const message = verdictCopy(params.story, 'unknown').toast;
                if (!params.tracking || params.tracking.isVisible())
                    showToast(message, { type: 'error', position: 'top', activity });
                // Nothing was seen. Not a verdict, so the journal keeps the entry and the
                // next launch chases it against the chain.
                return { status: 'failed', message };
            }
        },
        [showConfirming, announceVerdict, showToast]
    );

    const watchExtrinsic = useCallback(
        async (params: WatchExtrinsicParams): Promise<WatchedLookup> => {
            // The hash and the window are in hand, so the answer is a bounded read — a
            // dropped socket mid-walk is worth retrying, not worth declaring "unknown"
            // and making an account wait out an era for what three blocks could say.
            for (let attempt = 0; ; attempt++) {
                try {
                    const subtensorWS = params.tracking?.client ?? getActiveSubtensorClient();
                    await subtensorWS.ensureConnected();
                    const from =
                        params.fromBlockNumber ?? (await subtensorWS.getBlockInfo()).blockNumber;
                    const outcome = await subtensorWS.waitForExtrinsicOutcome(
                        params.extrinsicHash,
                        {
                            // One extra block of slack: the deadline should expire after the
                            // chain has had its last chance, not during it.
                            timeoutMs: (params.blockWindow + 1) * BLOCK_TIME_MS,
                            pollIntervalMs: POLL_MS,
                            fromBlockNumber: from,
                            ...(params.route ? { route: params.route } : {}),
                        }
                    );
                    if (outcome.status === 'included') return outcome;

                    // Running out of time is not evidence of anything. One deliberate pass
                    // over the whole window turns "I stopped looking" into a fact either
                    // way — and it is cheap, because the window is a handful of blocks.
                    return await subtensorWS.findExtrinsicInRange(
                        params.extrinsicHash,
                        from,
                        from + params.blockWindow,
                        ...(params.route ? [params.route] : [])
                    );
                } catch (e) {
                    if (attempt < 2 && !params.tracking) {
                        console.warn('[TransactionMonitor] watch failed, retrying', e);
                        await new Promise(done => setTimeout(done, 2000));
                        continue;
                    }
                    logChainFailure('[TransactionMonitor] watch failed', e);
                    // Nothing was learned. Saying so is the only honest option: the
                    // alternative reading, "not found", would announce that nothing
                    // was charged.
                    return { status: 'unknown' };
                }
            }
        },
        []
    );

    const reportShieldOutcome = useCallback(
        (outcome: ShieldOutcome, story: TransactionStory, about?: TransactionToastAbout) => {
            if (about?.tracking && !about.tracking.isVisible()) return;
            // "Could not tell" is a node failure, not a verdict: the journal entry stays,
            // and this nudge has it re-checked in half a minute instead of next launch.
            if (outcome.status === 'undetermined') noteUnsettledVerdict();
            // Half a minute is long enough to have put the phone down, and the answer can
            // be that a fee was spent for nothing. Three answers, not two: a swap nobody
            // could place is not a swap that did not happen, and telling someone it did not
            // happen is what sends them back to sign a second copy of one that landed.
            announceVerdict(
                story,
                shieldVerdict(outcome),
                describeShieldOutcome(outcome, story.kind),
                about?.activity
            );
        },
        [announceVerdict]
    );

    const runSubmitWithConfirmingToast = useCallback(
        async (params: RunSubmitWithConfirmingToastParams) => {
            showConfirming(params.story, {
                ...(params.tracking ? { tracking: params.tracking } : {}),
                ...(params.activity !== undefined ? { activity: params.activity } : {}),
            });
            try {
                await params.submit();
            } catch (e) {
                const fallback = verdictCopy(params.story, 'unknown').toast;
                const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : fallback;
                if (!params.tracking || params.tracking.isVisible())
                    showToast(msg || fallback, { type: 'error', position: 'top' });
                throw e;
            }
        },
        [showConfirming, showToast]
    );

    const value = useMemo(
        () => ({
            confirmAfterSubmit,
            watchExtrinsic,
            showConfirming,
            reportShieldOutcome,
            runSubmitWithConfirmingToast,
        }),
        [
            confirmAfterSubmit,
            watchExtrinsic,
            showConfirming,
            reportShieldOutcome,
            runSubmitWithConfirmingToast,
        ]
    );

    return (
        <TransactionMonitorContext.Provider value={value}>
            {children}
        </TransactionMonitorContext.Provider>
    );
}

export function useTransactionMonitor() {
    const ctx = useContext(TransactionMonitorContext);
    if (!ctx) {
        throw new Error('useTransactionMonitor must be used within TransactionMonitorProvider');
    }
    return ctx;
}
