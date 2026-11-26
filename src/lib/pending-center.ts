/**
 * What waits on chain for the accounts on this phone (§7.4, §7.5), read on one finalized block:
 * for each, the operations its multisig has open, the announcements it made as a delegate
 * (outgoing), and the ones its proxies made against it (incoming) — each with when it can run and
 * what this phone can do about it. Pure apart from the reads; the Pending screens draw it.
 */
import { CHECKING_ON_CHAIN } from './pending-transactions';
import {
    agoWords,
    announcementMaturity,
    blocksToWait,
    countdownLine,
    countdownTime,
} from './block-countdown';
import {
    callVerb,
    COUNTERPART_WORDS,
    summaryHeadline,
    summaryTitle,
    type CallSummary,
    type CounterpartRole,
} from './call-summary';
import { groupThousands } from './group-thousands';
import {
    accountSs58,
    publicKeyOf,
    readAnnouncements,
    readMultisigOperations,
    readProxies,
    type AccountProxies,
    type DelegateAnnouncements,
    type MultisigOperation,
    type PinnedStateReader,
    type ProxyRelation,
    type PublicKeyHex,
} from './proxy-relations';
import { existingOperationRefusal, type RoutedPlanResult } from './routed-signing';
import { DELAYED_VETO_SENTENCE } from './signing-route';
import type { PreimageRef } from './wallet-recovery-store';
import type { HopMode } from './route-resolver';
import type { CallStructure, DecodedCall } from './subtensor-call-decoder';
import { announcementsIn, DESCRIBING } from './call-dispatch';
import { signerDescriptorOf } from './signer-descriptor';
import { resolveValidatorName } from './swap/execution';
import { isSameAccount } from './address-format';
import { isInAppSource, type StoredWallet } from '../types/wallet';

export interface PendingOperationItem {
    readonly kind: 'multisig-op';
    readonly multisig: PublicKeyHex;
    readonly operation: MultisigOperation;
    readonly threshold: number;
    readonly signatories: readonly PublicKeyHex[];
}

export interface PendingAnnouncementItem {
    readonly kind: 'announcement';
    /** Outgoing: the account viewed announced, as a delegate. Incoming: against it, as a real. */
    readonly direction: 'outgoing' | 'incoming';
    readonly real: PublicKeyHex;
    readonly delegate: PublicKeyHex;
    readonly callHash: string;
    readonly height: number;
    /** The block it can first be executed from: through the soonest of `ways`. */
    readonly maturity: number;
    /**
     * The relations it may be executed through, soonest first — the first of each type, as
     * `proxy_announced` finds one when its type is named (`relationsByType`). Which of them
     * lets its call through is the filter's to say, when it is executed.
     */
    readonly ways: readonly { readonly proxyType: string; readonly delay: number }[];
}

/**
 * The relations an announcement may run through, as `proxy_announced` finds one when its type
 * is named: the first relation of the delegate for each type (frame/proxy `find_proxy`),
 * soonest first. A type the runtime retired allows nothing (§7.9.5): never a way, and never
 * what its maturity is counted from. Empty when no usable relation with that real is left.
 */
export function relationsByType(
    relations: readonly {
        readonly delegate: PublicKeyHex;
        readonly proxyType: string;
        readonly delay: number;
    }[],
    delegate: PublicKeyHex,
    retired: (proxyType: string) => boolean = () => false
): { readonly proxyType: string; readonly delay: number }[] {
    const firstByType = new Map<string, number>();
    for (const relation of relations) {
        if (relation.delegate !== delegate || firstByType.has(relation.proxyType)) continue;
        firstByType.set(relation.proxyType, relation.delay);
    }
    return [...firstByType]
        .filter(([proxyType]) => !retired(proxyType))
        .map(([proxyType, delay]) => ({ proxyType, delay }))
        .sort((a, b) => a.delay - b.delay);
}

export type PendingItem = PendingOperationItem | PendingAnnouncementItem;

export interface PendingView {
    readonly genesisHash: string;
    readonly blockHash: string;
    readonly blockNumber: number;
    /** When it was read (ms since epoch): a countdown ticks from here, not from now. */
    readonly readAt: number;
    readonly account: PublicKeyHex;
    readonly items: readonly PendingItem[];
    /** Reserved on the account for its own announcements, in rao. */
    readonly announcementDepositRao: bigint;
    /**
     * Whether something can come to wait for it from elsewhere: it is a multisig, or a proxy of
     * its own has a delay to announce through.
     */
    readonly watched: boolean;
    /** Its own proxies as read on that block: who can act for it — and so what it is a proxy for. */
    readonly relations: readonly ProxyRelation[];
}

/** A multisig's own definition, as this phone holds it: its open operations are read too. */
export interface PendingMultisig {
    readonly signatories: readonly string[];
    readonly threshold: number;
}

/** An account Pending reads (§7.4): every one on this phone, a multisig with its definition. */
export interface PendingAccount {
    readonly address: string;
    readonly multisig?: PendingMultisig;
    /**
     * A watched row with neither a key nor a route: what waits for it is shown, nothing is done
     * for it from here.
     */
    readonly viewOnly: boolean;
}

/**
 * Whether this phone signs for a row: by its key, through a route its row keeps, or — a
 * plain watched row — through a route proven on chain to a key here (`useWatchedRoutes`).
 */
export function signsForRow(
    wallet: Pick<StoredWallet, 'source' | 'address' | 'signer'>,
    reachable: ReadonlySet<string> = new Set()
): boolean {
    return (
        isInAppSource(wallet.source) ||
        wallet.source === 'ledger' ||
        signerDescriptorOf(wallet) !== null ||
        reachable.has(wallet.address)
    );
}

/** The accounts an item needs an answer for: who signs for it, on either side. */
export function pendingPartiesOf(items: readonly PendingItem[]): string[] {
    return items.flatMap(item =>
        item.kind === 'multisig-op'
            ? [item.multisig, item.operation.depositor, ...item.signatories]
            : [item.real, item.delegate]
    );
}

type RouteReach = 'routes' | 'none' | 'unproven' | 'unread' | 'unknown';

/** How far reading who may sign has come: still under way, failed or proved nothing, or known. */
function accessRead(reach: RouteReach | null): 'checking' | 'unchecked' | 'known' {
    if (reach === 'unknown') return 'checking';
    return reach === 'unread' || reach === 'unproven' ? 'unchecked' : 'known';
}

/** What is said beside an account's name: only what is known, and how far its read has come. */
export function pendingAccess(
    viewOnly: boolean,
    reach: RouteReach | null
): 'view-only' | 'checking' | 'unchecked' | null {
    if (!viewOnly || reach === null) return null;
    if (reach === 'none') return 'view-only';
    const read = accessRead(reach);
    return read === 'known' ? null : read;
}

/** How far an item's page knows what it may offer: every party read, every action's plan read. */
export function offerAccess(
    checks: readonly (OfferCheck | undefined)[],
    reaches: readonly (RouteReach | null)[]
): 'checking' | 'unchecked' | 'known' {
    const reads = [
        ...checks.map(check =>
            check === undefined ? 'checking' : check === 'unread' ? 'unchecked' : 'known'
        ),
        ...reaches.map(accessRead),
    ];
    if (reads.includes('checking')) return 'checking';
    return reads.includes('unchecked') ? 'unchecked' : 'known';
}

/** What is known of an action's own plan: never a button on a plan that could not be read. */
export type OfferCheck = 'can' | 'cannot' | 'unread';

