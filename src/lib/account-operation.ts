/**
 * One operation on the account in view (§7.6) — a proxy added or removed, a pure proxy created,
 * handed over or removed — as the call it signs, the words its review and journal use, and why
 * a route refuses it. Pure; `AccountOperationScreen` draws it.
 */
import type { IssueLine } from '@/src/lib/signing-slider';
import { isInAppSource, type StoredWallet, type TransactionMethod } from '@/src/types/wallet';
import type { AccountChange } from './account-change';
import type { PendingTransaction } from './pending-transactions';
import type { OperationRefusal, RoutedPlanResult, RoutedRefusal } from './routed-signing';
import type { HopMode, ResolveRefusal, ResolvedRoute, RouteBlock } from './route-resolver';
import type { FoldNode } from './route-fold';
import type { DenyReason } from './proxy-filter-evaluator';
import { isShortfall } from './route-costs';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import type { ProxyFilterTable } from './proxy-filters';
import { groupThousands } from './group-thousands';
import { isSameAccount } from './address-format';
import { announcementClearers, announcementItemKey } from './pending-center';
import type { OpenAnnouncement } from './proxy-account-state';
import {
    createPureMethod,
    killPureMethod,
    KILL_BLOCK_WORDS,
    PURE_PROXY_TYPE,
    removesLastController,
    rotationMethod,
} from './pure-flows';
import { signerDescriptorOf } from './signer-descriptor';
import { leafKindOf, routedGuardSentence } from './routed-signing';
import type { TransactionStory } from './transaction-copy';
import type { HelpTopicId } from './help-topics';

/**
 * Whether this phone acts as an account: a key here (in the app or on its Ledger), or an account
 * it signs for through a route (a multisig, a pure, a proxy row) — never one it only watches.
 */
export function actsHere(wallets: readonly StoredWallet[], account: string): boolean {
    return wallets.some(
        wallet =>
            isSameAccount(wallet.address, account) &&
            (isInAppSource(wallet.source) ||
                wallet.source === 'ledger' ||
                signerDescriptorOf(wallet) !== null)
    );
}

/**
 * Whether an account's only full-control proxy is kept from removal here: a pure proxy, and any
 * account this phone holds no key for unless its address proves it a multisig (which still
 * signs through its signatories) — a pure not known as such would be lost for good (§10.4).
 */
export function guardsLastController(account: StoredWallet): boolean {
    const kind = signerDescriptorOf(account)?.kind;
    const holdsKey = isInAppSource(account.source) || account.source === 'ledger';
    return !holdsKey && kind !== 'multisig';
}

/** What an operation hands to another account: the proxy it adds, or a hand-over's `Any`. */
export function grantOf(
    operation: AccountOperation
): { readonly delegate: PublicKeyHex; readonly proxyType: string } | null {
    if (operation.op === 'add-proxy') {
        return { delegate: operation.delegate, proxyType: operation.proxyType };
    }
    if (operation.op === 'hand-over') return { delegate: operation.to, proxyType: PURE_PROXY_TYPE };
    return null;
}

/**
 * Whether a route may destroy a pure proxy (§9): at once, or through its controller's announce
 * flow — this phone runs the announcement and reads what the pure holds again, on the head and
 * the finalized block, right before it does. Never through a multisig waiting for approvals:
 * another signatory's client would run the final approval on a check long past.
 */
export function killRouteAllowed(route: { readonly modes: readonly HopMode[] }): boolean {
    // Judged on the route's steps, so a route that could not be built is judged too.
    return route.modes.every(mode => mode !== 'collect');
}

/** Why a removal refuses a route through a multisig, in the words its page and the removal view say. */
export const MULTISIG_ROUTE_WORDS = {
    'kill-pure': 'A pure proxy is not removed through a multisig waiting for approvals.',
    'give-up-proxy': 'Only a multisig waiting for approvals reaches it.',
} as const;

