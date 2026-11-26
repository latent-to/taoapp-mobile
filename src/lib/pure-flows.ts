/**
 * A pure proxy's life on this device (§7.6, §10.4, §10.7): the calls that create it, hand it
 * over and kill it, the least each step must fund, and what stops a kill. Pure; the flows sign
 * these through `useAccountSigning`.
 *
 * - Created always as `create_pure(Any, 0, 0)`: the spawner reserves base + factor and becomes
 *   its `Any` delegate.
 * - Handed over in two signatures: funded by a transfer, then rotated add before remove
 *   (§10.4) as a routed signature for the pure — `add_proxy(new)` dispatched as the pure reserves
 *   one factor on the pure itself, `remove_proxy(spawner)` gives it back, so the pure must be
 *   able to reserve a factor above ED first. Never one batch: `batch_all` refuses a `batch_all`
 *   below it, and `proxy` would swallow a failed rotation behind a transfer that stays.
 * - Killed only from its spawner-shaped single relation, with nothing left on it.
 */
import type { TransactionMethod } from '@/src/types/wallet';
import type { RemovalReach } from './account-operation';
import type { HelpTopicId } from './help-topics';
import type { AccountProxies, PublicKeyHex } from './proxy-relations';
import type { PureHolding } from './pure-holdings';
import { spendableRao, type AccountBalance } from './route-costs';

/** The one shape this app creates: the type every later hand-over and kill assumes. */
export const PURE_PROXY_TYPE = 'Any';
export const PURE_INDEX = 0;

export function createPureMethod(): TransactionMethod {
    return {
        moduleName: 'Proxy',
        callName: 'create_pure',
        args: { proxy_type: PURE_PROXY_TYPE, delay: 0, index: PURE_INDEX },
    };
}

const anyProxy = (callName: 'add_proxy' | 'remove_proxy', delegate: PublicKeyHex, delay = 0) => ({
    moduleName: 'Proxy',
    callName,
    args: { delegate, proxy_type: PURE_PROXY_TYPE, delay },
});

/**
 * The pure's own call that passes it from `from` to `to`: add first, then remove — the relation
 * being let go named exactly, its delay included, or the chain finds nothing to remove.
 */
export function rotationMethod(input: {
    readonly from: PublicKeyHex;
    readonly fromDelay?: number;
    readonly to: PublicKeyHex;
}): TransactionMethod {
    return {
        moduleName: 'Utility',
        callName: 'batch_all',
        args: {
            calls: [
                anyProxy('add_proxy', input.to),
                anyProxy('remove_proxy', input.from, input.fromDelay ?? 0),
            ],
        },
    };
}

interface Relation {
    readonly delegate: PublicKeyHex;
    readonly proxyType: string;
    readonly delay: number;
}

/**
 * Whether removing these relations leaves a pure proxy with no full-control proxy: nobody could
 * sign for it again, its funds and its creator's deposit stuck for good (§10.4). Refused.
 */
export function removesLastController(input: {
    readonly isPure: boolean;
    readonly relations: readonly Relation[];
    readonly removing: readonly Relation[];
}): boolean {
    const removed = (relation: Relation) =>
        input.removing.some(
            entry =>
                entry.delegate === relation.delegate &&
                entry.proxyType === relation.proxyType &&
                entry.delay === relation.delay
        );
    return (
        input.isPure &&
        input.removing.some(entry => entry.proxyType === PURE_PROXY_TYPE) &&
        !input.relations.some(
            relation => relation.proxyType === PURE_PROXY_TYPE && !removed(relation)
        )
    );
}

/**
 * Whether removing these relations leaves this phone with no full-control proxy of the account
 * while one elsewhere remains: the phone no longer reaches it. Said where it is chosen, as a
 * hand-over says it, never refused (2026-10-30); none left anywhere is
 * `removesLastController`, refused.
 */