export async function checkOffer(canSign: () => Promise<boolean>): Promise<OfferCheck> {
    try {
        return (await canSign()) ? 'can' : 'cannot';
    } catch {
        return 'unread';
    }
}

/**
 * Whether a plan found a way to sign: what a button may promise. A plan refused as a whole can
 * still hold a route free of blocks the chooser would offer; `allows` is the flow's own limit.
 */
export function planCanSign(
    planned: {
        readonly ok: boolean;
        readonly routes?: readonly { readonly block: unknown }[];
    },
    allows?: (route: never) => boolean
): boolean {
    if (planned.ok) return true;
    return (planned.routes ?? []).some(
        route => route.block === null && (allows?.(route as never) ?? true)
    );
}

/** A party's row, when this phone signs for it (`signsForRow`): Pending's sides and a removal's. */
export function signingRowOf<T extends Pick<StoredWallet, 'source' | 'address' | 'signer'>>(
    wallets: readonly T[],
    party: string,
    reachable: ReadonlySet<string> = new Set()
): T | null {
    return (
        wallets.find(
            wallet => isSameAccount(wallet.address, party) && signsForRow(wallet, reachable)
        ) ?? null
    );
}

/** The accounts Pending reads: every row on this phone (§7.4: an account we hold or watch). */
export function pendingAccountsOf(
    wallets: readonly StoredWallet[],
    reachable: ReadonlySet<string> = new Set()
): PendingAccount[] {
    return wallets.map(wallet => {
        const signer = signerDescriptorOf(wallet);
        return {
            address: wallet.address,
            ...(signer?.kind === 'multisig'
                ? { multisig: { signatories: signer.signatories, threshold: signer.threshold } }
                : {}),
            viewOnly: !signsForRow(wallet, reachable),
        };
    });
}

/** Everything pending for several accounts, read together on one block. */
export interface PendingReads {
    /** A view per account read, by its public key. */
    readonly views: ReadonlyMap<PublicKeyHex, PendingView>;
    /** Every multisig read, with its open operations: what its call data may be let go by. */
    readonly operations: ReadonlyMap<PublicKeyHex, readonly MultisigOperation[]>;
    /** Every announcement hash the accounts read hold as delegates. */
    readonly announced: ReadonlySet<string>;
    /**
     * Every announcement hash this read saw pending, whichever delegate holds it — one read
     * here only as a delegate of an account read among them: call data serving any is kept.
     */
    readonly seenAnnounced: ReadonlySet<string>;
    /** Every proxy list read: the relations a call's path is drawn through. */
    readonly proxies: ReadonlyMap<PublicKeyHex, AccountProxies>;
}

/**
 * What waits for every one of `accounts`, on the reader's block, in as few reads as one
 * account takes: their proxy lists and announcements in one batch each, each multisig's
 * operations beside them, then the lists of delegates and reals not read yet. The views, the
 * call data let go and the creations seen waiting are all taken from it.
 */
export async function readPendingViews(
    reader: PinnedStateReader,
    accounts: readonly Pick<PendingAccount, 'address' | 'multisig'>[],
    /** Whether the runtime retired a proxy type; unknown types are not. */
    retired?: (proxyType: string) => boolean
): Promise<PendingReads> {
    const definitions = new Map<PublicKeyHex, PendingMultisig | undefined>();
    for (const entry of accounts) {
        const key = publicKeyOf(entry.address);
        if (!definitions.get(key)) definitions.set(key, entry.multisig);
    }
    const keys = [...definitions.keys()];
    const multisigs = keys.filter(key => definitions.get(key) !== undefined);
    const [lists, made, open] = await Promise.all([
        readProxies(reader, keys),
        readAnnouncements(reader, keys),
        Promise.all(multisigs.map(multisig => readMultisigOperations(reader, multisig))),
    ]);
    const delegates = [
        ...new Set(
            [...lists.values()].flatMap(list => list.relations.map(relation => relation.delegate))
        ),
    ].filter(delegate => !made.has(delegate));
    const reals = [
        ...new Set([...made.values()].flatMap(entry => entry.announcements.map(item => item.real))),
    ].filter(real => !lists.has(real));
    const [theirs, realLists] = await Promise.all([
        delegates.length > 0
            ? readAnnouncements(reader, delegates)
            : Promise.resolve(new Map<PublicKeyHex, DelegateAnnouncements>()),
        reals.length > 0
            ? readProxies(reader, reals)
            : Promise.resolve(new Map<PublicKeyHex, AccountProxies>()),
    ]);
    const announcements = new Map<PublicKeyHex, DelegateAnnouncements>([...made, ...theirs]);
    const proxies = new Map<PublicKeyHex, AccountProxies>([...lists, ...realLists]);
    const operations = new Map<PublicKeyHex, readonly MultisigOperation[]>();
    multisigs.forEach((multisig, at) => operations.set(multisig, open[at]));

    const views = new Map<PublicKeyHex, PendingView>();
    const readAt = Date.now();
    for (const account of keys) {
        views.set(
            account,
            viewOf(reader, account, {
                multisig: definitions.get(account),
                operations: operations.get(account) ?? [],
                proxies,
                announcements,
                retired,
                readAt,
            })
        );
    }
    const hashesOf = (held: Iterable<DelegateAnnouncements>) =>
        new Set(
            [...held].flatMap(entry => entry.announcements.map(item => item.callHash.toLowerCase()))
        );
    const announced = hashesOf(made.values());
    const seenAnnounced = hashesOf(announcements.values());
    return { views, operations, announced, seenAnnounced, proxies };
}

function viewOf(
    reader: PinnedStateReader,
    account: PublicKeyHex,
    input: {
        readonly multisig: PendingMultisig | undefined;
        readonly operations: readonly MultisigOperation[];
        readonly proxies: ReadonlyMap<PublicKeyHex, AccountProxies>;
        readonly announcements: ReadonlyMap<PublicKeyHex, DelegateAnnouncements>;
        readonly retired: ((proxyType: string) => boolean) | undefined;
        readonly readAt: number;
    }
): PendingView {
    const relations = input.proxies.get(account)?.relations ?? [];
    const delegates = [...new Set(relations.map(relation => relation.delegate))];
    const made = input.announcements.get(account) ?? { announcements: [], depositRao: 0n };

    const items: PendingItem[] = [];
    if (input.multisig) {
        const signatories = input.multisig.signatories.map(publicKeyOf);
        for (const operation of input.operations) {
            items.push({
                kind: 'multisig-op',
                multisig: account,
                operation,
                threshold: input.multisig.threshold,
                signatories,
            });
        }
    }
    for (const entry of made.announcements) {
        const ways = relationsByType(
            input.proxies.get(entry.real)?.relations ?? [],
            account,
            input.retired
        );
        items.push({
            kind: 'announcement',
            direction: 'outgoing',
            real: entry.real,
            delegate: account,
            callHash: entry.callHash,
            height: entry.height,
            // No relation left to run it through: it can never run, only be withdrawn.
            maturity:
                ways.length > 0 ? announcementMaturity(entry.height, [ways[0].delay]) : Infinity,
            ways,
        });
    }
    for (const delegate of delegates) {
        // Through retired relations only, it can never run — but it is still shown, to reject.
        const ways = relationsByType(relations, delegate, input.retired);
        for (const entry of input.announcements.get(delegate)?.announcements ?? []) {
            if (entry.real !== account) continue;
            items.push({
                kind: 'announcement',
                direction: 'incoming',
                real: account,
                delegate,
                callHash: entry.callHash,
                height: entry.height,
                maturity:
                    ways.length > 0
                        ? announcementMaturity(entry.height, [ways[0].delay])
                        : Infinity,
                ways,
            });
        }
    }
    return {
        genesisHash: reader.genesisHash,
        blockHash: reader.blockHash,
        blockNumber: reader.blockNumber,
        readAt: input.readAt,
        account,
        items,
        announcementDepositRao: made.depositRao,
        watched: input.multisig !== undefined || relations.some(relation => relation.delay > 0),
        relations,
    };
}

