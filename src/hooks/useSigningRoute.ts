/**
 * The route section of a Send or a Swap review (§7.3): the account in view's routes for one
 * intent, planned on one finalized block, the one in use, the person's pick among them and
 * whether it is remembered. Planning follows the intent as it is edited, a moment after
 * the last edit; the plan in hand belongs to the intent it was made for (`result`, current), and
 * only a current plan is ever signed. While the next one is read, the last one stays on screen
 * (`shown`) for the same account and pick, so nothing blinks or jumps between keystrokes.
 *
 * A flow's own rule over its routes goes to the planner, whose default is then one the
 * flow takes; a call the multisig already holds may be repeated, marked, on the same route,
 * when that repeat is signable there.
 * Nothing here signs.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { newRepeatMark, repeatIntent } from '@/src/lib/account-operation';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import { completedChain, defaultBlockedReason } from '@/src/lib/route-chooser';
import { accountKindByKey, thresholdByKey } from '@/src/hooks/useRouteDraft';
import type { FoldNode } from '@/src/lib/route-fold';
import { sliderFaceOf, type SliderFace } from '@/src/lib/route-face';
import {
    clearRemovedDefault,
    readRemovedDefault,
    readRoutePreference,
    subscribeRoutePreferences,
    type RemovedDefault,
    type RouteHop,
    type RoutePreference,
} from '@/src/lib/route-preferences';
import { routeMatchesPreference, type ResolvedRoute } from '@/src/lib/route-resolver';
import type { RoutedEnvelopeRequest, RoutedPlanResult } from '@/src/lib/routed-signing';
import {
    plannedRouteKey,
    routedRefusalRetryable,
    routedRefusalSentence,
    signingRouteChoices,
    signingRouteKey,
    type SigningRouteChoice,
} from '@/src/lib/signing-route';
import type { StoredWallet, TransactionMethod } from '@/src/types/wallet';

/** Long enough for a run of keystrokes to settle, short enough to read as immediate. */
const PLAN_AFTER_MS = 350;
/** Any mark serves to ask whether a repeat is signable: its bytes change no filter. */
const PROBE_MARK = `0x${'00'.repeat(16)}`;

const keyOfIntent = (value: unknown) =>
    JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? `${item}n` : item));

