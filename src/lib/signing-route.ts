/**
 * The route a Send or a Swap signs by (§7.3), as its review shows it: how a route dispatches,
 * the routes beside it and why one cannot be taken, and what the intent spends from the account
 * it acts for — in rao, from the very calls that are signed. Pure; `RouteLine` and the flows
 * draw it.
 */
import type { PublicKeyHex } from './proxy-relations';
import {
    forgetRoute,
    readRoutePreference,
    rememberRoute,
    type RouteHop,
} from './route-preferences';
import {
    routeMatchesPreference,
    routePreferenceOf,
    type ResolvedRoute,
    type RouteBlock,
} from './route-resolver';
import {
    isShortfall,
    routePreparesIntent,
    type ExecutionFunding,
    type RouteCosts,
} from './route-costs';
import type { IssueLine } from './signing-slider';
import type { RoutedPlanResult, RoutedRefusal } from './routed-signing';
import { delayWords, PAYER_UNKNOWN_SENTENCE, refusalSentence } from './account-operation';
import type { SwapCallPlan } from './swap/snapshot';
import { callsIn, type CallStructure, type CallValue } from './subtensor-call-decoder';
import { argOf } from './call-dispatch';
import { ROOT_NETUID } from './swap/types';
import { hasPriceGuard } from './swap/limit-price';
import { raoToTaoString } from './swap/amount';
import { groupThousands } from './group-thousands';
import { TAO_SYMBOL } from './format-utils';
import { CHECKING_ON_CHAIN } from './pending-transactions';
import {
    SHIELD_ROUTED_REFUSAL,
    SITE_CONTROL_REFUSAL,
    OLD_SITE_REFUSAL,
} from './walletconnect/site-signers';

/** How a route reaches the chain: the account's own key, at once, after a delay, or by approvals. */
export type SigningRouteMode = 'own-key' | 'immediate' | 'collect' | 'announce';

export function signingRouteModeOf(route: Pick<ResolvedRoute, 'hops' | 'modes'>): SigningRouteMode {
    if (route.hops.length === 0) return 'own-key';
    if (route.modes.includes('collect')) return 'collect';
    if (route.modes.includes('announce')) return 'announce';
    return 'immediate';
}

/** One route the review may take, as its alternatives list shows it. */
export interface SigningRouteChoice {
    /** The route's identity (§10.11): its hops, serialised; '' for the account's own key. */
    readonly key: string;
    readonly hops: readonly RouteHop[];
    /** Every account on it, target first, leaf last. */
    readonly accounts: readonly PublicKeyHex[];
    readonly leaf: PublicKeyHex;
    readonly mode: SigningRouteMode;
    /** Why it cannot be taken now, in a line; null when it can. */
    readonly reason: string | null;
}

export const signingRouteKey = (hops: readonly RouteHop[]): string =>
    hops.length === 0 ? '' : JSON.stringify(hops);

/**
 * Every route found, in the resolver's order (the own key first, as the fewest hops), each
 * with the reason it cannot be taken. `refuse` adds a flow's own reason for a route the chain
 * would take (a swap that may run late must carry its price limit).
 */
export function signingRouteChoices(
    routes: readonly ResolvedRoute[],
    labelOf: (account: PublicKeyHex) => string,
    refuse: (route: ResolvedRoute) => string | null = () => null
): SigningRouteChoice[] {
    return routes.map(route => ({
        key: signingRouteKey(route.hops),
        hops: route.hops,
        accounts: route.accounts,
        leaf: route.leaf,
        mode: signingRouteModeOf(route),
        reason: route.block ? signingRouteBlockReason(route.block, labelOf) : refuse(route),
    }));
}

/** The route a planned review stands on: the plan's, the own key's, or none yet. */
export function plannedRouteKey(result: RoutedPlanResult | null): string | null {
    if (!result) return null;
    if (result.ok) return signingRouteKey(result.plan.route.hops);
    return result.refusal.kind === 'direct' ? '' : null;
}

/** Why a veto or a run is never sent through a delayed proxy (`delayedVetoSentence`). */
export const DELAYED_VETO_SENTENCE =
    'Through a delayed proxy this would have to wait, and the call it stops could run first.';

/**
 * Why a route cannot be taken, in the words §7.3 asks for: the type forbids this call, it needs
 * an announcement, the relation is gone — and the 0.5 τ strictness of a SmallTransfer proxy,
 * with its limit (§7.9.4).
 */