/**
 * Whether what was read is worth reading again on a clock: something waits, or can come to wait
 * without this phone signing for it. Otherwise only a pull, a signature of this phone's, a start
 * or a change of accounts or network reads it again.
 */
export function keepsWatch(views: Iterable<PendingView>): boolean {
    for (const view of views) if (view.watched || view.items.length > 0) return true;
    return false;
}

/** What this phone can do about an open operation, by signatory, per the pallet's rules. */
export interface OperationActions {
    /** The signatory that would approve it by hash, if any can. */
    readonly approve: PublicKeyHex | null;
    /** The signatory that would execute it with its call — only with the call known. */
    readonly execute: PublicKeyHex | null;
    /** The depositor, when it signs here: the only one who cancels. */
    readonly cancel: PublicKeyHex | null;
    /** Opened by an approval naming only its hash: the call reaches this phone by share only. */
    readonly shareOnly: boolean;
}

/** An operation's run, said as what it does: it adds the last signature, or they are all in. */
export function operationExecuteLabel(item: PendingOperationItem): string {
    return item.operation.approvals.length >= item.threshold ? 'Execute' : 'Approve & Execute';
}

/** Whether `signatory` may take this step on the operation, as the signature will ask. */
function signatoryEligible(
    item: PendingOperationItem,
    signatory: PublicKeyHex,
    kind: 'multisig-approve' | 'multisig-execute' | 'multisig-cancel',
    callKnown: boolean
): boolean {
    return (
        existingOperationRefusal({
            step:
                kind === 'multisig-execute'
                    ? {
                          kind,
                          multisig: item.multisig,
                          callHash: item.operation.callHash,
                          timepoint: item.operation.when,
                          maxWeight: { ref_time: '0', proof_size: '0' },
                      }
                    : {
                          kind,
                          multisig: item.multisig,
                          callHash: item.operation.callHash,
                          timepoint: item.operation.when,
                          callKnown,
                      },
            operation: item.operation,
            signatory,
            threshold: item.threshold,
        }) === null
    );
}

export function operationActions(
    item: PendingOperationItem,
    input: {
        /** Whether this phone can sign as `signatory` (its key, or a route to it). */
        readonly signsHere: (signatory: PublicKeyHex) => boolean;
        readonly callKnown: boolean;
        readonly shareOnly: boolean;
    }
): OperationActions {
    const local = item.signatories.filter(input.signsHere);
    const can = (kind: 'multisig-approve' | 'multisig-execute' | 'multisig-cancel') =>
        local.find(signatory => signatoryEligible(item, signatory, kind, input.callKnown)) ?? null;
    return {
        approve: can('multisig-approve'),
        execute: input.callKnown ? can('multisig-execute') : null,
        cancel: can('multisig-cancel'),
        shareOnly: input.shareOnly,
    };
}

/**
 * The operation's actions per signatory this phone signs for: whose approval is cast
 * is chosen by these "As X" groups alone — the chooser below a group only picks how X signs.
 * An unsigned signatory may approve by hash without running the call, even when their signature
 * could complete it. With the call known, execution is offered first; once the threshold is met,
 * only execution remains. These offers establish chain/local-key eligibility, not balance
 * admission: each review checks its current costs; executing submit also checks the actual
 * call payer's funds. Funding never collects another approval. The depositor alone cancels.
 * The way forward stands first, every cancel last (2026-10-23): the page draws the
 * offers in this order, so the positive action is always the top button.
 */
export function operationSignatoryOffers(
    item: PendingOperationItem,
    input: {
        readonly signsHere: (signatory: PublicKeyHex) => boolean;
        readonly callKnown: boolean;
    }
): readonly {
    readonly action: 'execute' | 'approve' | 'cancel';
    readonly signatory: PublicKeyHex;
}[] {
    const offers: { action: 'execute' | 'approve' | 'cancel'; signatory: PublicKeyHex }[] = [];
    const cancels: { action: 'cancel'; signatory: PublicKeyHex }[] = [];
    for (const signatory of item.signatories) {
        if (!input.signsHere(signatory)) continue;
        const run = (kind: 'multisig-approve' | 'multisig-execute' | 'multisig-cancel') =>
            signatoryEligible(item, signatory, kind, input.callKnown);
        if (input.callKnown && run('multisig-execute'))
            offers.push({ action: 'execute', signatory });
        if (run('multisig-approve')) offers.push({ action: 'approve', signatory });
        if (run('multisig-cancel')) cancels.push({ action: 'cancel', signatory });
    }
    return [...offers, ...cancels];
}

/** What this phone can do about an announcement, on the block the view was read at. */
export interface AnnouncementActions {
    /** Mature and its call known: anyone may submit `proxy_announced`, as the chain allows. */
    readonly execute: boolean;
    /** Outgoing: the delegate withdraws its own (`remove_announcement`). */
    readonly withdraw: boolean;
    /** Incoming: the real vetoes it (`reject_announcement`). */
    readonly reject: boolean;
    /**
     * Outgoing and not made from this phone: no mark of ours names its delegate, real and hash.
     * Said as an alarm, with the withdrawal beside it.
     */
    readonly unexpected: boolean;
    /**
     * Incoming and not announced from this phone: what this account would veto. Said so, with
     * the veto first and its run never in accent beside it.
     */
    readonly fromElsewhere: boolean;
}

/**
 * The key an announcement is this phone's own under: its delegate, its real and its
 * call together — never the call alone. The same bytes announced by another delegate, or
 * against another real, are someone else's: Pending shows them with the (!) and the veto.
 */
export function ownAnnouncementKey(item: {
    readonly delegate: string;
    readonly real: string;
    readonly callHash: string;
}): string {
    return `${item.delegate.toLowerCase()}:${item.real.toLowerCase()}:${item.callHash.toLowerCase()}`;
}

/**
 * The announcements this phone made, from its own marks. A mark of an older form names no
 * real (or no delegate) and so proves nothing about a given announcement: it counts as not
 * this phone's — the safe side, an alarm rather than a silence.
 */
export function ownAnnouncements(own: readonly PreimageRef[]): ReadonlySet<string> {
    const keys = new Set<string>();
    for (const ref of own) {
        if (ref.kind !== 'announcement' || ref.delegate === undefined || ref.real === undefined)
            continue;
        keys.add(
            ownAnnouncementKey({ delegate: ref.delegate, real: ref.real, callHash: ref.callHash })
        );
    }
    return keys;
}

/** Whether this phone made this very announcement (`ownAnnouncements`). */
export function isOwnAnnouncement(
    ours: ReadonlySet<string>,
    item: { readonly delegate: string; readonly real: string; readonly callHash: string }
): boolean {
    return ours.has(ownAnnouncementKey(item));
}

export function announcementActions(
    item: PendingAnnouncementItem,
    input: {
        readonly blockNumber: number;
        readonly callKnown: boolean;
        /** Whether this phone made this very announcement (`isOwnAnnouncement`). */
        readonly ours: boolean;
    }
): AnnouncementActions {
    const outgoing = item.direction === 'outgoing';
    return {
        execute: input.callKnown && input.blockNumber >= item.maturity,
        withdraw: outgoing,
        reject: !outgoing,
        unexpected: outgoing && !input.ours,
        fromElsewhere: !outgoing && !input.ours,
    };
}