/** Blocks, at the measured 12 s a block. */
export const DELAY_PRESETS = [
    { value: 0, label: 'None' },
    { value: 7_200, label: '1 day' },
    { value: 50_400, label: '1 week' },
] as const;

/** A proxy's delay is a block count the chain keeps as a u32. */
export const MAX_DELAY_BLOCKS = 4_294_967_295;

/** A relation's delay in words: "1 day" for a preset, else its blocks, grouped. */
export function delayWords(blocks: number): string {
    const preset = DELAY_PRESETS.find(entry => entry.value === blocks);
    return preset ? preset.label : `${groupThousands(String(blocks))} blocks`;
}

/**
 * "Staking", "Any · 1 day to wait", "Any · 1,000 blocks to wait"; a type the runtime retired
 * allows nothing and can only be removed (§7.9.5): "NonCritical · 1 day to wait · Retired,
 * remove only" — its delay kept, as it tells two such relations apart.
 */
export function relationNote(proxyType: string, delay: number, retired = false): string {
    const kind = delay > 0 ? `${proxyType} · ${delayWords(delay)} to wait` : proxyType;
    return retired ? `${kind} · Retired, remove only` : kind;
}

/** Whether the runtime keeps `proxyType` for old relations only; unknown while unread. */
export function isRetiredType(table: ProxyFilterTable | null, proxyType: string): boolean {
    return table?.types.find(type => type.name === proxyType)?.deprecated === true;
}

/** A relation exactly as the chain keeps it — how `remove_proxy` must name it. */
export interface ProxyTriple {
    readonly delegate: PublicKeyHex;
    readonly proxyType: string;
    readonly delay: number;
}

/**
 * What the chain already holds for a proxy about to be added (as the extension checks it):
 * the very relation (`add_proxy` would fail as a duplicate), or another type or delay for the
 * same delegate (a second relation beside it, said, not refused).
 */
export function addProxyCheck(
    relations: readonly ProxyTriple[],
    asked: ProxyTriple
): 'exists' | 'same-delegate' | null {
    const same = relations.filter(relation => relation.delegate === asked.delegate);
    if (
        same.some(
            relation => relation.proxyType === asked.proxyType && relation.delay === asked.delay
        )
    ) {
        return 'exists';
    }
    return same.length > 0 ? 'same-delegate' : null;
}

/**
 * The relations giving up a proxy ends: every one of the real's whose delegate is a key on
 * this phone — an in-app key or a Ledger. A multisig's, a pure's or another proxy's relation is
 * someone else's access and stays; it is ended one at a time under Proxy delegates on its page.
 */
export function giveUpRelations(
    relations: readonly ProxyTriple[],
    isKeyHere: (delegate: PublicKeyHex) => boolean
): ProxyTriple[] {
    return relations
        .filter(relation => isKeyHere(relation.delegate))
        .map(({ delegate, proxyType, delay }) => ({ delegate, proxyType, delay }));
}

/** Whose it is to end a proxy no route from here carries: its owner's. */
export function ownerOnlyWords(label: string): string {
    return `Only ${label}’s owner can end this proxy.`;
}

/**
 * Which of the evaluator's refusals nothing on this phone can change: the proxy pallet's and the
 * filters' own (a type's filter, a type it does not cover, an `Any`-only call, a retired type, no
 * such relation), and calls this app never signs. The rest pass: a guard (safe mode, a coldkey
 * swap), a state not read, an announcement not due, a relation gone between two reads.
 */
const DENIED_FOR_GOOD: Record<DenyReason, boolean> = {
    filtered: true,
    superset: true,
    'any-only': true,
    'deprecated-type': true,
    'not-a-proxy': true,
    'nested-batch': true,
    'root-only': true,
    'too-deep': true,
    'unknown-call': true,
    'unknown-argument': true,
    'unknown-type': true,
    unannounced: false,
    'safe-mode': false,
    'coldkey-swap': false,
    'state-unknown': false,
    'invalid-call': false,
};