export function signingRouteBlockReason(
    block: RouteBlock,
    labelOf: (account: PublicKeyHex) => string
): string {
    switch (block.kind) {
        case 'collect-in-collect':
            return 'Two waiting multisigs cannot open a new operation on one route: open it as the first multisig; the signatory multisig then approves it from Pending.';
        case 'announce-outside-collect':
            return 'A multisig’s signatory cannot sign through a delayed proxy.';
        case 'announce-twice':
            return 'Two delayed proxies cannot share a route.';
        case 'veto-would-wait':
            return DELAYED_VETO_SENTENCE;
        case 'shield-under-route':
            return 'MEV Shield never runs inside a proxy.';
        case 'unbuildable':
            return 'The calls on this route could not be built.';
        case 'payer-unknown':
            return PAYER_UNKNOWN_SENTENCE;
        case 'already-announced':
            return `${labelOf(block.delegate)} has already announced this very call.`;
        case 'too-many-announcements':
            return `${labelOf(block.delegate)} has too many announcements open.`;
        case 'refused': {
            const verdict = block.verdict;
            if (verdict.allowed) return 'This route cannot be used for this.';
            switch (verdict.reason) {
                case 'filtered':
                    // The limit is in the call's own unit: TAO for a transfer, alpha for stake.
                    return verdict.limit !== undefined
                        ? `Its proxy type moves less than ${groupThousands(raoToTaoString(verdict.limit))} ${verdict.limitUnit === 'alpha' ? 'α' : TAO_SYMBOL} at a time.`
                        : 'Its proxy type does not allow this.';
                case 'deprecated-type':
                    return 'Its proxy type is retired and allows nothing.';
                case 'not-a-proxy':
                    return 'The proxy is gone.';
                case 'unannounced':
                    return 'It must be announced first.';
                case 'superset':
                    return 'A proxy can only grant the types it holds itself.';
                case 'any-only':
                    return 'Only an Any proxy can do this.';
                case 'nested-batch':
                    return 'The chain refuses a batch inside this batch.';
                case 'safe-mode':
                    return 'The chain is in safe mode.';
                case 'root-only':
                    return 'Only the network itself can do this.';
                case 'invalid-call':
                    return 'The chain would refuse this call.';
                case 'state-unknown':
                    return 'Part of the route could not be read. Try again.';
                case 'coldkey-swap':
                    return 'A coldkey swap or its lock stops this route.';
                case 'unknown-call':
                case 'unknown-argument':
                case 'unknown-type':
                case 'too-deep':
                    return 'This route could not be checked against the proxy rules.';
            }
        }
    }
}

/**
 * What a swap spends from the free TAO of the account it acts for: the amounts its stakes take,
 * from the calls that are signed. Selling and moving spend stake, not free TAO.
 */
export function swapIntentSpendRao(calls: readonly SwapCallPlan[]): bigint {
    return calls.reduce(
        (sum, call) =>
            call.call === 'addStake' || call.call === 'addStakeLimit' ? sum + call.amountRao : sum,
        0n
    );
}

/** A call that moves stake, as a late run judges it: the chain's own name and terms. */
export interface StakeCallTerms {
    /** `add_stake`, `move_stake_limit`, … */
    readonly call: string;
    readonly netuid?: number;
    readonly originNetuid?: number;
    readonly destinationNetuid?: number;
    /** The price limit as the chain reads it; null when the call has none. */
    readonly limitPrice?: string | null;
    readonly allowPartial?: boolean;
}

/**
 * Whether one stake call may run late without harm — the one rule a swap and a site's
 * call both go through: it carries a price limit and fills whole, or moves nothing a price
 * could move (Root, a change within one subnet). Any other stake call may not.
 */
export function stakeCallRunsSafelyLate(terms: StakeCallTerms): boolean {
    switch (terms.call) {
        case 'add_stake':
        case 'remove_stake':
            return terms.netuid === ROOT_NETUID;
        case 'move_stake':
        case 'transfer_stake':
        case 'swap_stake':
            return (
                terms.originNetuid !== undefined && terms.originNetuid === terms.destinationNetuid
            );
        // A limit that is a real price, not the sentinel that means any price.
        case 'remove_stake_full_limit':
            return hasPriceGuard(terms.limitPrice ?? null);
        case 'add_stake_limit':
        case 'remove_stake_limit':
        case 'swap_stake_limit':
        case 'move_stake_limit':
            return hasPriceGuard(terms.limitPrice ?? null) && terms.allowPartial === false;
        // Buys the shortfall at its limit, fill or kill: guarded by a real limit alone.
        case 'add_collateral':
            return hasPriceGuard(terms.limitPrice ?? null);
        default:
            return false;
    }
}