/**
 * Who clears an open announcement from here, in the order its item offers them: the real's veto
 * before the delegate's withdrawal, which is always last (2026-10-22) — each only where its
 * side signs at once. One rule for the item's offers (`announcementOffers`) and the words that
 * name the action elsewhere (`announcementVerb`).
 */
export function announcementClearers(signsAtOnce: {
    readonly real: boolean;
    readonly delegate: boolean;
}): ('reject' | 'withdraw')[] {
    return [
        ...(signsAtOnce.real ? (['reject'] as const) : []),
        ...(signsAtOnce.delegate ? (['withdraw'] as const) : []),
    ];
}

/**
 * What can be done about an announcement from this phone, each action with the account it is
 * signed as: its real rejects it, its delegate withdraws it, and it is executed as
 * the row's own account when that one signs here, else as whichever party does. Both sides
 * here: both sides' actions, on the one row. Announced elsewhere against a real here: the veto
 * first, its run beside it never in accent (`fromElsewhere`).
 */
export function announcementOffers<T>(
    item: PendingAnnouncementItem,
    input: {
        readonly blockNumber: number;
        readonly callKnown: boolean;
        readonly ours: boolean;
        /** The real's row, when this phone signs for it. */
        readonly real: T | null;
        /** The delegate's row, when this phone signs for it. */
        readonly delegate: T | null;
        /** The row the page was opened for, when this phone signs for it. */
        readonly row: T | null;
        /**
         * Whether a row signs at once — its own key, a Ledger, a route with no announcing hop.
         * A veto or an execution through a delayed route would itself wait: it is not
         * offered, rather than refused after the tap.
         */
        readonly atOnce: (row: T) => boolean;
        /**
         * Whether a row runs a call by its own signature: a multisig cannot — its run
         * would be an operation to vote on. Every row, when not said.
         */
        readonly runsAlone?: (row: T) => boolean;
        /** Rows here that may run it though they are neither side: a multisig delegate's signatories. */
        readonly runners?: readonly T[];
    }
): {
    readonly offers: readonly {
        readonly action: 'execute-announcement' | 'withdraw' | 'reject';
        readonly as: T;
    }[];
    /** A real here faces an announcement this phone did not make: the veto comes first. */
    readonly fromElsewhere: boolean;
    /** A delegate here announced it, but not from this phone: its key is used elsewhere. */
    readonly unexpected: boolean;
    /** Its run is never in accent: this phone did not make it, whichever row is open. */
    readonly quietRun: boolean;
} {
    const can = announcementActions(
        { ...item, direction: 'incoming' },
        { blockNumber: input.blockNumber, callKnown: input.callKnown, ours: input.ours }
    );
    const signsAtOnce = (row: T | null): row is T => row !== null && input.atOnce(row);
    // Anyone may run a mature announcement: the first row here that signs it itself.
    const executor =
        [input.row, input.real, input.delegate, ...(input.runners ?? [])].find(
            (row): row is T => signsAtOnce(row) && (input.runsAlone?.(row) ?? true)
        ) ?? null;
    const execute =
        can.execute && executor !== null
            ? [{ action: 'execute-announcement' as const, as: executor }]
            : [];
    const clearers = announcementClearers({
        real: signsAtOnce(input.real),
        delegate: signsAtOnce(input.delegate),
    });
    const withdraw =
        clearers.includes('withdraw') && input.delegate !== null
            ? [{ action: 'withdraw' as const, as: input.delegate }]
            : [];
    const reject =
        clearers.includes('reject') && input.real !== null
            ? [{ action: 'reject' as const, as: input.real }]
            : [];
    const fromElsewhere = input.real !== null && !input.ours;
    const unexpected = input.delegate !== null && !input.ours;
    return {
        // The withdrawal always last, below the rest (2026-10-22); not made here, the
        // veto comes first.
        offers:
            fromElsewhere || unexpected
                ? [...reject, ...execute, ...withdraw]
                : [...execute, ...reject, ...withdraw],
        fromElsewhere,
        unexpected,
        quietRun: !input.ours,
    };
}

/**
 * A multisig may announce as a delegate: its announcement's hash reaches
 * `Proxy.Announcements` only at the last approval, so while an open operation of this phone's
 * announces it (`announcedByOperations`, read from that operation's own bytes) it is kept.
 *
 * The preimages this phone wrote that may now be let go (§10.7): gone from the chain on
 * a finalized read and with no journal entry still settling. An operation is gone when its
 * multisig, read, holds it no more; an announcement when the delegate that made it, read, holds
 * its hash no more — one kept without its delegate is never let go. A preimage whose send never
 * went out has no entry: settled. While anything routed is still settling, nothing is let go.
 */
export function collectablePreimages(input: {
    readonly own: readonly PreimageRef[];
    /** Open operations by multisig, for every multisig read; a multisig absent was not read. */
    readonly operations: ReadonlyMap<PublicKeyHex, readonly MultisigOperation[]>;
    /** The announcement hashes each delegate read holds; a delegate absent was not read. */
    readonly announcements: ReadonlyMap<PublicKeyHex, ReadonlySet<string>>;
    /**
     * Every other announcement hash this read saw pending: one call's bytes serve them all — a
     * shared copy behind another delegate's announcement among them — so none is let go.
     */
    readonly announcedElsewhere: ReadonlySet<string>;
    /**
     * The hashes an operation still open announces once it runs; null when one of this
     * phone's operations could not be read (its bytes, its multisig): no announcement is let go.
     */
    readonly announcedByOperations: ReadonlySet<string> | null;
    /** Routed journal entries still settling on this network. */
    readonly unsettledRouted: number;
}): PreimageRef[] {
    if (input.unsettledRouted > 0) return [];
    const pending = new Set([...input.announcedElsewhere, ...(input.announcedByOperations ?? [])]);
    for (const held of input.announcements.values()) held.forEach(hash => pending.add(hash));
    return input.own.filter(ref => {
        const hash = ref.callHash.toLowerCase();
        if (ref.kind === 'announcement') {
            if (ref.delegate === undefined || input.announcedByOperations === null) return false;
            const held = input.announcements.get(publicKeyOf(ref.delegate));
            return held !== undefined && !pending.has(hash);
        }
        const open = input.operations.get(publicKeyOf(ref.multisig));
        return open !== undefined && !open.some(entry => entry.callHash.toLowerCase() === hash);
    });
}

/** Where an item's call stands on the ladder (§7.5): known, reachable by share only, unknown. */
export type CallData =
    | { readonly status: 'known'; readonly callHex: string; readonly source: 'store' | 'block' }
    | { readonly status: 'share-only' }
    /**
     * `blockUnserved`: no node reached serves the block that opened it any more (no archive);
     * pasting the call is the way, said without blaming the network.
     */
    | { readonly status: 'unknown'; readonly blockUnserved?: true };

/**
 * The call behind an item, rung by rung, each gated by the hash: kept on this phone (ours, a
 * share, a backup), then — for a multisig operation — the block its timepoint names, on the
 * live node and then the one that keeps history. A paste or a share is the person's own rung,
 * taken through `keepSharedCall`. Unknown: approved by hash with the warning, never executed.
 */