/** Which route blocks nothing here can change: shapes this app never signs; the rest pass. */
const BLOCKED_FOR_GOOD: Record<Exclude<RouteBlock['kind'], 'refused'>, boolean> = {
    'collect-in-collect': true,
    'announce-outside-collect': true,
    'announce-twice': true,
    'veto-would-wait': true,
    'shield-under-route': true,
    unbuildable: true,
    'payer-unknown': false,
    'already-announced': false,
    'too-many-announcements': false,
};

/** Whether nothing on this phone can lift a route's block. */
export function refusedForGood(block: RouteBlock): boolean {
    return block.kind === 'refused'
        ? !block.verdict.allowed && DENIED_FOR_GOOD[block.verdict.reason]
        : BLOCKED_FOR_GOOD[block.kind];
}

/**
 * How a removal reaches its account from here, read from what its plan found: a route it may take
 * that signs, or is blocked only for the moment (`route`); none it may take, but one through a
 * multisig waiting for approvals (`multisig-only`); none at all (`none`); or not known — a search
 * refused before any route, a branch not read or cut at the depth cap, a Ledger here whose device
 * is not connected yet (`unknown`). One rule for the removal view and its operation page.
 */
export type RemovalReach = 'route' | 'multisig-only' | 'none' | 'unknown';

export function removalReach(
    planned: RoutedPlanResult,
    notConnected: (account: PublicKeyHex) => boolean
): RemovalReach {
    const routes = planned.ok ? planned.plan.routes : (planned.routes ?? []);
    const fold = planned.ok ? planned.plan.fold : planned.fold;
    const live = routes.filter(route => route.block === null || !refusedForGood(route.block));
    if (live.some(killRouteAllowed)) return 'route';
    if (!fold || mayReachUnseen(fold, notConnected)) return 'unknown';
    return live.length > 0 ? 'multisig-only' : 'none';
}

/** A branch of the chooser's tree that may still hold a route: not read, or a key not connected. */
function mayReachUnseen(node: FoldNode, notConnected: (account: PublicKeyHex) => boolean): boolean {
    return node.edges.some(
        edge =>
            edge.kind === 'unread' ||
            edge.kind === 'depth-capped' ||
            (edge.kind === 'dead-end' && notConnected(edge.account)) ||
            (edge.node !== null && mayReachUnseen(edge.node, notConnected))
    );
}

/** The Ledgers here whose device is not connected: no route signs through them yet. */
export function ledgersNotConnected(
    wallets: readonly StoredWallet[]
): (account: PublicKeyHex) => boolean {
    const keys = new Set(
        wallets
            .filter(wallet => wallet.source === 'ledger' && leafKindOf(wallet) === null)
            .map(wallet => publicKeyOf(wallet.address))
    );
    return account => keys.has(account);
}

/**
 * A give-up its plan refuses, said where the reach decides it: whose it is to end when no route
 * reaches it, the multisig words when only a multisig waiting for approvals does; any other
 * refusal is said as for every step.
 */
export function giveUpRefusal(
    planned: Extract<RoutedPlanResult, { ok: false }>,
    label: string,
    notConnected: (account: PublicKeyHex) => boolean
): string | null {
    switch (removalReach(planned, notConnected)) {
        case 'none':
            return ownerOnlyWords(label);
        case 'multisig-only':
            return MULTISIG_ROUTE_WORDS['give-up-proxy'];
        default:
            return null;
    }
}

/**
 * Where an open announcement's way out leads: the one announcement the removed
 * delegates hold against the real, or Pending when they hold more than one — one link needs one
 * item.
 */
export function announcingLink(
    open: readonly OpenAnnouncement[],
    real: PublicKeyHex,
    removed: readonly { readonly delegate: PublicKeyHex }[]
): { readonly kind: 'item'; readonly key: string } | { readonly kind: 'list' } | null {
    const delegates = new Set(removed.map(relation => relation.delegate));
    const theirs = open.filter(entry => delegates.has(entry.delegate));
    if (theirs.length === 0) return null;
    return theirs.length === 1
        ? { kind: 'item', key: announcementItemKey({ real, ...theirs[0] }) }
        : { kind: 'list' };
}