const SWAP_CALL_NAMES: Record<SwapCallPlan['call'], string> = {
    addStake: 'add_stake',
    addStakeLimit: 'add_stake_limit',
    removeStake: 'remove_stake',
    removeStakeLimit: 'remove_stake_limit',
    removeStakeFullLimit: 'remove_stake_full_limit',
    swapStakeLimit: 'swap_stake_limit',
    moveStake: 'move_stake',
    moveStakeLimit: 'move_stake_limit',
};

/**
 * Whether a swap may run late without harm, call by call (`stakeCallRunsSafelyLate`).
 * Only such a swap goes through a route that waits for approvals or a delay.
 */
export function swapRunsSafelyLate(calls: readonly SwapCallPlan[]): boolean {
    return (
        calls.length > 0 &&
        calls.every(call =>
            stakeCallRunsSafelyLate({
                call: SWAP_CALL_NAMES[call.call],
                ...('netuid' in call ? { netuid: call.netuid } : {}),
                ...('originNetuid' in call
                    ? { originNetuid: call.originNetuid, destinationNetuid: call.destinationNetuid }
                    : {}),
                ...('limitPriceRao' in call ? { limitPrice: call.limitPriceRao } : {}),
                ...('allowPartial' in call ? { allowPartial: call.allowPartial } : {}),
            })
        )
    );
}

/** Calls that only wrap others and run them at once: what they carry is what is judged. */
const WRAPPERS = new Set([
    'Utility.batch',
    'Utility.batch_all',
    'Utility.force_batch',
    'Proxy.proxy',
    'Multisig.as_multi_threshold_1',
]);
/** A site's own step that leaves the rest for later: never started in the app for it. */
const SITE_STEPS = new Set([
    'Proxy.announce',
    'Proxy.proxy_announced',
    'Multisig.as_multi',
    'Multisig.approve_as_multi',
    'Multisig.cancel_as_multi',
    // Runs the crowdloan's stored call, whatever it is, whenever it is finalized.
    'Crowdloan.finalize',
]);
/** Pallets whose calls cannot be read for what they move, or trade at a price: never late. */
const OPAQUE_PALLETS = new Set([
    'EVM',
    'Ethereum',
    'Contracts',
    'LimitOrders',
    'Swap',
    'AlphaAssets',
]);
/**
 * Stake calls the chain prices that `stakeCallRunsSafelyLate` judges; `add_collateral` buys the
 * shortfall at its limit, fill or kill. Every other SubtensorModule call that moves stake, alpha
 * or a burn — or sells at the market (`claim_root*`) — is not run late.
 */
const PRICED_NAME =
    /stake|alpha|basket|register|swap|liquidity|order|burn|recycle|collateral|claim_root/i;

/** Storage-only lock changes stay conservative on routes that wait. */
const LOCK_CALLS = new Set(['lock_stake', 'move_lock', 'set_perpetual_lock']);

const netuidOf = (value: CallValue | undefined): number | undefined =>
    value?.kind === 'int' ? Number(value.value) : undefined;
const U64_MAX = (1n << 64n) - 1n;
/** A price limit as a guard: none, zero or the u64 ceiling all mean "any price" (null). */
function priceOf(value: CallValue | undefined): string | null {
    const int =
        value?.kind === 'int'
            ? value.value
            : value?.kind === 'some' && value.value.kind === 'int'
              ? value.value.value
              : null;
    return int === null || int === U64_MAX ? null : int.toString();
}

/**
 * Whether a call, anywhere in it, could cost an account its control: all its proxies removed,
 * an `Any` proxy removed, a pure proxy destroyed (§10.4). For an account this phone holds no key
 * for, the app does these itself, where it checks first — never for a site through a route.
 */
export function callRemovesControl(call: CallStructure): boolean {
    if (call.pallet === 'Proxy') {
        if (call.call === 'remove_proxies' || call.call === 'kill_pure') return true;
        if (call.call === 'remove_proxy') {
            const type = argOf(call, 'proxy_type');
            if (type?.kind !== 'variant' || type.name === 'Any') return true;
        }
    }
    return call.args.some(arg => callsIn(arg.value).some(callRemovesControl));
}