export async function resolveCallData(
    item: PendingItem,
    deps: {
        readonly stored: (ref: PreimageRef) => Promise<string | null>;
        readonly opening: (
            timepoint: { readonly height: number; readonly index: number },
            callHash: string
        ) => Promise<import('./opening-call').OpeningCall | null>;
        readonly historicalOpening?: (
            timepoint: { readonly height: number; readonly index: number },
            callHash: string
        ) => Promise<import('./opening-call').OpeningCall | null>;
    }
): Promise<CallData> {
    const callHash = item.kind === 'multisig-op' ? item.operation.callHash : item.callHash;
    const ref: PreimageRef =
        item.kind === 'multisig-op'
            ? { kind: 'multisig', multisig: accountSs58(item.multisig), callHash }
            : { kind: 'announcement', callHash };
    const stored = await deps.stored(ref);
    if (stored) return { status: 'known', callHex: stored, source: 'store' };
    if (item.kind !== 'multisig-op') {
        // A multisig's announcement: its call kept under the multisig, where its
        // opening kept it and where the extension's share brings it.
        const underDelegate = await deps.stored({
            kind: 'multisig',
            multisig: accountSs58(item.delegate),
            callHash,
        });
        return underDelegate
            ? { status: 'known', callHex: underDelegate, source: 'store' }
            : { status: 'unknown' };
    }
    const live = await deps.opening(item.operation.when, callHash);
    // Not served, or not found as the live node reads it: the node that keeps history is asked.
    const kept =
        (live === null || live.status === 'not-found') && deps.historicalOpening
            ? await deps.historicalOpening(item.operation.when, callHash)
            : null;
    const found = kept && kept.status !== 'not-found' ? kept : (live ?? kept);
    if (found?.status === 'found')
        return { status: 'known', callHex: found.callHex, source: 'block' };
    if (found?.status === 'share-only') return { status: 'share-only' };
    return found ? { status: 'unknown' } : { status: 'unknown', blockUnserved: true };
}

/**
 * Whose move an item is, for the account it waits for: `yours` when this phone can act on it
 * now (approve, execute, or veto or withdraw what it did not announce), `others` when it waits
 * on other signatories' approvals, `time` while it waits for its delay, `none` when there is no
 * move to name — a row this phone acts for in no way, or a mature call whose data is not here.
 */
export type ItemMove = 'yours' | 'others' | 'time' | 'none';

export function itemMove(
    item: PendingItem,
    input: {
        readonly blockNumber: number;
        readonly viewOnly: boolean;
        readonly callKnown: boolean;
        readonly ours: boolean;
        readonly signsHere: (signatory: PublicKeyHex) => boolean;
        /** Whether the row signs at once: a veto or a run that would itself wait is not its move. */
        readonly atOnce?: boolean;
    }
): ItemMove {
    if (input.viewOnly) return 'none';
    if (item.kind === 'multisig-op') {
        const can = operationActions(item, {
            signsHere: input.signsHere,
            callKnown: input.callKnown,
            shareOnly: false,
        });
        return can.approve || can.execute ? 'yours' : 'others';
    }
    const can = announcementActions(item, input);
    if (input.atOnce !== false && (can.execute || can.fromElsewhere || can.unexpected)) {
        return 'yours';
    }
    return input.blockNumber < item.maturity ? 'time' : 'none';
}

/**
 * The Pending list's sections, an account each: those facing an announcement against them
 * not made from this phone first (what they may veto), then those with an announcement not made
 * here either way, then those where this phone has a move, then the ones that only wait — each
 * run in the order given (by name), never by the account in view.
 */
export function orderPendingSections<
    T extends {
        /** An incoming announcement this phone did not make: a veto to cast before it runs. */
        readonly veto: boolean;
        /** An announcement not made from this phone, either way. */
        readonly alarm: boolean;
        readonly moves: readonly ItemMove[];
    },
>(sections: readonly T[]): T[] {
    // What waits, never which account is in view: a veto first, then an alarm, then
    // this phone's move, then the rest — each in the order given (by name).
    const rank = (section: T) =>
        section.veto ? 0 : section.alarm ? 1 : section.moves.includes('yours') ? 2 : 3;
    return sections
        .map((section, at) => ({ section, at }))
        .sort((a, b) => rank(a.section) - rank(b.section) || a.at - b.at)
        .map(entry => entry.section);
}

/** Inside a section: announcements against the account, then approvals, then its own. */
export function orderPendingItems(items: readonly PendingItem[]): PendingItem[] {
    const rank = (item: PendingItem) =>
        item.kind === 'multisig-op' ? 1 : item.direction === 'incoming' ? 0 : 2;
    return items
        .map((item, at) => ({ item, at }))
        .sort((a, b) => rank(a.item) - rank(b.item) || a.at - b.at)
        .map(entry => entry.item);
}

/**
 * An item's state in one line, on the block the view was read at and the block it is likely at
 * now (`estimatedBlock`): "Can run in ~12 blocks (~2 min 24 s)" ticking down; "Can run now" only
 * once a read block says so, as Execute is offered.
 */
export function itemStatusLine(
    item: PendingItem,
    blockNumber: number,
    estimated: number = blockNumber
): string {
    if (item.kind === 'multisig-op') {
        return `${item.operation.approvals.length} of ${item.threshold} approvals`;
    }
    const left = blocksToWait(item.maturity, blockNumber, estimated);
    if (left === Infinity) return 'Can no longer run';
    return left === 0 ? 'Can run now' : `Can run in ${countdownLine(left)}`;
}

/** The status an item's badge says, in the same words in the list and on its page. */
export interface ItemBadge {
    readonly label: string;
    readonly tone: 'accent' | 'success' | 'warning' | 'error';
}

/**
 * What an item asks for, in one word: an operation READY once every signature it needs
 * is in, SIGN while this phone's signature is one of them, WAITING while it waits on others;
 * an announcement WAITING before it matures, READY from then, EXPIRED once no relation can run
 * it; CHECKING while its last action is held (`usePendingItemChecking`), whatever else it says.
 */
export function itemBadge(
    item: PendingItem,
    blockNumber: number,
    estimated: number,
    checking: boolean,
    move: ItemMove = 'none'
): ItemBadge {
    if (checking) return { label: 'CHECKING', tone: 'accent' };
    if (item.kind === 'multisig-op') {
        if (item.operation.approvals.length >= item.threshold) {
            return { label: 'READY', tone: 'success' };
        }
        return move === 'yours'
            ? { label: 'SIGN', tone: 'accent' }
            : { label: 'WAITING', tone: 'warning' };
    }
    const left = blocksToWait(item.maturity, blockNumber, estimated);
    if (left === Infinity) return { label: 'EXPIRED', tone: 'error' };
    return left === 0 ? { label: 'READY', tone: 'success' } : { label: 'WAITING', tone: 'warning' };
}

/**
 * The kind's mark: an operation's approvals as dots, an announcement's delay as a bar
 * filling from the block it was made to the block it matures; none once it is ready or can no
 * longer run — its badge says that.
 */
export type ItemMark =
    | { readonly kind: 'dots'; readonly filled: number; readonly total: number }
    | { readonly kind: 'bar'; readonly fraction: number }
    | null;

export function itemMark(item: PendingItem, blockNumber: number, estimated: number): ItemMark {
    if (item.kind === 'multisig-op') {
        return { kind: 'dots', filled: item.operation.approvals.length, total: item.threshold };
    }
    const left = blocksToWait(item.maturity, blockNumber, estimated);
    // Ready or past running, its badge says it: the bar is the wait, and there is none left.
    if (left === Infinity || left === 0) return null;
    const span = item.maturity - item.height;
    const fraction = span <= 0 ? 1 : (span - left) / span;
    return { kind: 'bar', fraction: Math.min(1, Math.max(0, fraction)) };
}