/** What stops ending relations from here, before any route is planned (§10.4). */
export type EndProxyBlock =
    /** Their removal leaves an account guarded here with no full-control proxy. */
    | 'last-controller'
    /** A delegate removed has an announcement still open against the account. */
    | 'announcing';

/**
 * Why these relations cannot be ended now, in the order said: one rule for the operation page
 * that signs it and the removal view that offers it, so the view never offers a step the page
 * refuses (2026-10-30). `guarded` is `guardsLastController` of the account.
 */
export function endProxyBlocks(input: {
    readonly relations: readonly ProxyTriple[];
    readonly removed: readonly ProxyTriple[];
    readonly guarded: boolean;
    readonly openAnnouncementsBy: ReadonlyMap<PublicKeyHex, number>;
}): EndProxyBlock[] {
    const blocks: EndProxyBlock[] = [];
    if (
        input.guarded &&
        input.removed.length > 0 &&
        removesLastController({
            isPure: true,
            relations: input.relations,
            removing: input.removed,
        })
    ) {
        blocks.push('last-controller');
    }
    if (announcingDelegates(input.openAnnouncementsBy, input.removed).length > 0) {
        blocks.push('announcing');
    }
    return blocks;
}

/** Each block in the words the page says it and the removal view repeats. */
export const END_PROXY_BLOCK_WORDS: Record<
    EndProxyBlock,
    { readonly text: string; readonly topic?: HelpTopicId }
> = {
    'last-controller': {
        text: 'It would be left with no full-control proxy.',
        topic: 'remove-last-controller',
    },
    announcing: { text: 'An announcement through it is still open.' },
};

/** An open announcement that keeps a removal, with the action that clears it from here. */
export function announcingWords(verb: 'reject' | 'withdraw' | null): string {
    const open = END_PROXY_BLOCK_WORDS.announcing.text;
    return verb === 'reject'
        ? `${open} Reject it first.`
        : verb === 'withdraw'
          ? `${open} Withdraw it first.`
          : open;
}

/**
 * Who clears the announcements that keep these relations, first as Pending offers it
 * (`announcementClearers`): the account's veto where it signs at once, else the delegate's
 * withdrawal where that signs at once. Null where they differ between announcements, or neither
 * side signs at once: its way out opens the item, and the item says what this phone can do.
 */
export function announcementVerb(
    open: readonly OpenAnnouncement[],
    real: PublicKeyHex,
    removed: readonly { readonly delegate: PublicKeyHex }[],
    signsAtOnce: (account: PublicKeyHex) => boolean
): 'reject' | 'withdraw' | null {
    const delegates = new Set(removed.map(relation => relation.delegate));
    const verbs = new Set(
        open
            .filter(entry => delegates.has(entry.delegate))
            .map(
                entry =>
                    announcementClearers({
                        real: signsAtOnce(real),
                        delegate: signsAtOnce(entry.delegate),
                    })[0] ?? null
            )
    );
    return verbs.size === 1 ? [...verbs][0] : null;
}

/**
 * Why a pure's ownership cannot be transferred now, whatever the form says, in the order said: one
 * rule for the menu that offers it and the page that signs it (2026-10-30), as the extension
 * hides it. A transfer is signed as the pure by one of its full-control proxies, so it needs one;
 * one this phone acts for; one not held by an announcement still open against it; and nothing
 * waiting through the pure, which the change of controller would strand.
 */
export type HandOverBlock = 'no-controller' | 'not-here' | 'announcing' | 'waiting';