/**
 * What a site's call for a routed account is refused for, read before any route is: MEV Shield
 * anywhere in it, or anything that could cost an account its control (§10.4) — for every
 * routed account, a multisig's too: another signatory's client would run it unchecked. Null:
 * neither. Pure.
 */
export function siteRoutedCallRefusal(call: CallStructure): string | null {
    if (call.pallet === 'MevShield' || callTouchesShield(call)) return SHIELD_ROUTED_REFUSAL;
    if (callRemovesControl(call)) return SITE_CONTROL_REFUSAL;
    return null;
}

/** Whether a call, or any call it carries, is MEV Shield's: never through a route. */
export function callTouchesShield(call: CallStructure): boolean {
    return (
        call.pallet === 'MevShield' ||
        call.args.some(arg => callsIn(arg.value).some(callTouchesShield))
    );
}

/**
 * Whether a site's call may be started in the app through a route that waits:
 * `safe` — it moves no price, or every stake call in it carries a real price limit and fills
 * whole; `late` — a stake call in it trades at whatever price it meets when it runs; `hold` —
 * anything else a waiting route does not take: the site's own steps (an announcement, a multisig
 * approval), a call carrying calls in a container not known to run them at once, a pallet whose
 * calls cannot be read for what they move, a stake or alpha call this rule does not know.
 */
export function siteCallLateVerdict(call: CallStructure): 'safe' | 'late' | 'hold' {
    const name = `${call.pallet}.${call.call}`;
    if (SITE_STEPS.has(name)) return 'hold';
    const carried = call.args.flatMap(arg => callsIn(arg.value));
    if (WRAPPERS.has(name)) {
        if (carried.length === 0) return 'hold';
        const verdicts = carried.map(siteCallLateVerdict);
        return verdicts.includes('hold') ? 'hold' : verdicts.includes('late') ? 'late' : 'safe';
    }
    // A call that carries calls it does not run at once — a derivative, a fallback, a crowdloan's
    // call — is not judged by its own name.
    if (carried.length > 0 || OPAQUE_PALLETS.has(call.pallet)) return 'hold';
    if (call.pallet === 'SubtensorModule' && LOCK_CALLS.has(call.call)) return 'hold';
    if (call.pallet === 'SubtensorModule' && PRICED_NAME.test(call.call)) {
        const terms = {
            call: call.call,
            netuid: netuidOf(argOf(call, 'netuid')),
            originNetuid: netuidOf(argOf(call, 'origin_netuid')),
            destinationNetuid: netuidOf(argOf(call, 'destination_netuid')),
            limitPrice: priceOf(argOf(call, 'limit_price')),
            allowPartial: (() => {
                const value = argOf(call, 'allow_partial');
                return value?.kind === 'bool' ? value.value : undefined;
            })(),
        };
        if (!KNOWN_STAKE_CALLS.has(call.call)) return 'hold';
        return stakeCallRunsSafelyLate(terms) ? 'safe' : 'late';
    }
    return 'safe';
}

/** The stake calls `stakeCallRunsSafelyLate` has terms for. */
const KNOWN_STAKE_CALLS = new Set([
    'add_stake',
    'remove_stake',
    'move_stake',
    'transfer_stake',
    'swap_stake',
    'add_stake_limit',
    'remove_stake_limit',
    'swap_stake_limit',
    'move_stake_limit',
    'remove_stake_full_limit',
    'add_collateral',
]);

/** Why a site's call is not started in the app through a route that waits. */
export const SITE_LATE_REFUSAL =
    'A transaction that waits must keep its price limit and fill whole.';
export const SITE_STEP_REFUSAL = 'This transaction cannot wait for approvals or a delay.';

/** A swap refused for waiting only because it may fill in part: the setting cures it. */
export function swapLateFillsInPart(calls: readonly SwapCallPlan[]): boolean {
    return calls.some(call => 'allowPartial' in call && call.allowPartial);
}

/** The slider's word for a swap that may not wait, from the very call that refuses it. */
export function swapLateWord(calls: readonly SwapCallPlan[]): string {
    return swapLateFillsInPart(calls) ? 'Turn off partial fill' : 'No price limit here';
}

/** The reason a waiting route is refused for a swap that may not run late. */
export const SWAP_LATE_REFUSAL = 'A swap that waits must keep its price limit and fill whole.';

/**
 * Why a route refuses this signature, in a line: a blocked route says what blocks it in the
 * words of its own list (§7.3); when no route can sign, what blocks the one the route line shows
 * — the first through another account, in the plan's order (`routes`; the others say theirs
 * when the line is opened); anything else as every routed signature says it.
 */