/**
 * What an item names, in the order a page reads it: where its call goes — "to" a receiver,
 * "with" a validator, "on" a subnet — read from its one call only (`container` single); then its
 * own side, whatever its calls — "as" the account it runs as (an announcement's real included),
 * "by" an incoming announcement's delegate. Each account once. A row leaves out the account in
 * view (its section names it); the item's page names it first as "Account" (`withViewed`,
 * 2026-10-22: the account above what it does — whatever its part, it is the account in view).
 */
export type ItemFact =
    | {
          readonly word: (typeof COUNTERPART_WORDS)[CounterpartRole]['subject'] | 'account';
          readonly account: PublicKeyHex;
      }
    | { readonly word: 'on'; readonly netuid: number }
    /** What a multisig's announce call announces: its title when known, its hash always. */
    | { readonly word: 'call'; readonly callHash: string; readonly title: string | null }
    /** The delay of the proxy it announces through, in blocks. */
    | { readonly word: 'delay'; readonly delay: AnnouncingDelay }
    | { readonly word: 'wait'; readonly time: string; readonly left: string };

/**
 * What a multisig's operation announces once it runs, at any depth of its call: each announcement
 * with the account that dispatches it, the delegate. The one reading of this: an operation's title
 * and delay and the keeping of the call it announces all follow it.
 */
export function announcedBy(
    structure: CallStructure,
    multisig: PublicKeyHex
): readonly {
    readonly real: PublicKeyHex;
    readonly callHash: string;
    readonly delegate: PublicKeyHex;
}[] {
    return announcementsIn(structure, multisig, DESCRIBING);
}

/**
 * What a pending call can cost, said by its (!) on Pending: the call's dangers, less the
 * blind approval of an operation that announces a call — the item names it ("Announce a call",
 * its "Announces" fact) and its (?) says what it is (2026-10-22: "это и так понятно").
 */
export function itemDangers<T extends { readonly help: string }>(
    dangers: readonly T[],
    summary: CallSummary | undefined
): T[] {
    const announces =
        summary?.container === 'single' &&
        summary.leaves.length === 1 &&
        summary.leaves[0].deferred === 'announce';
    return announces
        ? dangers.filter(danger => danger.help !== 'dapp-danger-blind-approval')
        : [...dangers];
}

/** An operation announcing a call, as the page reads it. */
export interface Announcing {
    readonly callHash: string;
    /** The announced call's title, when this phone holds its bytes. */
    readonly title: string | null;
    /** The delay of the relation it announces through, when read. */
    readonly delay: AnnouncingDelay | null;
}

/** The wait after the signatures: the soonest way, and whether the ways differ. */
export interface AnnouncingDelay {
    readonly blocks: number;
    readonly varies: boolean;
}

/** From the ways a relation offers, soonest first (`relationsByType`): none when none is left. */
export function announcingDelay(
    ways: readonly { readonly delay: number }[]
): AnnouncingDelay | null {
    const [soonest] = ways;
    if (!soonest) return null;
    return { blocks: soonest.delay, varies: ways.some(way => way.delay !== soonest.delay) };
}

/** "5 blocks", "From 5 blocks" where its ways differ, "None" where one of them has no delay. */
export function announcingDelayWords(delay: AnnouncingDelay): string {
    const words = blocksWords(delay.blocks);
    return delay.varies && delay.blocks > 0 ? `From ${words.toLowerCase()}` : words;
}

/** What an item is, as the page and VoiceOver say it. */
export type PendingKind = 'operation' | 'announcing-operation' | 'announcement';

/** By the call its title reads: an operation that only announces waits again once approved. */
export function pendingKindOf(item: PendingItem, summary: CallSummary | undefined): PendingKind {
    if (item.kind === 'announcement') return 'announcement';
    const only = summary?.container === 'single' ? summary.leaves : [];
    return only.length === 1 && only[0]?.deferred === 'announce'
        ? 'announcing-operation'
        : 'operation';
}

export function itemFacts(
    item: PendingItem,
    summary: CallSummary | undefined,
    viewed: PublicKeyHex,
    withViewed = false,
    announcing: Announcing | null = null
): ItemFact[] {
    const leaf =
        summary && summary.container === 'single' && summary.leaves.length === 1
            ? summary.leaves[0]
            : null;
    const facts: ItemFact[] = [];
    if (withViewed) facts.push({ word: 'account', account: viewed });
    if (leaf?.counterpart) {
        facts.push({
            word: COUNTERPART_WORDS[leaf.counterpart.role].subject,
            account: leaf.counterpart.account,
        });
    }
    if (leaf && leaf.netuid !== null) facts.push({ word: 'on', netuid: leaf.netuid });
    const side: ItemFact | null =
        item.kind === 'announcement'
            ? item.direction === 'incoming'
                ? { word: COUNTERPART_WORDS.delegate.subject, account: item.delegate }
                : { word: COUNTERPART_WORDS.real.subject, account: item.real }
            : leaf
              ? { word: 'as', account: leaf.runsAs }
              : summary
                ? { word: 'as', account: summary.path?.accounts[0] ?? summary.root }
                : null;
    if (side) facts.push(side);
    // An operation announcing a call: what it announces and how long it will wait once it does.
    if (announcing) {
        facts.push({ word: 'call', callHash: announcing.callHash, title: announcing.title });
        if (announcing.delay !== null) facts.push({ word: 'delay', delay: announcing.delay });
    }
    const seen = new Set<PublicKeyHex>(withViewed ? [] : [viewed]);
    return facts.filter(fact => {
        if (!('account' in fact)) return true;
        if (seen.has(fact.account)) return false;
        seen.add(fact.account);
        return true;
    });
}

/**
 * How a fact's account is named: a validator by its network identity (`validatorNames`,
 * TAO.app's own label included), any other by its name on this phone or its short address.
 */
export function factLabel(
    fact: Extract<ItemFact, { account: PublicKeyHex }>,
    labelOf: (account: PublicKeyHex) => string,
    validatorNames: Map<string, string>
): string {
    return fact.word === 'with'
        ? resolveValidatorName(accountSs58(fact.account), validatorNames)
        : labelOf(fact.account);
}

/** A subnet as a fact names it: "Apex (SN 1)", or "SN 1" without a name. */
export function subnetLabel(netuid: number, name: string | null): string {
    return name ? `${name} (SN ${netuid})` : `SN ${netuid}`;
}

/** The hotkeys among facts, for `useValidatorNames`. */
export function factValidators(facts: readonly ItemFact[]): string[] {
    return facts.flatMap(fact =>
        'account' in fact && fact.word === 'with' ? [accountSs58(fact.account)] : []
    );
}

/** The one account a row names: an announcement's side, else where its call goes. */
export type ItemSubject = Extract<ItemFact, { account: PublicKeyHex }>;

export function itemSubject(
    item: PendingItem,
    summary: CallSummary | undefined,
    viewed: PublicKeyHex
): ItemSubject | null {
    const accounts = itemFacts(item, summary, viewed).filter(
        (fact): fact is ItemSubject => 'account' in fact
    );
    return (item.kind === 'announcement' ? accounts.at(-1) : accounts[0]) ?? null;
}

/** One signatory of an operation as the details sheet lists it. */
export interface ItemSigner {
    readonly account: PublicKeyHex;
    readonly signed: boolean;
    /** It opened the operation (its depositor): listed first. */
    readonly opener: boolean;
}