export function handOverBlocks(input: {
    readonly relations: readonly { readonly delegate: PublicKeyHex; readonly proxyType: string }[];
    /** Whether this phone acts as an account (`actsHere`). */
    readonly actsHere: (account: PublicKeyHex) => boolean;
    readonly openAnnouncementsBy: ReadonlyMap<PublicKeyHex, number>;
    /** What waits through the pure in Pending; undefined while it is not read. */
    readonly waitingThrough?: number;
}): HandOverBlock[] {
    const controllers = input.relations.filter(relation => relation.proxyType === PURE_PROXY_TYPE);
    if (controllers.length === 0) return ['no-controller'];
    const blocks: HandOverBlock[] = [];
    const here = controllers.filter(relation => input.actsHere(relation.delegate));
    if (here.length === 0) blocks.push('not-here');
    if (announcingDelegates(input.openAnnouncementsBy, controllers).length === controllers.length) {
        blocks.push('announcing');
    }
    if ((input.waitingThrough ?? 0) > 0) blocks.push('waiting');
    return blocks;
}

/** Each, in the words the page says it and the menu repeats. */
export function handOverBlockWords(
    block: HandOverBlock,
    waitingThrough = 0
): { readonly text: string; readonly topic?: HelpTopicId } {
    switch (block) {
        case 'no-controller':
            return { text: HAND_OVER_BLOCK_WORDS };
        case 'not-here':
            return { text: KILL_BLOCK_WORDS['no-any-route'].text };
        case 'announcing':
            return END_PROXY_BLOCK_WORDS.announcing;
        case 'waiting':
            return {
                text: `${waitingThrough === 1 ? '1 item waits' : `${groupThousands(String(waitingThrough))} items wait`} through it in Pending.`,
            };
    }
}

/** Why there is nothing to transfer from at all. */
export const HAND_OVER_BLOCK_WORDS = 'It has no full-control proxy to transfer ownership from.';

/**
 * The form's own block, on the page alone: the controller it replaces has an announcement still
 * open against the pure, which would run after it is gone. Never `endProxyBlocks`: its
 * last-controller rule does not count the controller the same transfer adds.
 */
export function handOverFormBlocked(input: {
    readonly openAnnouncementsBy: ReadonlyMap<PublicKeyHex, number>;
    /** The controller removed with the transfer; null when the old one is kept. */
    readonly replaced: { readonly delegate: PublicKeyHex } | null;
}): boolean {
    return (
        input.replaced !== null &&
        announcingDelegates(input.openAnnouncementsBy, [input.replaced]).length > 0
    );
}

/** The delegates among those removed with an announcement still open against the real. */
export function announcingDelegates(
    openBy: ReadonlyMap<PublicKeyHex, number>,
    removed: readonly { readonly delegate: PublicKeyHex }[]
): PublicKeyHex[] {
    return [...new Set(removed.map(relation => relation.delegate))].filter(
        delegate => (openBy.get(delegate) ?? 0) > 0
    );
}

export type AccountOperation =
    | {
          readonly op: 'add-proxy';
          readonly delegate: PublicKeyHex;
          readonly proxyType: string;
          readonly delay: number;
      }
    | {
          readonly op: 'remove-proxy';
          readonly delegate: PublicKeyHex;
          readonly proxyType: string;
          readonly delay: number;
      }
    /** Every relation of the real to a key here, in one signature. */
    | { readonly op: 'give-up-proxy'; readonly relations: readonly ProxyTriple[] }
    /** `set_real_pays_fee`: whether this account pays its proxy's fees (decision 6). */
    | { readonly op: 'fee-consent'; readonly delegate: PublicKeyHex; readonly on: boolean }
    | { readonly op: 'create-pure'; readonly label: string }
    | {
          readonly op: 'hand-over';
          readonly from: PublicKeyHex;
          readonly fromDelay: number;
          readonly to: PublicKeyHex;
      }
    | {
          readonly op: 'kill-pure';
          readonly spawner: PublicKeyHex;
          readonly index: number;
          readonly height: number;
          readonly extIndex: number;
      };