export function routedRefusalSentence(
    refusal: RoutedRefusal,
    labelOf: (account: PublicKeyHex) => string,
    routes?: readonly ResolvedRoute[]
): string {
    if (refusal.kind === 'blocked') return signingRouteBlockReason(refusal.block, labelOf);
    if (refusal.kind === 'no-signable-route') {
        const shown = routes?.find(route => route.hops.length > 0);
        if (shown?.block) return signingRouteBlockReason(shown.block, labelOf);
    }
    return refusalSentence(refusal, labelOf);
}

/** The reviewed execution's funding word and cause stay together, including its live wait. */
export function executionFundingIssue(
    result: ExecutionFunding | null,
    labelOf: (account: PublicKeyHex) => string
): IssueLine | null {
    if (result === null)
        return {
            word: 'Checking available TAO…',
            cause: 'wait',
            helpTopic: 'pending-execution-funding',
        };
    if (result.kind === 'sufficient') return null;
    const word =
        result.kind === 'shortfall'
            ? `Not enough TAO on ${labelOf(result.account)}`
            : result.kind === 'unsupported'
              ? 'This call’s TAO requirements cannot be checked.'
              : 'Could not verify available TAO. Refresh and review again.';
    return { word, cause: 'blocker', helpTopic: 'pending-execution-funding' };
}

/**
 * The same refusal as a slider's word, one short line beside the sentence the notice above it
 * gives (`routedRefusalSentence`), following the very branch the sentence takes: the route the
 * line shows when no route can sign; a shortfall before anything else in what it costs.
 */
export function routedRefusalWord(
    refusal: RoutedRefusal,
    labelOf: (account: PublicKeyHex) => string,
    routes?: readonly ResolvedRoute[]
): string {
    switch (refusal.kind) {
        case 'blocked':
            return routeBlockWord(refusal.block);
        case 'no-signable-route': {
            const shown = routes?.find(route => route.hops.length > 0);
            return shown?.block ? routeBlockWord(shown.block) : 'No route allows this';
        }
        case 'direct':
            // Never a slider's: `routedRefusalOf` leaves an account that signs itself out.
            return 'Signs for itself';
        case 'resolve':
            switch (refusal.refusal) {
                case 'no-route':
                    return 'No route allows this';
                case 'intent-unreadable':
                    return 'Route not supported';
                case 'search-truncated':
                    return 'Too many routes';
                case 'filters-unavailable':
                case 'table-spec-mismatch':
                case 'snapshot-mismatch':
                    return "Couldn't read route";
                default:
                    return unnamed(refusal.refusal, "Couldn't read route");
            }
        case 'chosen-gone':
        case 'conditions-changed':
            return 'Route changed';
        case 'guard':
            if (refusal.guard.kind === 'safe-mode') return 'Chain in safe mode';
            return refusal.guard.state === 'disputed'
                ? 'Coldkey disputed'
                : refusal.guard.state === 'locked'
                  ? 'Coldkey locked'
                  : 'Coldkey swap pending';
        case 'leaf-missing':
            return 'Signer not on this phone';
        case 'fee-unknown':
            return "Couldn't read route";
        case 'costs': {
            // The account short of TAO, named: the amount is not what is wrong.
            const short = refusal.blocks.find(isShortfall);
            if (short) return `Not enough TAO on ${labelOf(short.account)}`;
            return refusal.blocks.some(block => block.kind === 'balance-unknown')
                ? "Couldn't read route"
                : 'Route not supported';
        }
        case 'already-pending':
            return 'Already waiting';
        case 'in-flight':
            return CHECKING_ON_CHAIN;
        case 'operation':
            return OPERATION_WORDS[refusal.reason];
        default:
            return unnamed(refusal, "Couldn't read route");
    }
}

/**
 * A kind this build has no word for: a new one is named in its switch before it compiles
 * (`never`); at run time an unknown value reads as the closest general word.
 */
function unnamed(value: never, word: string): string {
    void value;
    return word;
}

const OPERATION_WORDS: Record<Extract<RoutedRefusal, { kind: 'operation' }>['reason'], string> = {
    gone: 'Operation gone',
    moved: 'Operation moved',
    'already-approved': 'Already approved',
    'not-enough-approvals': 'Needs more approvals',
    'not-depositor': 'Not the depositor',
};