/**
 * Every signatory of an operation: who opened it first, then the others who signed in
 * the chain's order — the chain keeps approvals sorted by account, not by time, so no order of
 * signing is claimed — then the rest.
 */
export function itemSigners(item: PendingOperationItem): ItemSigner[] {
    const { approvals, depositor } = item.operation;
    const signed = new Set(approvals);
    const of = (account: PublicKeyHex): ItemSigner => ({
        account,
        signed: signed.has(account),
        opener: account === depositor,
    });
    const rank = (signer: ItemSigner) => (signer.opener ? 0 : signer.signed ? 1 : 2);
    const order = (account: PublicKeyHex) => {
        const at = approvals.indexOf(account);
        return at === -1 ? item.signatories.indexOf(account) : at;
    };
    return item.signatories
        .map(of)
        .sort((a, b) => rank(a) - rank(b) || order(a.account) - order(b.account));
}

/**
 * What a card calls an item: its call's title — the summary's, else the decoded call's
 * name; a call this phone holds only by its hash says so, never "Unknown call".
 */
export function itemTitle(
    item: PendingItem,
    summary: CallSummary | undefined,
    decoded: DecodedCall | undefined
): string {
    if (summary) return summaryTitle(summary);
    if (decoded) return callVerb(decoded.call);
    return item.kind === 'announcement' ? 'Announced call' : 'Call by hash';
}

/** The page's title apart from its amount: the amount stands on the right. */
export function itemHeadline(
    item: PendingItem,
    summary: CallSummary | undefined,
    decoded: DecodedCall | undefined
): { readonly title: string; readonly amount: string | null } {
    return summary
        ? summaryHeadline(summary)
        : { title: itemTitle(item, summary, decoded), amount: null };
}

/**
 * The words over each fact on the item's page: the roles' own titles — "Validator",
 * "To", "On behalf of", "Announced by" — and "Subnet".
 */
export const FACT_TITLES: Record<ItemFact['word'], string> = {
    to: COUNTERPART_WORDS.to.title,
    with: COUNTERPART_WORDS.validator.title,
    as: COUNTERPART_WORDS.real.title,
    by: COUNTERPART_WORDS.delegate.title,
    on: 'Subnet',
    account: 'Account',
    // The call it will announce, not the announce call itself (whose bytes Details holds).
    call: 'Announces',
    delay: 'Delay after signatures',
    wait: 'Can run in',
};

/** An announcement still maturing: how long, and how many of its soonest way's blocks are left. */
export function announcementWaitFacts(
    item: PendingItem,
    blockNumber: number,
    estimated: number
): Extract<ItemFact, { readonly word: 'wait' }>[] {
    if (item.kind !== 'announcement') return [];
    const total = item.ways[0]?.delay;
    const left = blocksToWait(item.maturity, blockNumber, estimated);
    if (total === undefined || left === 0 || left === Infinity) return [];
    const of = groupThousands(String(total));
    return [
        {
            word: 'wait',
            time: countdownTime(left),
            left: `~${groupThousands(String(Math.min(left, total)))} of ${of} ${total === 1 ? 'block' : 'blocks'}`,
        },
    ];
}

/**
 * Its progress in words. In a row, one short line beside the mark: "1 of 3
 * signed", "Can run in ~7 blocks". On the item's page (`full`), where its signatures are
 * listed: an operation's age alone, "Opened 5 min ago"; an announcement's age, "Announced 2 min ago"; how
 * long it still waits is a fact of its own (`announcementWaitFacts`).
 * Its kind is the page's status line. The checking state says only that.
 */
export function itemLine(
    item: PendingItem,
    input: {
        readonly blockNumber: number;
        readonly estimated: number;
        readonly checking: boolean;
        readonly full?: boolean;
    }
): string {
    if (input.checking) return CHECKING_ON_CHAIN;
    // The age kept whole: a wrap moves it, never splits "2 h" from "ago".
    const ago = (height: number) =>
        agoWords(Math.max(0, input.estimated - height)).replace(/ /g, '\u00A0');
    if (item.kind === 'announcement') {
        if (input.full) {
            // How long it waits is a fact of its own (`announcementWaitFacts`); ready, its badge
            // says so: here only how long it has waited (2026-10-22).
            const status = itemStatusLine(item, input.blockNumber, input.estimated);
            return status === 'Can no longer run'
                ? `${status} · announced ${ago(item.height)}`
                : `Announced ${ago(item.height)}`;
        }
        const left = blocksToWait(item.maturity, input.blockNumber, input.estimated);
        if (left === Infinity) return 'Can no longer run';
        if (left === 0) return 'Can run now';
        return `Can run in ~${groupThousands(String(left))} ${left === 1 ? 'block' : 'blocks'}`;
    }
    // Signed, of every signatory the multisig has (2026-10-22): the dots show how many
    // are needed.
    const signed = `${item.operation.approvals.length} of ${item.signatories.length} signed`;
    if (!input.full) return signed;
    // On the page its signatures are listed above: the line says only its age, as an
    // announcement's does (2026-10-22).
    return `Opened ${ago(item.operation.when.height)}`;
}

/**
 * Offers in their order, gathered by the account each is signed as. A withdrawal stays
 * below every other action (2026-10-22): it goes in a group of its own after the rest,
 * unless its account's group is already the last.
 */
export function offerGroups<
    T extends { readonly action: string; readonly as: { readonly id: string } },
>(offers: readonly T[]): { readonly as: T['as']; readonly offers: readonly T[] }[] {
    const groups: { as: T['as']; offers: T[] }[] = [];
    const place = (offer: T, from: number) => {
        const group = groups.slice(from).find(entry => entry.as.id === offer.as.id);
        if (group) group.offers.push(offer);
        else groups.push({ as: offer.as, offers: [offer] });
    };
    for (const offer of offers) {
        if (offer.action !== 'withdraw' && offer.action !== 'cancel') place(offer, 0);
    }
    const cancelFrom = Math.max(0, groups.length - 1);
    for (const offer of offers) {
        if (offer.action === 'withdraw' || offer.action === 'cancel') place(offer, cancelFrom);
    }
    return groups;
}

/**
 * What an item's page shows while its reads come in: an item the last-good read does not hold
 * is said gone only once a read of this opening has answered (`readNow`) — it may be newer than
 * that read, opened from a removal's way out.
 */
export function itemPageState(input: {
    readonly read: boolean;
    readonly found: boolean;
    readonly readNow: boolean;
}): 'waiting' | 'gone' | 'shown' {
    if (!input.read || (!input.found && !input.readNow)) return 'waiting';
    return input.found ? 'shown' : 'gone';
}

/** An item's identity across every view it is read into: its delegate and height included. */
export function pendingItemKey(item: PendingItem): string {
    return item.kind === 'multisig-op'
        ? `op:${item.multisig}:${item.operation.callHash}`
        : announcementItemKey(item);
}

/** An announcement's item key, from what the chain holds of it. */
export function announcementItemKey(announcement: {
    readonly real: PublicKeyHex;
    readonly delegate: PublicKeyHex;
    readonly callHash: string;
    readonly height: number;
}): string {
    return `ann:${announcement.real}:${announcement.delegate}:${announcement.callHash}:${announcement.height}`;
}

/**
 * Where each item is listed: once, under the account it runs as — an announcement
 * under its real, an operation under its multisig; when that account has no view here, under
 * the account here that started it (an announcement's delegate). Each item is taken from its
 * owner's own view, so its direction is that account's. The views themselves stay whole: what
 * the item page and a collection read is not cut by where a row is drawn.
 */