/** The call the account in view signs for the operation. */
export function operationMethod(operation: AccountOperation): TransactionMethod {
    switch (operation.op) {
        case 'add-proxy':
        case 'remove-proxy':
            return proxyMethod(
                operation.op === 'add-proxy' ? 'add_proxy' : 'remove_proxy',
                operation
            );
        case 'give-up-proxy': {
            if (operation.relations.length === 0) throw new Error('Nothing to give up');
            const calls = operation.relations.map(relation =>
                proxyMethod('remove_proxy', relation)
            );
            // One relation is the call alone; more go in one `batch_all`, which
            // `proxy(real, batch_all(…))` carries past the nesting filter (runtime lib.rs 277-297).
            return calls.length === 1
                ? calls[0]
                : { moduleName: 'Utility', callName: 'batch_all', args: { calls } };
        }
        case 'fee-consent':
            return {
                moduleName: 'Proxy',
                callName: 'set_real_pays_fee',
                args: { delegate: operation.delegate, pays_fee: operation.on },
            };
        case 'create-pure':
            return createPureMethod();
        case 'hand-over':
            return rotationMethod({
                from: operation.from,
                fromDelay: operation.fromDelay,
                to: operation.to,
            });
        case 'kill-pure':
            return killPureMethod(operation);
    }
}

function proxyMethod(
    callName: 'add_proxy' | 'remove_proxy',
    relation: ProxyTriple
): TransactionMethod {
    return {
        moduleName: 'Proxy',
        callName,
        args: {
            delegate: relation.delegate,
            proxy_type: relation.proxyType,
            delay: relation.delay,
        },
    };
}

const CHANGE: Record<AccountOperation['op'], AccountChange> = {
    'add-proxy': 'add-proxy',
    'remove-proxy': 'remove-proxy',
    'give-up-proxy': 'give-up-proxy',
    'fee-consent': 'fee-consent',
    'create-pure': 'create-pure',
    'hand-over': 'hand-over',
    'kill-pure': 'kill-pure',
};

/** What the operation is called on its own line: "Staking proxy Ops key". */
export function operationSubject(
    operation: AccountOperation,
    labelOf: (account: PublicKeyHex) => string
): string {
    switch (operation.op) {
        case 'add-proxy':
        case 'remove-proxy':
            return `${operation.proxyType} proxy ${labelOf(operation.delegate)}`;
        case 'give-up-proxy': {
            const [only] = operation.relations;
            return operation.relations.length === 1 && only
                ? `${only.proxyType} proxy ${labelOf(only.delegate)}`
                : `${groupThousands(String(operation.relations.length))} proxies`;
        }
        case 'fee-consent':
            return `${operation.on ? 'paying' : 'not paying'} fees of ${labelOf(operation.delegate)}`;
        case 'create-pure':
            return `pure proxy ${operation.label}`;
        case 'hand-over':
            return `control to ${labelOf(operation.to)}`;
        case 'kill-pure':
            return 'this pure proxy';
    }
}

/**
 * What a page opened from Add account says as it goes back past it: a proxy added once it is
 * done (one waiting for approvals is said by its own toast), a pure proxy as being created —
 * its row comes once the creation is captured.
 */
export function addAccountEnding(
    operation: AccountOperation,
    outcome: 'done' | 'waiting'
): string | null {
    if (operation.op === 'add-proxy') return outcome === 'done' ? 'Proxy added' : null;
    if (operation.op === 'create-pure') return `Creating ${operation.label.trim() || 'pure proxy'}`;
    return null;
}

/** The journal's account of it and the story its toasts and notifications tell. */
export function operationRecord(
    operation: AccountOperation,
    account: string,
    labelOf: (account: PublicKeyHex) => string
): {
    readonly journal: Pick<PendingTransaction, 'kind' | 'summary' | 'accountChange'>;
    readonly story: TransactionStory;
} {
    return stepRecord(CHANGE[operation.op], account, operationSubject(operation, labelOf));
}