/** A route block as a slider's word (`signingRouteBlockReason` gives its sentence). */
function routeBlockWord(block: RouteBlock): string {
    switch (block.kind) {
        case 'collect-in-collect':
        case 'announce-outside-collect':
        case 'announce-twice':
        case 'veto-would-wait':
        case 'shield-under-route':
            return 'Route not allowed';
        case 'unbuildable':
            return 'Route not supported';
        case 'payer-unknown':
            return "Couldn't read route";
        case 'already-announced':
            return 'Already waiting';
        case 'too-many-announcements':
            return 'Too many announcements';
        case 'refused': {
            const verdict = block.verdict;
            if (verdict.allowed) return 'Route not allowed';
            switch (verdict.reason) {
                case 'filtered':
                    return verdict.limit !== undefined
                        ? `Route limit under ${limitFigure(verdict.limit)} ${verdict.limitUnit === 'alpha' ? 'α' : TAO_SYMBOL}`
                        : 'Route not allowed';
                case 'not-a-proxy':
                    return 'Proxy is gone';
                case 'safe-mode':
                    return 'Chain in safe mode';
                case 'coldkey-swap':
                    return 'Coldkey swap pending';
                case 'state-unknown':
                    return "Couldn't read route";
                case 'unknown-call':
                case 'unknown-argument':
                case 'unknown-type':
                case 'too-deep':
                    return 'Route not supported';
                case 'deprecated-type':
                case 'unannounced':
                case 'superset':
                case 'any-only':
                case 'nested-batch':
                case 'root-only':
                case 'invalid-call':
                    return 'Route not allowed';
                default:
                    return unnamed(verdict.reason, 'Route not allowed');
            }
        }
        default:
            return unnamed(block, 'Route not allowed');
    }
}

/**
 * A limit as a word can carry it: two decimals at most, cut down — a shown limit never reads
 * more than the route lets through (Amount Invariant: presentation only).
 */
function limitFigure(rao: bigint): string {
    const [whole, fraction = ''] = raoToTaoString(rao).split('.');
    const kept = fraction.slice(0, 2).replace(/0+$/, '');
    return groupThousands(kept ? `${whole}.${kept}` : whole);
}

/**
 * Whether a Send or a Swap signs through a route: always for a routed account, and for one with
 * its own key only when a route other than that key is picked or remembered.
 */
export function signsThroughRoute(
    offered: boolean,
    routed: boolean,
    selectedKey: string | null
): boolean {
    return offered && (routed || (selectedKey !== null && selectedKey !== ''));
}

/** The refusal a plan came back with — none while it is read, nor when the account signs itself. */
export function routedRefusalOf(result: RoutedPlanResult | null): RoutedRefusal | null {
    return result && !result.ok && result.refusal.kind !== 'direct' ? result.refusal : null;
}

/** Whether a refusal is the route's costs falling short on this very account. */
export function shortOnAccount(
    refusal: RoutedRefusal | null,
    account: PublicKeyHex | null
): boolean {
    return (
        refusal?.kind === 'costs' &&
        refusal.blocks.some(block => isShortfall(block) && block.account === account)
    );
}

/** Whether reading the chain again may change the answer — a read that failed, a moved state. */
export function routedRefusalRetryable(
    refusal: RoutedRefusal,
    routes?: readonly ResolvedRoute[]
): boolean {
    switch (refusal.kind) {
        case 'no-signable-route': {
            // The route the line shows decides, as it decides the sentence and the word.
            const shown = routes?.find(route => route.hops.length > 0);
            return shown?.block ? routeBlockRetryable(shown.block) : false;
        }
        case 'fee-unknown':
        case 'conditions-changed':
        case 'chosen-gone':
        case 'in-flight':
            return true;
        case 'resolve':
            return (
                refusal.refusal !== 'no-route' &&
                refusal.refusal !== 'intent-unreadable' &&
                refusal.refusal !== 'search-truncated'
            );
        case 'costs':
            // A shortfall comes first, as in its sentence: reading again does not cure it.
            return (
                !refusal.blocks.some(isShortfall) &&
                refusal.blocks.some(block => block.kind === 'balance-unknown')
            );
        case 'blocked':
            return routeBlockRetryable(refusal.block);
        default:
            return false;
    }
}

/** Whether a route block is a read that may come out otherwise next time. */
function routeBlockRetryable(block: RouteBlock): boolean {
    return (
        block.kind === 'payer-unknown' ||
        (block.kind === 'refused' &&
            !block.verdict.allowed &&
            block.verdict.reason === 'state-unknown')
    );
}

