/**
 * One step on the account in view, from review to verdict — the account operations and the
 * Pending actions alike. A review is planned on one finalized block (`planRoute`): through a
 * route, or by the account's own key when that is how it signs; only what was reviewed is
 * signed, and a change of the account in view or of the network drops it. Signing reads the
 * chain again, sends, and says the outcome: a refusal or a failure spends the review, the
 * person's own cancel keeps it. What a step needs around this — a check right before signing,
 * a record kept before publication — it passes in.
 */
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import type { InclusionReceipt } from '@/src/lib/subtensor-ws-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import type { DirectSigningStatus } from '@/src/hooks/useDirectSigning';
import {
    newRepeatMark,
    ownKeyBlockSentence,
    refusalSentence,
    repeatIntent,
} from '@/src/lib/account-operation';
import type { AccountChange } from '@/src/lib/account-change';
import type { PendingTransaction, TransactionValidity } from '@/src/lib/pending-transactions';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import { verdictLayersOf, type ExistingStep, type RouteLayer } from '@/src/lib/route-calls';
import type { FoldNode } from '@/src/lib/route-fold';
import type { RouteHop } from '@/src/lib/route-preferences';
import type { RouteCosts } from '@/src/lib/route-costs';
import {
    routedSubmissionRefusal,
    type RoutedPlan,
    type RoutedPlanResult,
} from '@/src/lib/routed-signing';
import {
    transactionStepLabel,
    unconfirmedSentence,
    type TransactionStory,
} from '@/src/lib/transaction-copy';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { isInAppSource, type StoredWallet, type TransactionMethod } from '@/src/types/wallet';
import { ledgerProgressLabel, type LedgerProgress } from '@/src/types/ledger';

export interface StepRequest {
    readonly intent: TransactionMethod;
    readonly existing?: ExistingStep;
    /** The step's own rule over the routes it takes (`RoutedRequest.allows`). */
    readonly allows?: (route: ResolvedRoute) => boolean;
    /** The route the chooser picked, hop for hop (`RoutedRequest.chosen`). */
    readonly chosen?: readonly RouteHop[];
}

/**
 * A plan that stopped at the route choice: with live alternatives the chooser opens
 * ('choose'); with every branch blocked it is the diagnostic tree ('unavailable'). The host
 * re-prepares the same request with `chosen` once a chain is picked.
 */
export interface StepRouteChoice<Tag> {
    readonly request: StepRequest;
    readonly tag: Tag;
    readonly face: 'choose' | 'unavailable';
    readonly routes: readonly ResolvedRoute[];
    readonly fold: FoldNode;
}

export type StepReview<Tag> =
    | {
          readonly kind: 'routed';
          readonly tag: Tag;
          readonly request: StepRequest;
          readonly plan: RoutedPlan;
      }
    | {
          readonly kind: 'direct';
          readonly tag: Tag;
          readonly request: StepRequest;
          readonly fee: bigint;
          readonly costs: RouteCosts;
      };

export interface SignedBytes {
    readonly extrinsicHash: string;
    readonly signedValidity?: TransactionValidity;
    readonly route?: { readonly layers: readonly RouteLayer[] };
}

export type StepOutcome = 'done' | 'waiting';

export interface StepEnding<Tag> {
    readonly outcome: StepOutcome;
    readonly review: StepReview<Tag>;
    /** Where it landed: what it did is read back from there, once that block is final. */
    readonly receipt: InclusionReceipt;
}