/** The journal entry and story of one step on an account, named by its change. */
export function stepRecord(
    change: AccountChange,
    account: string,
    subject: string
): {
    readonly journal: Pick<PendingTransaction, 'kind' | 'summary' | 'accountChange'>;
    readonly story: TransactionStory;
} {
    return {
        journal: {
            kind: 'identity',
            accountChange: change,
            summary: {
                operation: change,
                sourceLabel: account,
                destLabel: subject,
                amountRao: null,
                outputRao: null,
            },
        },
        story: { kind: 'identity', amount: null, from: account, to: subject, change },
    };
}

/** Said wherever the payer of a fee could not be read: the own key's line and a route's alike. */
export const PAYER_UNKNOWN_SENTENCE = 'Who pays the fee could not be told. Try again.';

/** Why the account's own key cannot do this now, from what blocks its own route. */
export function ownKeyBlockSentence(block: RouteBlock): string {
    if (block.kind === 'refused' && !block.verdict.allowed) {
        if (block.verdict.reason === 'safe-mode')
            return 'The chain is in safe mode. Try again later.';
        if (block.verdict.reason === 'coldkey-swap')
            return 'A coldkey swap or its lock stops this account.';
    }
    if (block.kind === 'payer-unknown') return PAYER_UNKNOWN_SENTENCE;
    return 'The chain would refuse this from this account.';
}

/** Why the operation cannot be signed through a route now, in a line. */
export function refusalSentence(
    refusal: RoutedRefusal,
    labelOf: (account: PublicKeyHex) => string
): string {
    switch (refusal.kind) {
        case 'direct':
            return 'This account signs for itself.';
        case 'resolve':
            return (
                routeSearchSentence(refusal.refusal) ??
                'No key on this phone can sign for this account.'
            );
        case 'chosen-gone':
        case 'conditions-changed':
            return 'Something changed on chain. Review it again.';
        case 'no-signable-route':
            return 'No route from this phone allows this.';
        case 'blocked':
            return refusal.block.kind === 'refused'
                ? 'A proxy on the route does not allow this.'
                : refusal.block.kind === 'payer-unknown'
                  ? PAYER_UNKNOWN_SENTENCE
                  : 'This route cannot be used for this.';
        case 'guard':
            return routedGuardSentence(refusal.guard, labelOf);
        case 'leaf-missing':
            return 'The account that signs is no longer on this phone.';
        case 'fee-unknown':
            return 'The network fee could not be estimated. Try again.';
        case 'costs': {
            const short = refusal.blocks.find(isShortfall);
            if (short) return `Not enough TAO on ${labelOf(short.account)} to pay for this.`;
            return refusal.blocks.some(block => block.kind === 'balance-unknown')
                ? 'What this costs could not be checked. Try again.'
                : 'What this route costs cannot be counted here.';
        }
        case 'already-pending':
            return 'The multisig already has this very call waiting for approvals.';
        case 'in-flight':
            return 'The last transaction from this account is still being checked on chain. Try again shortly.';
        case 'operation':
            return OPERATION_REFUSALS[refusal.reason];
    }
}

const OPERATION_REFUSALS: Record<OperationRefusal, string> = {
    gone: 'This operation is no longer waiting on chain.',
    moved: 'This operation was opened again since. Review it again.',
    'already-approved': 'This approval is already counted.',
    'not-enough-approvals': 'It needs more approvals before it can run.',
    'not-depositor': 'Only the signatory who opened it can cancel it.',
};

/** A fresh mark for a repeated call: 16 random bytes, so its hash is its own. */
export function newRepeatMark(): string {
    return `0x${Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, '0')
    ).join('')}`;
}

/**
 * The same call again while the multisig still holds one identical to it (§10.4): the call
 * and a remark of `mark` in one `batch_all`, so its hash differs and a second operation opens
 * beside the first. Offered only after the `already-pending` refusal, and planned like any
 * call — a call that is itself a batch is refused there (no batch inside a batch).
 */