/**
 * The most a transfer through a route may send: what the target can spend, less what else
 * it pays on that route — its fee only where it pays it — as the plan itself counts it (its
 * own amount line taken out, not the amount typed since). Rounds down, as a limit does.
 */
export function routedTransferMaxRao(
    costs: RouteCosts,
    target: PublicKeyHex,
    targetSpendableRao: bigint
): bigint {
    const need = costs.byAccount.get(target)?.need ?? 0n;
    const sent = costs.lines
        .filter(line => line.account === target && line.kind === 'intent-spend')
        .reduce((sum, line) => sum + line.rao, 0n);
    const besides = need > sent ? need - sent : 0n;
    return targetSpendableRao > besides ? targetSpendableRao - besides : 0n;
}

/**
 * What a route that waits does on the slide, in a line: it opens an operation for the
 * signatories, or announces the call, which is run from Pending once its delay has passed.
 * Null for a route that signs the call itself.
 */
export function routeWaitsSentence(route: Pick<ResolvedRoute, 'hops' | 'stages'>): string | null {
    const first = route.stages[0]?.kind;
    const wait = routeAnnounceWait(route);
    // A multisig that announces as a delegate: approved, the call is announced.
    if (first === 'open-multisig' && wait) {
        return `Opens an operation; once approved, it is announced. Run it from Pending after ${wait}.`;
    }
    if (first === 'open-multisig') return 'Opens an operation for the signatories to approve.';
    // A signatory that is a multisig: the operation opened collects a step on one already open.
    if (first === 'open-step') return 'Opens a second operation for the signatories to approve.';
    if (first !== 'announce') return null;
    return `Announces it; run it from Pending after ${wait}.`;
}

/**
 * How long an announcing route waits before its call can run ("1 day"), said on its
 * "Fee later" cost line — counted from the announcement, which a multisig makes at its
 * last approval; null for a route that does not announce.
 */
export function routeAnnounceWait(route: Pick<ResolvedRoute, 'hops' | 'stages'>): string | null {
    const announces = route.stages.some(
        stage => stage.kind === 'announce' || stage.announcement !== undefined
    );
    if (!announces) return null;
    return delayWords(
        Math.max(0, ...route.hops.map(hop => (hop.kind === 'proxy' ? hop.delay : 0)))
    );
}

/**
 * Keeps the chooser's word on the default: on, the chosen chain is remembered with its face —
 * the own key without a payer, so another account paying a call's fee never dismisses it; off,
 * a stored default that chain matches is forgotten, any other stays. True only when the store
 * was written; a preference is a convenience, so failures are swallowed.
 */
export async function keepChosenRoute(input: {
    readonly account: string;
    readonly route: ResolvedRoute;
    readonly remember: boolean;
    /** The chooser's word; the completed chain is used only for its signing face. */
    readonly prefix?: readonly RouteHop[];
}): Promise<boolean> {
    try {
        if (input.remember) {
            const { payer, ...face } = routePreferenceOf(input.route);
            return await rememberRoute(input.account, {
                ...(input.route.hops.length === 0 ? face : { ...face, payer }),
                prefix: input.prefix ?? input.route.hops,
            });
        }
        const stored = await readRoutePreference(input.account);
        if (stored && routeMatchesPreference(input.route, stored)) {
            return await forgetRoute(input.account);
        }
        return false;
    } catch (error) {
        console.warn('[signing-route] could not keep the route choice:', error);
        return false;
    }
}

/**
 * A route the site's call does not go through: an instant route hands back a signed
 * transaction the site must accept (`withSignedTransaction`); a waiting route goes only with a
 * call that may run late — the planner then takes one that does. A Ledger leaf goes like any
 * other: its own mode1 payload with the proof, under the same `withSignedTransaction` rule.
 */
export function siteRouteFlowRefusal(
    route: ResolvedRoute,
    structure: CallStructure | null,
    withSignedTransaction: boolean
): string | null {
    if (route.hops.length > 0 && !withSignedTransaction) return OLD_SITE_REFUSAL;
    const mode = signingRouteModeOf(route);
    if (mode !== 'collect' && mode !== 'announce') return null;
    const verdict = structure ? siteCallLateVerdict(structure) : 'late';
    return verdict === 'safe' ? null : verdict === 'late' ? SITE_LATE_REFUSAL : SITE_STEP_REFUSAL;
}