export function removalLeavesPhone(input: {
    readonly relations: readonly Relation[];
    readonly removing: readonly Relation[];
    readonly onPhone: (delegate: PublicKeyHex) => boolean;
}): boolean {
    const removed = (relation: Relation) =>
        input.removing.some(
            entry =>
                entry.delegate === relation.delegate &&
                entry.proxyType === relation.proxyType &&
                entry.delay === relation.delay
        );
    const controllers = input.relations.filter(relation => relation.proxyType === PURE_PROXY_TYPE);
    const here = controllers.filter(relation => input.onPhone(relation.delegate));
    return (
        here.length > 0 && here.every(removed) && controllers.some(relation => !removed(relation))
    );
}

/** What a step that leaves this phone without a full-control proxy of the account says. */
export function leavesPhoneWords(label: string): string {
    return `After this, this phone can no longer fully control ${label}.`;
}

/** `kill_pure` with its creation point, dispatched as the pure through its `Any` relation. */
export function killPureMethod(meta: {
    readonly spawner: PublicKeyHex;
    readonly index: number;
    readonly height: number;
    readonly extIndex: number;
}): TransactionMethod {
    return {
        moduleName: 'Proxy',
        callName: 'kill_pure',
        args: {
            spawner: meta.spawner,
            proxy_type: PURE_PROXY_TYPE,
            index: meta.index,
            height: meta.height,
            ext_index: meta.extIndex,
        },
    };
}

/**
 * How much more TAO a pure needs before it can be handed over (0 when it has enough): it must
 * reserve one proxy factor for the new relation and stay at ED (the reserve rule), and keep a
 * fee float for its own later operations. Exact rao; a threshold, so a shown figure rounds up.
 * A fresh pure is funded through Send, which already keeps a new account at ED.
 */
export function handOverShortfall(input: {
    readonly balance: AccountBalance;
    readonly existentialDeposit: bigint;
    readonly proxyDepositFactor: bigint;
    readonly feeFloat: bigint;
}): bigint {
    // Unclamped: a pure below ED must first reach it, then reserve the factor above it.
    const floor =
        input.balance.frozen > input.existentialDeposit
            ? input.balance.frozen
            : input.existentialDeposit;
    const missing = input.proxyDepositFactor + input.feeFloat + floor - input.balance.free;
    return missing > 0n ? missing : 0n;
}

/**
 * How much more an account needs to keep a fee float after what it spends now (the fee of
 * one more operation — rejecting an announcement, say). A warning, never a block. 0 when it has.
 */
export function feeFloatShortfall(input: {
    readonly balance: AccountBalance;
    readonly existentialDeposit: bigint;
    readonly spend: bigint;
    readonly feeFloat: bigint;
}): bigint {
    const need = input.spend + input.feeFloat;
    const has = spendableRao(input.balance, input.existentialDeposit);
    return need > has ? need - has : 0n;
}

export type KillBlock =
    /** No route through an `Any` relation reaches it from this device. */
    | 'no-any-route'
    /** One reaches it only through a multisig waiting for approvals, which never removes it (§9). */
    | 'multisig-only'
    /** Its creation point does not re-derive to its address. */
    | 'creation-unverified'
    /** A delegate's announcement against it is still open. */
    | 'announcements-open'
    /** Its proxy list is not back to one relation holding the creation deposit. */
    | 'proxies-changed'
    /** It is a proxy of an account on this phone: that account would lose it. */
    | 'controls'
    /** It is a signatory of a multisig on this phone: that multisig would lose a signature. */
    | 'signatory'
    | PureHolding;

/** A pure the chain holds no proxy for any more: said alike by its removal view and its page. */
export const PURE_GONE_WORDS = {
    text: 'The chain no longer holds any proxy for it.',
    topic: 'pure-gone',
} as const satisfies { text: string; topic: HelpTopicId };

/**
 * Each block in the words the kill's page says it and the removal view repeats under its "This
 * phone and chain": one sentence, and the topic behind its (?) where the sentence needs one.
 */