export function useSigningRoute(args: {
    readonly account: StoredWallet | null;
    /** Null while there is nothing to plan yet. */
    readonly intent: TransactionMethod | null;
    /** What the intent spends from the account, from the same rao it encodes. */
    readonly intentSpendRao: bigint;
    readonly envelope?: RoutedEnvelopeRequest;
    /** Off: nothing is planned and the section shows nothing. */
    readonly enabled: boolean;
    /** A flow's own reason to refuse a route the chain would take. */
    readonly refuse?: (route: ResolvedRoute) => string | null;
    /**
     * The host's default is the account's own key (a site's key account): the stored
     * default route never arms a plan by itself — routed signing only by explicit choice. The
     * Default toggle still reads and writes the store as everywhere.
     */
    readonly ownKeyDefault?: boolean;
    /** What the call does, for a default's refusal on the slider: "send TAO", "swap". */
    readonly verb?: string;
    readonly labelOf: (account: PublicKeyHex) => string;
}) {
    const {
        account,
        intent: baseIntent,
        intentSpendRao,
        envelope,
        enabled,
        refuse,
        ownKeyDefault = false,
        verb,
        labelOf,
    } = args;
    const { generation } = useNetwork();
    const { wallets } = useWallet();
    const { planRoute } = useAccountSigning();
    const [chosen, setChosen] = useState<readonly RouteHop[] | null>(null);
    const [chosenPrefix, setChosenPrefix] = useState<readonly RouteHop[] | null>(null);
    const [stored, setStored] = useState<RoutePreference | null>(null);
    const [removed, setRemoved] = useState<RemovedDefault | null>(null);
    // Whether the remembered route was read for the account in view: until then, what signs
    // is not known, and nothing is signed.
    const [storedRead, setStoredRead] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [mark, setMark] = useState<string | null>(null);
    const [state, setState] = useState<{
        key: string;
        /** The account, network and pick it was planned under: what may stay on screen. */
        scope: string;
        result: RoutedPlanResult | null;
        failed: boolean;
    }>({ key: '', scope: '', result: null, failed: false });
    const [probe, setProbe] = useState<{ key: string; signable: boolean } | null>(null);
    /**
     * The routes last found for this account on this network, whatever was picked: the route
     * choice keeps its list while a new pick is planned, or when that plan fails.
     */
    const [lastRoutes, setLastRoutes] = useState<{
        scope: string;
        routes: readonly ResolvedRoute[];
        fold: FoldNode | null;
    }>({ scope: '', routes: [], fold: null });

    // Another account, or another network: nothing picked, nothing open, nothing shown.
    useEffect(() => {
        setChosen(null);
        setChosenPrefix(null);
        setMark(null);
        setStored(null);
        setRemoved(null);
        setStoredRead(false);
        setState({ key: '', scope: '', result: null, failed: false });
        setLastRoutes({ scope: '', routes: [], fold: null });
        if (!account || !enabled) return;
        let active = true;
        const read = () =>
            void Promise.all([
                readRoutePreference(account.address),
                readRemovedDefault(account.address),
            ])
                .then(([found, marker]) => {
                    if (!active) return;
                    setStored(found);
                    setRemoved(marker);
                })
                .finally(() => {
                    if (active) setStoredRead(true);
                });
        read();
        // Another host, or the read-driven cleaning, wrote the store: what is shown follows.
        const unsubscribe = subscribeRoutePreferences(read);
        return () => {
            active = false;
            unsubscribe();
        };
    }, [account?.id, account?.address, generation, enabled]);

    // A mark belongs to the call it repeats, on the network and route it was offered for:
    // another call, account or network drops it.
    const baseKey = baseIntent ? keyOfIntent(baseIntent) : '';
    useEffect(() => setMark(null), [baseKey, account?.id, generation]);
    const intent = useMemo(
        () => (baseIntent && mark ? repeatIntent(baseIntent, mark) : baseIntent),
        [baseIntent, mark]
    );
    // The route a repeat keeps to: held with its mark, never as the person's own pick, so the
    // next call starts again from theirs or from the default.
    const [markHops, setMarkHops] = useState<readonly RouteHop[] | null>(null);
    const picked = mark && markHops ? markHops : chosen;

    const chosenKey = picked ? signingRouteKey(picked) : null;
    const scope = account ? keyOfIntent([generation, account.id, chosenKey]) : '';
    const accountScope = account ? keyOfIntent([generation, account.id]) : '';
    const key =
        enabled && account && intent
            ? keyOfIntent([
                  scope,
                  intent,
                  intentSpendRao,
                  envelope ?? null,
                  wallets.length,
                  picked !== null || ownKeyDefault ? null : stored,
                  attempt,
              ])
            : '';

    const planRef = useRef(planRoute);
    planRef.current = planRoute;
    // The flow's own rule goes to the planner, so its default is one the flow takes: one
    // plan, not a refused one followed by another.
    const allows = useMemo(
        () => (refuse ? (route: ResolvedRoute) => refuse(route) === null : undefined),
        [refuse]
    );
    useEffect(() => {
        if (!key || !account || !intent) return;
        let active = true;
        // Nothing to clear is no new state: a keystroke costs no render of its own here.
        setState(previous =>
            previous.key === key || !previous.failed ? previous : { ...previous, failed: false }
        );
        const timer = setTimeout(() => {
            void planRef
                .current({
                    target: account.address,
                    intent,
                    intentSpendRao,
                    ...(envelope ? { envelope } : {}),
                    ...(allows ? { allows } : {}),
                    ...(picked ? { chosen: picked } : {}),
                    // The own key stays the default: the stored route never plans itself.
                    ...(ownKeyDefault ? { preference: null } : {}),
                })
                .then(result => {
                    if (!active) return;
                    setState({ key, scope, result, failed: false });
                    const found = result.ok ? result.plan.routes : (result.routes ?? []);
                    const foundFold = result.ok ? result.plan.fold : (result.fold ?? null);
                    if (found.length > 0) {
                        // A result without a fold never erases a held one for this account.
                        setLastRoutes(previous => ({
                            scope: accountScope,
                            routes: found,
                            fold:
                                foundFold ??
                                (previous.scope === accountScope ? previous.fold : null),
                        }));
                    }
                })
                .catch(error => {
                    console.warn('[useSigningRoute] could not plan:', error);
                    // The last plan stays on screen for this account and pick; none is signed.
                    if (active) {
                        setState(previous => ({
                            key,
                            scope,
                            result: previous.scope === scope ? previous.result : null,
                            failed: true,
                        }));
                    }
                });
        }, PLAN_AFTER_MS);
        return () => {
            active = false;
            clearTimeout(timer);
        };
        // `key` stands for everything the plan is made from.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    const current = key !== '' && state.key === key;
    // A failed read leaves the last plan on screen, but never one to sign.
    const result = current && !state.failed ? state.result : null;
    /** For the screen: the current plan, or the last one for this account and pick. */
    const shown = key !== '' && state.scope === scope ? state.result : null;
    const routes = shown
        ? shown.ok
            ? shown.plan.routes
            : (shown.routes ?? [])
        : lastRoutes.scope === accountScope && key !== ''
          ? lastRoutes.routes
          : [];
    /** The chooser's tree over `routes`, from the same plan the screen shows. */
    const fold: FoldNode | null = shown
        ? shown.ok
            ? shown.plan.fold
            : (shown.fold ?? null)
        : lastRoutes.scope === accountScope && key !== ''
          ? lastRoutes.fold
          : null;
    const choices = useMemo<SigningRouteChoice[]>(
        () => (enabled ? signingRouteChoices(routes, labelOf, refuse) : []),
        [enabled, routes, labelOf, refuse]
    );
    const storedKey = stored ? signingRouteKey(stored.prefix) : null;
    /** A hop sequence as a delay-less prefix key: what the stored default compares by. */
    const prefixKeyOf = (hops: readonly RouteHop[]) =>
        signingRouteKey(hops.map(hop => (hop.kind === 'proxy' ? { ...hop, delay: 0 } : hop)));
    const storedPrefix = stored ? prefixKeyOf(stored.prefix) : null;
    /**
     * The route a refused plan stood on, as the planner takes it: the picked one; else
     * `routes[defaultIndex]` — the remembered one while the chain lets it sign, else the first
     * the chain lets sign — and, when the flow does not allow that one, the first it allows.
     */
    const refusedRoute: ResolvedRoute | null = (() => {
        if (!shown || shown.ok || shown.refusal.kind === 'direct') return null;
        if (chosenKey !== null) {
            return routes.find(route => signingRouteKey(route.hops) === chosenKey) ?? null;
        }
        const fallback =
            routes.find(
                route => prefixKeyOf(route.hops) === storedPrefix && route.block === null
            ) ??
            routes.find(route => route.block === null) ??
            null;
        if (!fallback || !allows || allows(fallback)) return fallback;
        return routes.find(route => route.block === null && allows(route)) ?? fallback;
    })();
    /**
     * The route the review stands on: the plan's; else the one picked; else the one a refused
     * plan stood on, or the first through another account at all; else the remembered one
     * about to be planned. Null: the default, not yet known.
     */
    const selectedKey =
        plannedRouteKey(shown) ??
        chosenKey ??
        (shown && !shown.ok
            ? refusedRoute
                ? signingRouteKey(refusedRoute.hops)
                : (choices.find(choice => choice.hops.length > 0)?.key ?? null)
            : storedKey);

    // A mark repeats the call on the route it was offered for: another route drops it, the
    // one picked or the one the chain now takes.
    const markRoute = markHops ? signingRouteKey(markHops) : null;
    useEffect(() => {
        if (mark && selectedKey !== null && selectedKey !== markRoute) setMark(null);
    }, [mark, selectedKey, markRoute]);

    // A call the multisig already holds: whether the same call, marked, could be signed.
    const pendingAlready =
        current && result && !result.ok && result.refusal.kind === 'already-pending';
    // The route the call already waits on: the repeat is asked of that one and no other.
    const pendingHops = pendingAlready ? (picked ?? refusedRoute?.hops ?? null) : null;
    useEffect(() => {
        if (!pendingAlready || mark || !account || !baseIntent || !pendingHops) return;
        // An answer for another route is no answer for this one.
        setProbe(null);
        let active = true;
        void planRef
            .current({
                target: account.address,
                intent: repeatIntent(baseIntent, PROBE_MARK),
                intentSpendRao,
                ...(envelope ? { envelope } : {}),
                chosen: pendingHops,
            })
            .then(answer => {
                // Signable by the chain, and on a route the flow takes.
                const signable = answer.ok && (!allows || allows(answer.plan.route));
                if (active) setProbe({ key, signable });
            })
            .catch(() => {
                if (active) setProbe({ key, signable: false });
            });
        return () => {
            active = false;
        };
        // Asked once per plan that came back already pending.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingAlready, key]);

    // An explicit choice clears the one-shot removed-default marker.
    const clearMarker = useCallback(() => {
        setRemoved(current => {
            if (current && account) void clearRemovedDefault(account.address);
            return null;
        });
    }, [account]);

    // A pick is the person's word on the route: a repeat held on another one goes with it.
    const choose = useCallback(
        (choice: SigningRouteChoice) => {
            setChosen(choice.hops);
            setChosenPrefix(choice.hops);
            setMark(null);
            clearMarker();
        },
        [clearMarker]
    );

    /** The chooser's pick: a prefix, completed to the best signable chain. */
    const choosePrefix = useCallback(
        (prefixHops: readonly RouteHop[]) => {
            const at = completedChain(routes, prefixHops, refuse);
            if (at === null) return;
            setChosen(routes[at].hops);
            setChosenPrefix(prefixHops);
            setMark(null);
            clearMarker();
        },
        [routes, clearMarker, refuse]
    );

    /** Stopping at the account's own key (the chooser's root stop). */
    const chooseOwnKey = useCallback(() => {
        setChosen([]);
        setChosenPrefix([]);
        setMark(null);
        clearMarker();
    }, [clearMarker]);

    /** What an account is on this phone, and a multisig's threshold: the chooser's lookups. */
    const accountKindOf = useMemo(() => accountKindByKey(wallets), [wallets]);
    const thresholdOf = useMemo(() => thresholdByKey(wallets), [wallets]);

    const settlingNow =
        enabled && account !== null && (!storedRead || (stored !== null && key !== '' && !current));
    const liveCount = routes.filter(route => route.block === null).length;
    // The default arms the slider only where it signs this call whole: a prefix blocked here
    // stays stored ('kept') but another route would sign, and one that stops part of the way
    // leaves the rest to pick — the person chooses either way.
    const defaultLive =
        stored !== null &&
        routes.some(
            route =>
                route.block === null &&
                route.hops.length === stored.prefix.length &&
                routeMatchesPreference(route, stored)
        );
    // Only the site host defaults to its own key; other hosts ask when routes compete.
    const ownKeyLive = routes.some(route => route.hops.length === 0 && route.block === null);
    /** The slider's face in this host, decided here, drawn by the host. */
    const face: SliderFace =
        result && !result.ok && result.refusal.kind === 'chosen-gone'
            ? { kind: 'choose', reason: routedRefusalSentence(result.refusal, labelOf) }
            : sliderFaceOf({
                  settling: settlingNow,
                  routeCount: shown !== null ? routes.length || fold?.edges.length || 0 : null,
                  liveCount,
                  defaultValid: defaultLive || (ownKeyDefault && ownKeyLive),
                  defaultKept: stored !== null,
                  defaultBlocked: defaultBlockedReason({
                      routes,
                      stored,
                      ...(refuse ? { refuse } : {}),
                      ...(verb ? { verb } : {}),
                      labelOf,
                  }),
                  chosen: picked !== null,
                  removed,
              });

    return {
        /** The call a current plan is for: the intent, or its marked repeat. */
        intent,
        /** The plan for the intent on screen now; null while it is read or when it failed. */
        result,
        /** What the screen shows meanwhile: this plan, or the last for this account and pick. */
        shown,
        loading: key !== '' && !current,
        /**
         * What signs is not settled yet: the remembered route is still being read, or one is
         * remembered and its plan is still being made. A slide waits (an account with its own
         * key would otherwise sign with it before its remembered route is known).
         */
        settling: settlingNow,
        failed: current && state.failed,
        /** Whether reading again may change a refusal (a read that failed, a moved state). */
        retryable:
            (current && state.failed) ||
            (result !== null &&
                !result.ok &&
                routedRefusalRetryable(result.refusal, result.routes)),
        retry: () => setAttempt(count => count + 1),
        choices,
        selectedKey,
        /** The person's pick as hops: [] is the own key, null means nothing picked yet. */
        chosenHops: picked,
        choose,
        choosePrefix,
        chooseOwnKey,
        accountKindOf,
        fold,
        routes,
        /**
         * A multisig hop's threshold and signatory count, from the multisig's definition on
         * this phone — the words of its block in the route choice; null unknown.
         */
        thresholdOf,
        /** The account's default as the store holds it. */
        stored,
        /** The prefix behind the person's pick, as they made it; null without one. */
        chosenPrefix,
        /** The route a held repeat keeps to, while it is held. */
        repeatHops: mark ? markHops : null,
        /** The stored default signs this call: what a chooser opens on without a pick. */
        defaultLive,
        /** The call is already waiting on the multisig, and a marked repeat could be signed. */
        repeatable: Boolean(pendingAlready && !mark && probe?.key === key && probe.signable),
        // Repeated on the very route it already waits on, for as long as its mark lasts.
        repeat: () => {
            if (!pendingHops) return;
            setMarkHops(pendingHops);
            setMark(newRepeatMark());
        },
        /** The one-shot marker left when a read removed the set default. */
        removed,
        face,
        /** The route the current plan stood on, signed or refused; null while read or unread. */
        takenRoute:
            current && !state.failed ? (result?.ok ? result.plan.route : refusedRoute) : null,
    };
}