/** A site's request on a route that waits, in one line: what it waits for, and who starts it. */
export function siteRouteWaitsSentence(route: Pick<ResolvedRoute, 'hops' | 'stages'>): string {
    const wait = routeAnnounceWait(route);
    if (route.stages[0]?.kind === 'open-multisig') {
        return wait
            ? `This route waits for approvals, then ${wait}: TAOApp can start it.`
            : 'This route waits for approvals: TAOApp can start it.';
    }
    if (route.stages[0]?.kind !== 'announce') {
        return 'This route waits for approvals: TAOApp can start it.';
    }
    return `This route waits ${wait}: TAOApp can start it.`;
}

/**
 * The strict amount limit (SmallTransfer) a transfer stays under on the route in use: the
 * plan's own; a refused route's, when the route in use is the one refused; and when no route
 * can sign at all, the strictest of their refusals. Another route's limit never counts.
 */
export function routeAmountLimitRao(
    shown: RoutedPlanResult | null,
    selectedKey: string | null
): bigint | null {
    if (!shown) return null;
    if (shown.ok) return shown.plan.amountLimitRao;
    const limitOf = (route: ResolvedRoute) =>
        route.block?.kind === 'refused' && !route.block.verdict.allowed
            ? (route.block.verdict.limit ?? null)
            : null;
    const routes = shown.routes ?? [];
    if (shown.refusal.kind === 'no-signable-route') {
        return routes.reduce<bigint | null>((strictest, route) => {
            const limit = limitOf(route);
            return limit !== null && (strictest === null || limit < strictest) ? limit : strictest;
        }, null);
    }
    const inUse = routes.find(route => signingRouteKey(route.hops) === selectedKey);
    return inUse ? limitOf(inUse) : null;
}

/**
 * MAX of a send through a route: what the account can spend there, and under a SmallTransfer
 * limit strictly below it — still offered when the amount already went past the limit and the
 * plan, refused, has no figures yet, and then never above the account's own balance
 * (`spendableRao`). Null when neither is known.
 */
export function routedSendMaxRao(input: {
    readonly routedMaxRao: bigint | null;
    readonly routeLimitRao: bigint | null;
    /** What the account itself can spend, as its balance reads: the cap without figures. */
    readonly spendableRao?: bigint | null;
}): bigint | null {
    const min = (a: bigint, b: bigint) => (a < b ? a : b);
    const underLimit = input.routeLimitRao !== null ? input.routeLimitRao - 1n : null;
    if (underLimit === null) return input.routedMaxRao;
    if (input.routedMaxRao !== null) return min(input.routedMaxRao, underLimit);
    return input.spendableRao != null ? min(input.spendableRao, underLimit) : underLimit;
}

/** Only a current accepted plan may defer the intent's amount; shown plans are display only. */
export function routeAmountWaits(
    plan: { readonly route: ResolvedRoute; readonly costs: RouteCosts } | null
): boolean {
    return plan?.costs.intentRunsNow === false && routePreparesIntent(plan.route);
}

/**
 * How much an amount signed through a route may be — Send's and Swap's one rule, their shares
 * and MAX taken from it. `spendMaxRao`: what the account it acts for can spend, as the plan
 * read its balance, less what else it pays on the route (`routedTransferMaxRao`); null until
 * the route's costs are read. `maxRao`: that, under a SmallTransfer limit strictly below it
 * (`routedSendMaxRao`). The costs are the plan shown's, or a refusal's that still counted them.
 */
export function routedSpendLimit(input: {
    readonly plan: { readonly costs: RouteCosts } | null;
    readonly refusal: RoutedRefusal | null;
    readonly target: PublicKeyHex | null;
    /** What the account itself can spend, as its balance reads. */
    readonly spendableRao: bigint | null;
    readonly routeLimitRao?: bigint | null;
}): { readonly costs: RouteCosts | undefined; spendMaxRao: bigint | null; maxRao: bigint | null } {
    const costs =
        input.plan?.costs ?? (input.refusal?.kind === 'costs' ? input.refusal.costs : undefined);
    const planSpendable =
        (input.target !== null ? costs?.byAccount.get(input.target)?.spendable : undefined) ??
        costs?.targetSpendable ??
        input.spendableRao;
    const spendMaxRao =
        costs && input.target !== null && planSpendable !== null
            ? routedTransferMaxRao(costs, input.target, planSpendable)
            : null;
    return {
        costs,
        spendMaxRao,
        maxRao: routedSendMaxRao({
            routedMaxRao: spendMaxRao,
            routeLimitRao: input.routeLimitRao ?? null,
            spendableRao: input.spendableRao,
        }),
    };
}