export function repeatIntent(intent: TransactionMethod, mark: string): TransactionMethod {
    if (!/^0x([0-9a-f]{2})+$/.test(mark)) throw new Error('A mark is bytes');
    return {
        moduleName: 'Utility',
        callName: 'batch_all',
        args: {
            calls: [intent, { moduleName: 'System', callName: 'remark', args: { remark: mark } }],
        },
    };
}

/** What a search for routes may end with: the resolver's refusals and a planner's own two. */
export type RouteSearchRefusal = ResolveRefusal | 'own-key' | 'deprecated-only';

/**
 * Import Proxy's pair (delegate → real): the proven routes that pass through that delegate — one
 * of this phone's own signers — on their way to the real account: as its direct proxy, or
 * further down, through other proxies and multisigs. One per path, as the chain lists them.
 * Only a view over routes already proven; how a signature is routed is not touched by it.
 */
export function pairRoutes(routes: readonly ResolvedRoute[], delegate: string): ResolvedRoute[] {
    const seen = new Set<string>();
    return routes.filter(route => {
        // `accounts` runs from the real account to the leaf: the delegate is any after the first.
        if (!route.accounts.slice(1).some(account => isSameAccount(account, delegate))) {
            return false;
        }
        const id = route.hops
            .map(hop =>
                hop.kind === 'proxy'
                    ? `${hop.delegate}:${hop.proxyType}:${hop.delay}`
                    : `${hop.multisig}:${hop.signatory}`
            )
            .join('>');
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
}

/**
 * Why a search for routes ended without an answer, when the search itself is why — the same
 * words wherever routes are searched (account operations, Import Proxy); null for a real "none".
 */
export function routeSearchSentence(refusal: RouteSearchRefusal): string | null {
    switch (refusal) {
        case 'filters-unavailable':
            return 'Could not read the network’s proxy rules. Try again.';
        case 'table-spec-mismatch':
            return 'The network is between two versions. Try again in a moment.';
        case 'search-truncated':
            return 'Too many routes to search. Nothing was found.';
        default:
            return null;
    }
}

/**
 * An account whose relations could not be read again: the slide waits for its figures (the
 * review itself refuses stale ones) and a tap reads them again.
 */
export function accountRefreshIssue(refresh: () => void): IssueLine {
    return {
        word: "Couldn't refresh",
        cause: 'blocker',
        remedy: { press: refresh, hint: 'Reads the account again' },
    };
}

/**
 * Whom an operation page works on. Opened for an account (`walletId`, from its page or its menu),
 * it is that account's page: it works on it while it is the active one; another active — never
 * made active, or switched away under it — it says whose page it is and signs nothing; gone from
 * the list, the page has nothing to work on. Opened without one (Add account), it follows the
 * active account. A route signs only for the account in view, so the page never swaps its subject
 * silently.
 */
export type PageSubject =
    | { readonly kind: 'active' }
    | { readonly kind: 'here'; readonly row: StoredWallet }
    | { readonly kind: 'other'; readonly row: StoredWallet }
    | { readonly kind: 'gone' };

export function pageSubject(input: {
    readonly walletId: string | undefined;
    readonly activeId: string | undefined;
    readonly rows: readonly StoredWallet[];
}): PageSubject {
    if (input.walletId === undefined) return { kind: 'active' };
    const row = input.rows.find(entry => entry.id === input.walletId);
    if (!row) return { kind: 'gone' };
    return row.id === input.activeId ? { kind: 'here', row } : { kind: 'other', row };
}

/** The page is for another account than the active one: the slide waits, a tap makes it active. */
export function subjectIssue(label: string, use: () => void): IssueLine {
    return {
        word: `Use ${label}`,
        cause: 'blocker',
        sentence: `This page is for ${label}.`,
        remedy: { press: use, hint: `Makes ${label} the active account` },
    };
}