export function placePendingItems(
    views: readonly PendingView[]
): ReadonlyMap<PublicKeyHex, readonly PendingItem[]> {
    const here = new Set(views.map(view => view.account));
    const seen = new Map<string, Map<PublicKeyHex, PendingItem>>();
    for (const view of views) {
        for (const item of view.items) {
            const key = pendingItemKey(item);
            const copies = seen.get(key) ?? new Map<PublicKeyHex, PendingItem>();
            if (!copies.has(view.account)) copies.set(view.account, item);
            seen.set(key, copies);
        }
    }
    const placed = new Map<PublicKeyHex, PendingItem[]>(views.map(view => [view.account, []]));
    for (const copies of seen.values()) {
        const first = copies.values().next().value as PendingItem;
        const runsAs = first.kind === 'multisig-op' ? first.multisig : first.real;
        const owner =
            here.has(runsAs) && copies.has(runsAs)
                ? runsAs
                : first.kind === 'announcement' && copies.has(first.delegate)
                  ? first.delegate
                  : (copies.keys().next().value as PublicKeyHex);
        placed.get(owner)?.push(copies.get(owner) as PendingItem);
    }
    return placed;
}

/**
 * What waits, counted as the browser extension counts its Pending badge: every item once
 * (`placePendingItems`), and of them the ones that are this phone's move — every announcement,
 * and an operation one of its signatories can still approve, cancel as depositor, or run once
 * every approval is in. Read from the views and who signs here: no call data. An item an
 * action of this phone is still settling on ("checking", as the Pending page says it) waits, but
 * is no longer this phone's move.
 */
export function pendingTotals(
    views: readonly PendingView[],
    signsHere: (signatory: PublicKeyHex) => boolean,
    checking: (item: PendingItem, readBlock: number) => boolean = () => false
): { readonly total: number; readonly yours: number } {
    const readBlockOf = new Map(views.map(view => [view.account, view.blockNumber]));
    let total = 0;
    let yours = 0;
    for (const [account, items] of placePendingItems(views)) {
        for (const item of items) {
            total += 1;
            if (checking(item, readBlockOf.get(account) ?? 0)) continue;
            if (item.kind === 'announcement') {
                yours += 1;
                continue;
            }
            const local = item.signatories.filter(signsHere);
            const approvals = item.operation.approvals;
            if (
                local.some(signatory => !approvals.includes(signatory)) ||
                local.includes(item.operation.depositor) ||
                (approvals.length >= item.threshold && local.length > 0)
            ) {
                yours += 1;
            }
        }
    }
    return { total, yours };
}

/**
 * Why an announcement is not rejected or withdrawn through a delayed proxy: the veto would
 * itself be announced and wait its delay, while the call it stops may run as soon as it is
 * due — nothing stopped, a deposit spent. Points at an instant withdrawal where one is here.
 */
export function delayedVetoSentence(withdrawAs: string | null): string {
    return withdrawAs
        ? `${DELAYED_VETO_SENTENCE} Withdraw it as ${withdrawAs} instead.`
        : DELAYED_VETO_SENTENCE;
}

/**
 * The refusal of a veto planned through a delayed proxy (`delayedVetoSentence`): a rejection or
 * a withdrawal whose route announces on any hop. Null for any other action or route. A rejection
 * points at the withdrawal offered beside it (`withdrawAs`), which a delegate here signs at once.
 */
export function delayedVetoRefusal(
    action: string,
    modes: readonly HopMode[],
    withdrawAs: string | null
): string | null {
    if (action !== 'reject' && action !== 'withdraw') return null;
    if (!modes.includes('announce')) return null;
    return delayedVetoSentence(action === 'reject' ? withdrawAs : null);
}

/**
 * The withdrawal of a multisig's announcement already open as an operation of that multisig:
 * the one whose hash is `removalHash` — that of `remove_announcement(real, H)`, known
 * from the announcement itself. Null when none is open.
 */
export function openWithdrawal(
    announcement: PendingAnnouncementItem,
    items: Iterable<PendingItem>,
    removalHash: string
): PendingOperationItem | null {
    const hash = removalHash.toLowerCase();
    for (const item of items) {
        if (
            item.kind === 'multisig-op' &&
            item.multisig === announcement.delegate &&
            item.operation.callHash.toLowerCase() === hash
        ) {
            return item;
        }
    }
    return null;
}

/** The item page's line meanwhile: its actions wait for that verdict. */
export const LAST_ACTION_CHECKING = 'The last action is still being checked on chain.';

/** A relation's delay, as the card beside its proxy type says it: "Delay 20 blocks". */
export function relationDelayWords(delay: number): string {
    return delay === 0 ? 'No delay' : `Delay ${blocksWords(delay)}`;
}

/** A count of blocks, as a value beside its own label ("Delay · 5 blocks"): "None" for none. */
export function blocksWords(blocks: number): string {
    if (blocks === 0) return 'None';
    return `${groupThousands(String(blocks))} ${blocks === 1 ? 'block' : 'blocks'}`;
}

/**
 * The relations an announcement can be executed through on the block read, soonest first: those
 * whose delay has passed since it was made (frame/proxy: `now − height ≥ delay`).
 */
export function matureWays(
    item: PendingAnnouncementItem,
    blockNumber: number
): readonly { readonly proxyType: string; readonly delay: number }[] {
    return item.ways.filter(way => blockNumber - item.height >= way.delay);
}

/**
 * Of the mature ways planned, in their order, the one an execution is reviewed through: the
 * first whose plan runs (a route, or the account's own key with nothing in its way); when none
 * does, the last, so its own refusal is said rather than a general one.
 */
export function chosenWay(plans: readonly RoutedPlanResult[]): number {
    const runs = plans.findIndex(wayRuns);
    return runs === -1 ? plans.length - 1 : runs;
}

/** Whether a way's plan runs: a route, or the account's own key with nothing in its way. */
export function wayRuns(planned: RoutedPlanResult): boolean {
    return planned.ok || (planned.refusal.kind === 'direct' && !planned.refusal.block);
}

/**
 * Whether a review is dropped now (§10.8): it was made on another runtime than the one read now
 * — what it decoded and weighed was the old one's. Not while its signature is under way: that
 * one goes on with what it reviewed and its outcome says; the drop waits for it to end.
 */
export function reviewOutlivedRuntime(input: {
    readonly reviewedOn: number | undefined;
    readonly now: number | undefined;
    readonly signing: boolean;
}): boolean {
    return !input.signing && input.reviewedOn !== undefined && input.now !== input.reviewedOn;
}

/**
 * Whether a call weighed again right before it runs still fits the `max_weight` its execution
 * signs (§10.8): a weight that grew since the review — a runtime upgrade can do it — or one that
 * could not be weighed is not allowed.
 */
export function weightStillFits(
    weight: { readonly refTime: bigint; readonly proofSize: bigint } | null,
    maxWeight: { readonly ref_time: string; readonly proof_size: string }
): boolean {
    return (
        weight !== null &&
        weight.refTime <= BigInt(maxWeight.ref_time) &&
        weight.proofSize <= BigInt(maxWeight.proof_size)
    );
}

/**
 * The one action a Pending page shows in accent (AGENTS: one accent per page): the first of
 * those offered that would be, or none; the rest step back.
 */
export function firstAccentAction<A>(
    actions: readonly A[],
    isAccent: (action: A) => boolean
): A | null {
    return actions.find(isAccent) ?? null;
}