export const KILL_BLOCK_WORDS: Record<
    KillBlock,
    { readonly text: string; readonly topic?: HelpTopicId }
> = {
    'no-any-route': { text: 'No full-control route reaches it.', topic: 'kill-no-any-route' },
    'multisig-only': {
        text: 'Only a multisig waiting for approvals reaches it.',
        topic: 'kill-multisig-only',
    },
    'creation-unverified': {
        text: 'Its creation point is not confirmed.',
        topic: 'kill-creation-unverified',
    },
    'announcements-open': { text: 'Announcements are open.', topic: 'kill-announcements-open' },
    'proxies-changed': { text: 'It has more than one proxy.', topic: 'kill-proxies-changed' },
    controls: { text: 'It is a proxy of an account here.', topic: 'kill-controls' },
    signatory: { text: 'It signs for a multisig here.', topic: 'kill-signatory' },
    balance: { text: 'It still holds TAO.', topic: 'kill-holds-balance' },
    stake: { text: 'It still has stake.', topic: 'kill-holds-stake' },
    hotkeys: { text: 'It owns hotkeys.', topic: 'kill-holds-hotkeys' },
    subnet: { text: 'It owns a subnet.', topic: 'kill-holds-subnet' },
    lease: { text: 'It is part of a subnet lease.', topic: 'kill-holds-lease' },
    crowdloan: { text: 'It is in a crowdloan.', topic: 'kill-holds-crowdloan' },
};

/** Why `kill_pure` cannot be offered now, in a fixed order; empty when it can. */
export function killPureBlocks(input: {
    /**
     * How a route the kill may take reaches it (`removalReach`); undefined when none was planned
     * — without its creation point there is no kill to plan, and that is what is said.
     */
    readonly reach: RemovalReach | undefined;
    readonly creationVerified: boolean;
    readonly openAnnouncements: number;
    readonly proxies: AccountProxies | undefined;
    readonly constants: { readonly proxyDepositBase: bigint; readonly proxyDepositFactor: bigint };
    readonly holdings: readonly PureHolding[];
    /** Accounts on this phone that made it their proxy. */
    readonly controls?: boolean;
    /** Multisigs on this phone it signs for. */
    readonly signatory?: boolean;
}): KillBlock[] {
    const blocks: KillBlock[] = [];
    if (input.reach === 'none') blocks.push('no-any-route');
    if (input.reach === 'multisig-only') blocks.push('multisig-only');
    if (!input.creationVerified) blocks.push('creation-unverified');
    if (input.openAnnouncements > 0) blocks.push('announcements-open');
    const spawnerShaped =
        input.proxies !== undefined &&
        input.proxies.relations.length === 1 &&
        input.proxies.depositRao ===
            input.constants.proxyDepositBase + input.constants.proxyDepositFactor;
    if (!spawnerShaped) blocks.push('proxies-changed');
    if (input.controls) blocks.push('controls');
    if (input.signatory) blocks.push('signatory');
    blocks.push(...input.holdings);
    return blocks;
}

/**
 * Whether a hand-over leaves this phone without a full-control proxy of the pure: the new one is
 * an account elsewhere, the chosen old one is removed, and no other full-control proxy of it is
 * on this phone. The one case the phone loses the pure proxy — said where it is chosen.
 */
export function handOverLeavesPhone(input: {
    readonly newController: string;
    readonly removeOld: boolean;
    /** The full-control proxies it has now, the one being replaced among them. */
    readonly controllers: readonly { readonly delegate: string }[];
    readonly replaced: { readonly delegate: string } | undefined;
    readonly onPhone: (account: string) => boolean;
}): boolean {
    if (input.onPhone(input.newController) || !input.removeOld || !input.replaced) return false;
    return !input.controllers.some(
        relation => relation !== input.replaced && input.onPhone(relation.delegate)
    );
}