export function useReviewedStep<Tag>(
    account: StoredWallet | null,
    labelOf: (account: PublicKeyHex) => string,
    /** Where a step not confirmed yet is checked before trying again: the host's own place. */
    checkPlace: string
) {
    const { generation } = useNetwork();
    const { planRoute, signRoute, signDirect, cancelLedger, ledgerProgress } = useAccountSigning();
    const [review, setReview] = useState<StepReview<Tag> | null>(null);
    const [routeChoice, setRouteChoice] = useState<StepRouteChoice<Tag> | null>(null);
    const [reading, setReading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [status, setStatus] = useState<DirectSigningStatus | null>(null);
    const [checking, setChecking] = useState(false);
    const [leafProgress, setLeafProgress] = useState<LedgerProgress | null>(null);
    // The multisig already holds this very call: the same call, marked, may open a second one.
    const [repeatable, setRepeatable] = useState<{ request: StepRequest; tag: Tag } | null>(null);
    const signing = useRef(false);
    const preparing = useRef(false);
    const reviewEpoch = useRef(0);
    const abort = useRef<AbortController | null>(null);
    const busy = reading || status !== null;

    // Another account in view, or another network: the review was for neither.
    const viewed = useRef({ id: account?.id, generation });
    viewed.current = { id: account?.id, generation };
    const startedFor = useRef({ id: account?.id, generation });
    useEffect(() => {
        reviewEpoch.current += 1;
        setReview(null);
        setRouteChoice(null);
        setError(null);
        setRepeatable(null);
    }, [account?.id, generation]);
    // A page left mid-signature cancels a Ledger waiting on its device, routed or direct.
    const cancelLedgerRef = useRef(cancelLedger);
    cancelLedgerRef.current = cancelLedger;
    useEffect(
        () => () => {
            reviewEpoch.current += 1;
            if (!abort.current) return;
            abort.current.abort();
            cancelLedgerRef.current();
        },
        []
    );

    const plan = useCallback(
        (request: StepRequest): Promise<RoutedPlanResult> => {
            if (!account) throw new Error('No account in view');
            return planRoute({
                target: account.address,
                intent: request.intent,
                intentSpendRao: 0n,
                ...(request.existing ? { existing: request.existing } : {}),
                ...(request.allows ? { allows: request.allows } : {}),
                ...(request.chosen ? { chosen: request.chosen } : {}),
            });
        },
        [account, planRoute]
    );

    /**
     * Plans `request` and keeps it as the review. `accept` may refuse a plan the step does not
     * take (a sentence), before it is shown; `refused` may say a refusal in the step's own words,
     * and a step that says one offers no second operation. `planned` is a plan this step already made for the
     * request (`plan`): it is reviewed as made, not planned twice — the signature reads the chain
     * again either way.
     */
    const prepare = async (
        request: StepRequest,
        tag: Tag,
        options: {
            readonly before?: () => Promise<string | null>;
            /** A last word on the plan before it is shown: a sentence refuses it. */
            readonly accept?: (planned: RoutedPlan) => string | null | Promise<string | null>;
            /** The flow's own words for a refused plan, read from all it found; null for none. */
            readonly refused?: (planned: Extract<RoutedPlanResult, { ok: false }>) => string | null;
            readonly planned?: RoutedPlanResult;
        } = {}
    ) => {
        if (!account || busy || preparing.current) return;
        preparing.current = true;
        const epoch = ++reviewEpoch.current;
        const current = () =>
            reviewEpoch.current === epoch &&
            viewed.current.id === account.id &&
            viewed.current.generation === generation;
        setError(null);
        setRouteChoice(null);
        setRepeatable(null);
        setReading(true);
        startedFor.current = { id: account.id, generation };
        const started = Date.now();
        try {
            const stop = options.before ? await options.before() : null;
            if (!current()) return;
            if (stop) {
                setError(stop);
                return;
            }
            const planned = options.planned ?? (await plan(request));
            if (__DEV__) {
                console.log('[StepTiming] review', String(tag), Date.now() - started, 'ms', {
                    planned: options.planned ? 'reused' : 'fresh',
                });
            }
            if (!current()) {
                return;
            }
            if (planned.ok) {
                const refused = (await options.accept?.(planned.plan)) ?? null;
                // Asked of the chain too: an account or network changed meanwhile drops it.
                if (!current()) {
                    return;
                }
                if (refused) setError(refused);
                else setReview({ kind: 'routed', tag, request, plan: planned.plan });
            } else if (
                planned.refusal.kind === 'direct' &&
                planned.refusal.costs &&
                planned.refusal.fee !== undefined &&
                planned.refusal.costs.blocks.length === 0
            ) {
                const routes = planned.routes ?? [];
                if (
                    request.chosen === undefined &&
                    planned.fold &&
                    routes.filter(
                        route => route.block === null && (request.allows?.(route) ?? true)
                    ).length > 1
                ) {
                    setReview(null);
                    setRouteChoice({ request, tag, face: 'choose', routes, fold: planned.fold });
                    return;
                }
                setReview({
                    kind: 'direct',
                    tag,
                    request,
                    fee: planned.refusal.fee,
                    costs: planned.refusal.costs,
                });
            } else if (planned.refusal.kind === 'direct') {
                setError(
                    planned.refusal.block
                        ? ownKeyBlockSentence(planned.refusal.block)
                        : planned.refusal.costs
                          ? refusalSentence(
                                { kind: 'costs', blocks: planned.refusal.costs.blocks },
                                labelOf
                            )
                          : refusalSentence({ kind: 'fee-unknown', stage: 0 }, labelOf)
                );
            } else {
                const own = options.refused?.(planned) ?? null;
                // The route choice is not a dead refusal: with the routes in hand,
                // the host opens the chooser — live branches to pick, or the diagnostic tree.
                const choice =
                    !own &&
                    (planned.refusal.kind === 'no-signable-route' ||
                        planned.refusal.kind === 'blocked' ||
                        planned.refusal.kind === 'chosen-gone' ||
                        (planned.refusal.kind === 'resolve' &&
                            (planned.refusal.refusal === 'no-route' ||
                                planned.refusal.refusal === 'search-truncated'))) &&
                    planned.routes !== undefined &&
                    (planned.routes.length > 0 || (planned.fold?.edges.length ?? 0) > 0) &&
                    planned.fold !== undefined
                        ? {
                              request,
                              tag,
                              face: planned.routes.some(route => route.block === null)
                                  ? ('choose' as const)
                                  : ('unavailable' as const),
                              routes: planned.routes,
                              fold: planned.fold,
                          }
                        : null;
                if (choice) setRouteChoice(choice);
                else setError(own ?? refusalSentence(planned.refusal, labelOf));
                if (!own && planned.refusal.kind === 'already-pending' && !request.existing) {
                    setRepeatable({ request, tag });
                }
            }
        } catch (cause) {
            if (current()) {
                console.warn('[ReviewedStep] could not plan:', cause);
                setError('Could not read the chain. Try again.');
            }
        } finally {
            preparing.current = false;
            setReading(false);
        }
    };

    /**
     * Signs the review. `before` reads the chain again right before anything is signed and
     * may stop it with a sentence; `keep` is written before publication; `abandon` lets go of
     * what `before` kept when nothing went out. Resolves to how it ended and where it landed,
     * or null when it did not end on chain.
     */
    const sign = async (hooks: {
        readonly record: {
            readonly journal: Pick<PendingTransaction, 'kind' | 'summary' | 'accountChange'> &
                Partial<Pick<PendingTransaction, 'pendingItem'>>;
            readonly story: TransactionStory;
        };
        readonly before?: () => Promise<string | null>;
        readonly beforePublish?: (signed: SignedBytes) => Promise<void>;
        readonly abandon?: () => Promise<void>;
    }): Promise<StepEnding<Tag> | null> => {
        if (!account || !review || signing.current) return null;
        signing.current = true;
        setError(null);
        const own = new AbortController();
        abort.current = own;
        // Set before anything is awaited: the slide shows progress, and returns on any exit.
        setStatus('signing');
        setChecking(true);
        const started = Date.now();
        let outcome:
            Awaited<ReturnType<typeof signRoute>> | Awaited<ReturnType<typeof signDirect>> | null =
            null;
        try {
            const stop = hooks.before ? await hooks.before() : null;
            if (stop) {
                setError(stop);
                setReview(null);
                return null;
            }
            setChecking(false);
            const request = review.request;
            outcome =
                review.kind === 'routed'
                    ? await signRoute({
                          request: {
                              target: account.address,
                              intent: request.intent,
                              preference: null,
                              intentSpendRao: 0n,
                              chosen: review.plan.route.hops,
                              ...(request.existing ? { existing: request.existing } : {}),
                          },
                          reviewed: review.plan,
                          journal: hooks.record.journal,
                          story: hooks.record.story,
                          signing: { signal: own.signal, onProgress: setLeafProgress },
                          onStatus: setStatus,
                          ...(hooks.beforePublish ? { beforePublish: hooks.beforePublish } : {}),
                      })
                    : await signDirect({
                          method: request.intent,
                          signingProfile: getTransactionSigningProfile(account),
                          story: hooks.record.story,
                          journal: hooks.record.journal,
                          check: async () => {
                              const again = await plan(request);
                              if (
                                  again.ok ||
                                  again.refusal.kind !== 'direct' ||
                                  again.refusal.fee === undefined ||
                                  again.refusal.fee > review.fee ||
                                  (again.refusal.costs?.blocks.length ?? 1) > 0
                              ) {
                                  throw new Error('Something changed on chain. Review it again.');
                              }
                          },
                          assertCurrent: () => {
                              if (
                                  own.signal.aborted ||
                                  viewed.current.id !== startedFor.current.id ||
                                  viewed.current.generation !== startedFor.current.generation
                              ) {
                                  throw new Error(
                                      'The account or network changed. Nothing was sent.'
                                  );
                              }
                          },
                          ...(hooks.beforePublish ? { beforePublish: hooks.beforePublish } : {}),
                          ...(verdictLayersOf(request.intent)
                              ? { layers: verdictLayersOf(request.intent) }
                              : {}),
                          detachConfirmation: false,
                          onStatus: setStatus,
                      });
        } catch (cause) {
            // Publication throws only before the bytes leave or on the node's own refusal, so
            // what was kept for it is let go: nothing of it is on chain.
            await hooks.abandon?.().catch(() => undefined);
            setError(
                (review.kind === 'routed' ? routedSubmissionRefusal(cause)?.sentence : null) ??
                    (cause instanceof Error ? cause.message : 'Signing failed.')
            );
            // Anything but the person's own cancel spends the review: a fresh one reads the chain.
            if (!own.signal.aborted) setReview(null);
        } finally {
            if (__DEV__) {
                console.log('[StepTiming] sign', String(review.tag), Date.now() - started, 'ms', {
                    outcome: outcome?.status ?? 'none',
                });
            }
            setChecking(false);
            signing.current = false;
            abort.current = null;
            setStatus(null);
            setLeafProgress(null);
        }
        if (!outcome) return null;
        if (outcome.status === 'refused') {
            await hooks.abandon?.().catch(() => undefined);
            setError(refusalSentence(outcome.result.refusal, labelOf));
            setReview(null);
            return null;
        }
        // Not confirmed, or failed: the review is spent either way. Whatever went out is still
        // watched, and a fresh review reads the chain as it is now — never signs this one twice.
        if (outcome.status === 'failed' || outcome.status === 'timeout') {
            setError(
                outcome.status === 'failed' ? outcome.message : unconfirmedSentence(checkPlace)
            );
            setReview(null);
            return null;
        }
        if (!('receipt' in outcome)) return null;
        return {
            outcome: outcome.status === 'waiting' ? 'waiting' : 'done',
            review,
            receipt: outcome.receipt,
        };
    };

    const cancel = () => {
        abort.current?.abort();
        cancelLedger();
    };

    const signer = review?.kind === 'routed' ? review.plan.leaf : account;
    /** What the slide says while it works: checking, the Ledger's own step, or the step. */
    const stepLabel = checking
        ? 'Checking the chain'
        : status
          ? ((status === 'signing'
                ? ledgerProgressLabel(leafProgress ?? ledgerProgress)
                : undefined) ??
            transactionStepLabel(status, isInAppSource(signer?.source ?? 'created')))
          : undefined;

    /** Plans the call again, marked, to open a second operation beside the pending one. */
    const repeat = async () => {
        if (!repeatable) return;
        await prepare(
            { intent: repeatIntent(repeatable.request.intent, newRepeatMark()) },
            repeatable.tag
        );
    };

    // How the error is said: a step not confirmed yet is information (docs/ui-rules.md, "The
    // signing foot"), any other a failure.
    const errorTone: 'warning' | 'error' =
        error === unconfirmedSentence(checkPlace) ? 'warning' : 'error';
    return {
        review,
        /** A plan stopped at the route choice: the host opens the chooser over it. */
        routeChoice,
        /** The step a second, marked operation would repeat: offered only beside its refusal. */
        repeatable: repeatable?.tag ?? null,
        repeat,
        // A form edited drops its review, and the repeat offered for what it described.
        drop: () => {
            reviewEpoch.current += 1;
            setReview(null);
            setRouteChoice(null);
            setRepeatable(null);
        },
        reading,
        busy,
        status,
        checking,
        error,
        errorTone,
        setError,
        signer,
        stepLabel,
        plan,
        prepare,
        sign,
        cancel,
    };
}
