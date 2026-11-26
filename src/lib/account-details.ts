/**
 * Account details as decisions: what the page says of one account of any kind — its head, its
 * facts, who can act for it and what it acts for, what waits on it, and the Details
 * sheet. The one place that turns an account into that page (`src/hooks/useAccountDetails.ts`):
 * the components draw what this returns and never ask what kind the account is. Pure: every
 * read arrives as input, every network question already answered by `src/backendless`.
 */
import type { AccountRow } from './accounts-overview';
import { balancePartsFromRao, formatBalanceParts } from './format-utils';
import type { FiatMeta } from './fiat-currencies';
import type { UsdRate } from './swap/usd-mode';
import { accountMetricFigures } from './wallet/holding-figures';
import { isSameAccount } from './address-format';
import type { ColdkeySwapState } from './chain-guards';
import { groupThousands } from './group-thousands';
import type { HelpTopicId } from './help-topics';
import type { ProxyFilterTable } from './proxy-filters';
import { typeReaches } from './proxy-grant-risks';
import { accountSs58, publicKeyOf, type ProxyRelation, type PublicKeyHex } from './proxy-relations';
import { notFoundRelationsOf } from './proxy-relationships';
import {
    actsHere,
    announcementVerb,
    announcingWords,
    END_PROXY_BLOCK_WORDS,
    endProxyBlocks,
    guardsLastController,
    isRetiredType,
    refusalSentence,
} from './account-operation';
import type { OpenAnnouncement } from './proxy-account-state';
import { removalLeavesPhone } from './pure-flows';
import { canStopFollowing, pureIntentNote, type PureIntent } from './pure-creation';
import type { RelationNamed } from './proxy-relationships-store';
import { pendingItemKey, type PendingItem } from './pending-center';
import { multisigsSignedBy } from './removal-facts';
import type { CreationPoint } from './pure-creation-point';
import { ledgerUnlinked } from './ledger-action';
import { prefixAccountsOf } from './route-face';
import type { RemovedDefault, RouteHop, RoutePreference } from './route-preferences';
import { accountDetailFacts, signerDescriptorOf } from './signer-descriptor';
import { isInAppSource, type StoredWallet } from '../types/wallet';

/** How far this phone reaches an account through routes (`useSigningRouteReachOf`). */
export type Reach = 'routes' | 'none' | 'unproven' | 'unread' | 'unknown';

/** The account's own proxies, as read (or not) for the page. */
export type ProxyRead =
    | { readonly state: 'off'; readonly off: string }
    | { readonly state: 'loading' }
    | { readonly state: 'failed' }
    | {
          readonly state: 'ready';
          readonly relations: readonly ProxyRelation[];
          readonly consents: ReadonlySet<PublicKeyHex>;
          /** The runtime's proxy types: which of them may change who pays fees. */
          readonly table: ProxyFilterTable | null;
          readonly reservedRao: bigint;
          readonly frozenRao: bigint;
          /** What its proxies hold reserved (`Proxies`' deposit). */
          readonly depositRao: bigint;
          /** Its delegates' announcements still open against it, by delegate and each one. */
          readonly openAnnouncementsBy: ReadonlyMap<PublicKeyHex, number>;
          readonly announcementsOpen: readonly OpenAnnouncement[];
      };

export interface AccountDetailsInput {
    readonly wallet: StoredWallet;
    readonly wallets: readonly StoredWallet[];
    /** Whether the network offers routed signing (`offers`), and its words where it does not. */
    readonly routedSigning: boolean;
    /** The network's name, off Finney only; null on Finney. */
    readonly networkName: string | null;
    readonly holdings: AccountRow | null;
    /** The page's money, as the currency toggle sets it: every figure is read from rao in it. */
    readonly money: {
        readonly taoUsdRate: UsdRate | null;
        readonly isUsd: boolean;
        readonly fiat: FiatMeta;
    };
    readonly proxies: ProxyRead;
    /** The relations kept on this phone for the network in view, as stored (`relationshipsNow`). */
    readonly storedRelations: readonly unknown[];
    /** The pure proxies it is creating, open on this network, and those read since it opened. */
    readonly intents: readonly PureIntent[];
    readonly intentsChecked: ReadonlySet<string>;
    readonly coldkey: ColdkeySwapState | 'failed' | 'loading';
    /**
     * How far this phone reaches a row with no key here — a delegate, and the account itself;
     * null while not asked.
     */
    readonly delegateReach: (address: string) => Reach | null;
    /** Whether an account here signs a veto or a withdrawal at once (`signsAtOnceBy`). */
    readonly signsAtOnce: (account: PublicKeyHex) => boolean;
    readonly preference: RoutePreference | null;
    readonly removed: RemovedDefault | null;
    /** Every row's own proxies, by wallet id, as the Pending reads hold them. */
    readonly relationsOf: ReadonlyMap<string, readonly ProxyRelation[]>;
    /** The wallets those reads must cover; "Real accounts" waits for them. */
    readonly expectedViews: ReadonlySet<string>;
    readonly pendingFailed: boolean;
    readonly creationPoint: CreationPoint | null;
    /** Sites that see the account; null until the site client has started. */
    readonly sites: number | null;
    /** This phone's name for an account, else its identity, else its short address. */
    readonly labelOf: (address: string) => string;
}

export interface Fact {
    readonly role: string;
    readonly value: string;
    /** An account the value is: drawn as its mark and name. */
    readonly account?: string;
    /** That account's row on this phone: a tap opens its details; none, a tap copies it. */
    readonly heldId?: string;
    /** The whole value a tap copies. */
    readonly copy?: string;
    /** A tap makes this account the active one and opens its wallet, as the extension's do. */
    readonly opensWallet?: boolean;
    readonly testID?: string;
}

export interface RelationRow {
    readonly address: string;
    readonly label: string;
    /** The row kept on this phone: a tap opens its details; none, a tap copies. */
    readonly wallet: StoredWallet | null;
    /** What it is to this account, in a badge on the right: "Any · 5 blocks", "2 of 3". */
    readonly tag?: string;
    /** A relation the chain no longer holds, as kept here: the row says so and can forget it. */
    readonly notFound?: RelationNamed;
    /** A third line: what the relation's type and delay do not say ("Retired, remove only"). */
    readonly note?: string;
    /**
     * Why its operation page would refuse removing it now, in that page's words: its Remove
     * stays, inactive, and says so.
     */
    readonly removeBlock?: { readonly text: string; readonly topic?: HelpTopicId };
    /** A live relation of the account's own: removed from here, by Edit or a swipe. */
    readonly removes?: {
        readonly delegate: PublicKeyHex;
        readonly proxyType: string;
        readonly delay: number;
    };
}

export type SectionId =
    'signatories' | 'signatory-of' | 'pure-proxies' | 'proxies' | 'proxy-delegates';

export interface Section {
    readonly id: SectionId;
    readonly title: string;
    readonly help?: HelpTopicId;
    /** Its count in words where the title needs a noun after it: "4 multisigs". */
    readonly count?: string;
    /** This account's role in the section's relations, as the extension heads them. */
    readonly role?: 'Delegate' | 'Real account';
    /** An empty section is not in the model: only what is, or what is not known yet. */
    readonly state: 'rows' | 'loading' | 'failed' | 'off';
    readonly rows: readonly RelationRow[];
    /** What the section says when it has no rows. */
    readonly words?: string;
    /** Its rows can be removed or forgotten from here: an Edit on its title shows how. */
    readonly editable?: boolean;
}

/** A pure proxy being created from the account: its name and where its creation stands. */
export interface PureIntentRow {
    readonly id: string;
    readonly label: string;
    readonly note: string;
    /** It waits for a signatory's share, imported on MultisigImport. */
    readonly shareNeeded: boolean;
    /** Its sheet: what can be done about it, up to no longer following it. */
    readonly opens: boolean;
    /** It can be added once made: only a full-control pure can be used from this phone. */
    readonly addable: boolean;
}

export interface RealPaysFeesRow {
    readonly delegate: PublicKeyHex;
    readonly label: string;
    readonly on: boolean;
    /** Changed from here: through a proxy on this phone whose type allows that way. */
    readonly changeable: boolean;
    /** Why it does nothing for this delegate; null when it would. */
    readonly reason: string | null;
}

export interface DetailRow {
    readonly label: string;
    readonly value: string;
    readonly help?: HelpTopicId;
}

export interface AccountDetailsModel {
    readonly head: {
        /** Words in the badge's place for a key held here, which wears none. */
        readonly caption: string | null;
        /** The (!) beside its name: a relation Not found, or a pure the chain no longer holds. */
        readonly warnings: readonly HelpTopicId[];
    };
    readonly facts: readonly Fact[];
    readonly notice: { readonly text: string; readonly action: 'connect-ledger' } | null;
    readonly sections: readonly Section[];
    /** The pure proxies it is creating, drawn right after "Pure proxies" (2026-10-29). */
    readonly pureIntents: readonly PureIntentRow[];
    /**
     * Who pays the network fees of what each delegate signs for it ("Real account pays fees",
     * as the extension says it): every delegate on a proxy or a pure proxy, only those it pays
     * for on a key held here; null elsewhere.
     */
    readonly realPaysFees: readonly RealPaysFeesRow[] | null;
    /** The default route, where routed signing is offered. */
    readonly defaultRoute:
        | { readonly kind: 'none' }
        | { readonly kind: 'removed'; readonly removed: RemovedDefault }
        | {
              readonly kind: 'kept';
              readonly hops: readonly RouteHop[];
              readonly accounts: readonly PublicKeyHex[];
              readonly preference: RoutePreference;
          }
        | null;
    readonly sheet: {
        readonly route: {
            readonly hops: readonly RouteHop[];
            readonly accounts: readonly PublicKeyHex[];
        } | null;
        readonly holdings: readonly DetailRow[];
        readonly technical: readonly DetailRow[];
    };
}

/** Rows a relation list shows before "Show all": a long list stays a page. */
export const SECTION_PREVIEW = 10;

const FAILED_DELEGATES = 'Could not read its delegates';
const FAILED_ACTS_FOR = 'Could not read the accounts it acts for';

/** Signs here with its own key: in the app (Dev's included), or on a Ledger this phone links. */
function signsItself(wallet: StoredWallet): boolean {
    return isInAppSource(wallet.source) || ledgerLinked(wallet);
}

function ledgerLinked(wallet: StoredWallet): boolean {
    return wallet.source === 'ledger' && !ledgerUnlinked(wallet);
}

const rowOf = (address: string, wallets: readonly StoredWallet[]) =>
    wallets.find(wallet => isSameAccount(wallet.address, address)) ?? null;

const COLDKEY_WORDS: Record<Exclude<ColdkeySwapState, 'none'>, string> = {
    announced: 'Announced',
    locked: 'Locked',
    'locked-announced': 'Locked, swap announced',
    disputed: 'Disputed',
};

/** The account a kept route ends at, when it is a key or a linked Ledger here. */
function routeSigner(prefix: readonly RouteHop[], wallets: readonly StoredWallet[]) {
    const last = prefix[prefix.length - 1];
    if (!last) return null;
    const leaf = last.kind === 'proxy' ? last.delegate : last.signatory;
    const row = rowOf(leaf, wallets);
    return row && signsItself(row) ? row : null;
}

/**
 * What waits on an account, by the views it is read from: everything of its own view (its
 * announcements, those against it), and only the operations of each multisig it signs for — a
 * multisig's announcements are that account's, not its signatory's. Each item once.
 */
export function accountItems(
    own: readonly PendingItem[],
    multisigs: readonly (readonly PendingItem[])[]
): PendingItem[][] {
    const seen = new Set(own.map(pendingItemKey));
    return [
        [...own],
        ...multisigs.map(items =>
            items.filter(item => {
                if (item.kind !== 'multisig-op' || seen.has(pendingItemKey(item))) return false;
                seen.add(pendingItemKey(item));
                return true;
            })
        ),
    ];
}

export function accountDetails(input: AccountDetailsInput): AccountDetailsModel {
    const { wallet, wallets } = input;
    const account = publicKeyOf(wallet.address);
    const descriptor = signerDescriptorOf(wallet);
    const multisig = descriptor?.kind === 'multisig' ? descriptor : null;
    const isPure = descriptor?.kind === 'pure_proxy';
    const swap =
        input.coldkey !== 'failed' && input.coldkey !== 'loading' && input.coldkey !== 'none'
            ? input.coldkey
            : null;
    const { taoUsdRate, isUsd, fiat } = input.money;
    const money = (rao: bigint) =>
        formatBalanceParts(balancePartsFromRao(rao, taoUsdRate, isUsd, fiat));
    // The balance and the stake as the portfolio reads them: one account never reads two stakes.
    const metrics = input.holdings
        ? accountMetricFigures(input.holdings, taoUsdRate, isUsd, fiat)
        : null;
    const unread = input.holdings?.kind === 'failed' ? 'Not read' : 'Reading…';
    const relations = input.proxies.state === 'ready' ? input.proxies.relations : [];
    const table = input.proxies.state === 'ready' ? input.proxies.table : null;
    // An account no key here holds and no route reaches: its page could remove none of its
    // proxies, and says so in its own words.
    const unreached =
        !isInAppSource(wallet.source) &&
        wallet.source !== 'ledger' &&
        input.delegateReach(wallet.address) === 'none';
    const NO_ROUTE_SENTENCE = refusalSentence(
        { kind: 'resolve', refusal: 'no-route' },
        input.labelOf
    );
    // Its relations kept here that the chain no longer holds — judged only against its own
    // proxies read now, never while they load or failed, and never for a pure, whose proxies
    // are what it is made of.
    const notFound =
        !isPure && input.proxies.state === 'ready'
            ? notFoundRelationsOf(input.storedRelations, wallet.address, relations)
            : [];

    const preference = input.preference;
    const signer = preference ? routeSigner(preference.prefix, wallets) : null;

    // ── Facts ──
    const keyType = accountDetailFacts(wallet).keyType;
    const facts: Fact[] = [
        {
            role: 'Address',
            value: wallet.address,
            copy: wallet.address,
            testID: 'account-details-address',
        },
        ...(multisig
            ? [
                  {
                      role: 'Threshold',
                      value: `${multisig.threshold} of ${multisig.signatories.length} signatories`,
                  },
              ]
            : []),
        // Its free balance and its stake, as the extension's account pages say them
        // (2026-10-27); a figure not read says so and opens nothing.
        ...(input.holdings
            ? [
                  { role: 'Balance', value: metrics?.balance ?? unread, opensWallet: !!metrics },
                  { role: 'Staked', value: metrics?.stake ?? unread, opensWallet: !!metrics },
              ]
            : []),
        ...(swap
            ? [{ role: 'Coldkey swap', value: COLDKEY_WORDS[swap] }]
            : input.coldkey === 'failed'
              ? [{ role: 'Coldkey swap', value: 'Could not check' }]
              : []),
    ];
    if (isPure && input.creationPoint) {
        const point = input.creationPoint;
        if (point.kind === 'here') {
            const spawner = rowOf(point.meta.spawner, wallets);
            facts.push(
                {
                    role: 'Spawned by',
                    value: input.labelOf(point.meta.spawner),
                    account: point.meta.spawner,
                    ...(spawner ? { heldId: spawner.id } : {}),
                },
                {
                    role: 'Created at',
                    value: `Block ${groupThousands(String(point.meta.height))} · ${point.meta.extIndex}`,
                }
            );
        } else facts.push({ role: 'Created at', value: 'Not on this phone' });
    }

    // ── Sections: each row its name and address, and what it is to this account on the right ──
    const row = (address: string, tag?: string): RelationRow => ({
        address,
        label: input.labelOf(address),
        wallet: rowOf(address, wallets),
        ...(tag ? { tag } : {}),
    });
    // As the extension's badge says a relation (`formatProxyBadge`): "Any · 5 blk".
    const relationTag = (relation: Pick<ProxyRelation, 'proxyType' | 'delay'>) =>
        relation.delay > 0
            ? `${relation.proxyType} · ${groupThousands(String(relation.delay))} blk`
            : relation.proxyType;
    // As the extension's account page orders them (2026-10-27): who it is made of, then
    // the accounts it acts for — pure proxies, then the rest — then the accounts that act for
    // it, and last the multisigs it signs for. An empty section is not shown; one not read yet
    // says so.
    const sections: Section[] = [];
    if (multisig)
        sections.push({
            id: 'signatories',
            title: 'Signatories',
            state: 'rows',
            // The person knows their own accounts: a row is its name, its kind and its address.
            // Those on this phone first, then the rest, each in the setup's own order.
            rows: [
                ...multisig.signatories.filter(entry => rowOf(entry, wallets) !== null),
                ...multisig.signatories.filter(entry => rowOf(entry, wallets) === null),
            ].map(entry => row(entry)),
        });

    if (!input.routedSigning) {
        const off = input.proxies.state === 'off' ? { words: input.proxies.off } : {};
        sections.push(
            { id: 'proxies', title: 'Proxies', state: 'off', rows: [], ...off },
            { id: 'proxy-delegates', title: 'Proxy delegates', state: 'off', rows: [], ...off }
        );
    } else {
        // The accounts on this phone that made this one their delegate, from the Pending reads.
        const missing = [...input.expectedViews].some(id => !input.relationsOf.has(id));
        const actsFor = wallets.flatMap(other =>
            other.id === wallet.id
                ? []
                : (input.relationsOf.get(other.id) ?? [])
                      .filter(relation => relation.delegate === account)
                      .map(relation => ({ other, relation }))
        );
        const isPureRow = (other: StoredWallet) => signerDescriptorOf(other)?.kind === 'pure_proxy';
        const actsForSection = (
            id: 'pure-proxies' | 'proxies',
            title: string,
            pure: boolean
        ): Section | null => {
            const rows = actsFor
                .filter(entry => isPureRow(entry.other) === pure)
                .map(entry => row(entry.other.address, relationTag(entry.relation)));
            return rows.length > 0
                ? { id, title, help: 'account-acts-for', role: 'Delegate', state: 'rows', rows }
                : null;
        };
        if (missing)
            // Not read whole yet: one line for both, since which of them a row is is not known.
            sections.push({
                id: 'proxies',
                title: 'Proxies',
                role: 'Delegate',
                state: input.pendingFailed ? 'failed' : 'loading',
                rows: [],
                ...(input.pendingFailed ? { words: FAILED_ACTS_FOR } : {}),
            });
        else {
            const pures = actsForSection('pure-proxies', 'Pure proxies', true);
            const plain = actsForSection('proxies', 'Proxies', false);
            // One idea, one (?): on the first of the two lists shown.
            if (pures) sections.push(pures);
            if (plain) sections.push(pures ? { ...plain, help: undefined } : plain);
        }

        const delegates = (
            over: Pick<Section, 'state' | 'rows' | 'words' | 'editable'>
        ): Section => ({
            id: 'proxy-delegates',
            title: 'Proxy delegates',
            help: 'proxy-types',
            role: 'Real account',
            ...over,
        });
        if (input.proxies.state === 'loading')
            sections.push(delegates({ state: 'loading', rows: [] }));
        else if (input.proxies.state === 'failed')
            sections.push(delegates({ state: 'failed', rows: [], words: FAILED_DELEGATES }));
        else if (relations.length + notFound.length > 0)
            sections.push(
                delegates({
                    state: 'rows',
                    editable: true,
                    // The chain's own first; those it no longer holds after them.
                    rows: [
                        ...relations.map(relation => {
                            // What keeps it, by the rule its operation page refuses it by
                            // (`endProxyBlocks`), on the same read.
                            const ended =
                                input.proxies.state === 'ready'
                                    ? endProxyBlocks({
                                          relations,
                                          removed: [relation],
                                          guarded: guardsLastController(wallet),
                                          openAnnouncementsBy: input.proxies.openAnnouncementsBy,
                                      })
                                    : [];
                            const removeBlock =
                                ended[0] === 'last-controller'
                                    ? END_PROXY_BLOCK_WORDS['last-controller']
                                    : ended[0] === 'announcing' && input.proxies.state === 'ready'
                                      ? {
                                            text: announcingWords(
                                                announcementVerb(
                                                    input.proxies.announcementsOpen,
                                                    publicKeyOf(wallet.address),
                                                    [relation],
                                                    input.signsAtOnce
                                                )
                                            ),
                                        }
                                      : unreached
                                        ? { text: NO_ROUTE_SENTENCE }
                                        : null;
                            // What the Proxies page said beside the type: a retired type, and
                            // the only full-control proxy of an account no key here holds.
                            const note = [
                                isRetiredType(table, relation.proxyType)
                                    ? 'Retired, remove only'
                                    : null,
                                ended.includes('last-controller')
                                    ? 'Only full-control proxy'
                                    : null,
                                // Removing it leaves this phone without the account (2026-10-30).
                                guardsLastController(wallet) &&
                                removalLeavesPhone({
                                    relations,
                                    removing: [relation],
                                    onPhone: delegate => actsHere(wallets, accountSs58(delegate)),
                                })
                                    ? 'Only full-control proxy on this phone'
                                    : null,
                            ]
                                .filter(Boolean)
                                .join(' · ');
                            return {
                                ...row(accountSs58(relation.delegate), relationTag(relation)),
                                ...(note ? { note } : {}),
                                ...(removeBlock ? { removeBlock } : {}),
                                removes: {
                                    delegate: relation.delegate,
                                    proxyType: relation.proxyType,
                                    delay: relation.delay,
                                },
                            };
                        }),
                        ...notFound.map(stored => ({
                            ...row(
                                accountSs58(publicKeyOf(stored.delegateAddress)),
                                relationTag(stored)
                            ),
                            notFound: {
                                real: stored.realAddress,
                                delegate: stored.delegateAddress,
                                proxyType: stored.proxyType,
                                delay: stored.delay,
                            },
                        })),
                    ],
                })
            );
    }

    const memberOf = multisigsSignedBy(wallet.address, wallets);
    if (memberOf.length > 0)
        sections.push({
            id: 'signatory-of',
            title: 'Signatory of',
            // "Signatory of" asks for its object (2026-10-27).
            count: `${memberOf.length} ${memberOf.length === 1 ? 'multisig' : 'multisigs'}`,
            state: 'rows',
            rows: memberOf.map(other => {
                const facts = accountDetailFacts(other).multisig;
                return row(
                    other.address,
                    facts ? `${facts.threshold} of ${facts.signatories.length}` : undefined
                );
            }),
        });

    // ── Real account pays fees (2026-10-27): a proxy's or a pure proxy's own ──
    // The chain moves a fee only for a `proxy` its delegate signs itself: never an announced
    // one (a delayed relation) and never a multisig's (its signatory signs `as_multi`). Every
    // delegate is listed (2026-10-27); one it cannot apply to is greyed and says why.
    // Only this account changes it, through a proxy this phone signs with: turning it on needs
    // an Any one (the pallet's own rule), turning it off one whose type reaches the call.
    // A key signs the change itself, no proxy between: it shows only what it already pays for, so
    // a fee it spends is never out of sight (2026-10-27).
    const realPaysFees = (() => {
        const kind = descriptor?.kind;
        const proxyKind = kind === 'delegated' || kind === 'pure_proxy';
        const keyHere = descriptor === null && signsItself(wallet);
        if ((!proxyKind && !keyHere) || input.proxies.state !== 'ready') return null;
        const { consents, table } = input.proxies;
        const typeOf = (name: string) => table?.types.find(type => type.name === name) ?? null;
        const signsThrough = (delegate: PublicKeyHex) => {
            const held = rowOf(accountSs58(delegate), wallets);
            return (
                held !== null &&
                (signsItself(held) || input.delegateReach(held.address) === 'routes')
            );
        };
        const through = relations.filter(relation => signsThrough(relation.delegate));
        const canOn = through.some(relation => {
            const type = typeOf(relation.proxyType);
            return relation.proxyType === 'Any' && type !== null && !type.deprecated;
        });
        const canOff = through.some(relation => {
            const type = typeOf(relation.proxyType);
            return type !== null && typeReaches(type, 'Proxy', 'set_real_pays_fee');
        });
        const delegates = [...new Set(relations.map(relation => relation.delegate))].filter(
            delegate => proxyKind || consents.has(delegate)
        );
        return delegates.map((delegate): RealPaysFeesRow => {
            const on = consents.has(delegate);
            const held = rowOf(accountSs58(delegate), wallets);
            const multisigHere = held !== null && signerDescriptorOf(held)?.kind === 'multisig';
            const undelayed = relations.some(
                relation => relation.delegate === delegate && relation.delay === 0
            );
            // A row says only what is true of its delegate — the fee cannot move for it; why
            // this phone cannot change one is the caption's (?) (2026-10-27).
            const reason = multisigHere
                ? 'Doesn’t apply to a multisig'
                : !undelayed
                  ? 'Doesn’t apply to delayed calls'
                  : null;
            return {
                delegate,
                label: input.labelOf(accountSs58(delegate)),
                on,
                changeable:
                    reason === null && (keyHere || (through.length > 0 && (on ? canOff : canOn))),
                reason,
            };
        });
    })();

    // ── Default route and the sheet's Route ──
    const defaultRoute: AccountDetailsModel['defaultRoute'] = !input.routedSigning
        ? null
        : preference
          ? {
                kind: 'kept',
                hops: preference.prefix,
                accounts: prefixAccountsOf(account, preference.prefix),
                preference,
            }
          : input.removed
            ? { kind: 'removed', removed: input.removed }
            : { kind: 'none' };
    // Accounts as public keys, whichever spelling the kept hops carry: what CallPath draws.
    const route =
        preference && signer
            ? {
                  hops: preference.prefix,
                  accounts: prefixAccountsOf(account, preference.prefix).map(publicKeyOf),
              }
            : null;

    // ── Holdings and technical ──
    // What is held besides the free balance and the stake on the page: only when there is some.
    const basketRao =
        input.holdings?.kind === 'ready'
            ? (input.holdings.snapshot.basket?.redeemableRao ?? 0n)
            : 0n;
    const holdings: DetailRow[] = metrics
        ? [
              ...(input.proxies.state === 'ready' && input.proxies.reservedRao > 0n
                  ? [
                        {
                            label: 'Reserved',
                            value: money(input.proxies.reservedRao),
                            help: 'account-reserved' as const,
                        },
                    ]
                  : []),
              // Its proxies' own deposit, as the Proxies page said it (2026-10-29).
              ...(input.proxies.state === 'ready' && input.proxies.depositRao > 0n
                  ? [
                        {
                            label: 'Reserved for proxies',
                            value: money(input.proxies.depositRao),
                            help: 'proxy-deposit' as const,
                        },
                    ]
                  : []),
              ...(input.proxies.state === 'ready' && input.proxies.frozenRao > 0n
                  ? [{ label: 'Frozen', value: money(input.proxies.frozenRao) }]
                  : []),
              ...(basketRao > 0n ? [{ label: 'Root dividends', value: money(basketRao) }] : []),
          ]
        : [];
    const ledger = wallet.source === 'ledger' ? wallet.ledger : undefined;
    const technical: DetailRow[] = [
        ...(keyType ? [{ label: 'Key type', value: keyType }] : []),
        ...(ledger
            ? [
                  { label: 'Path', value: ledger.derivationPath },
                  { label: 'Account index', value: String(ledger.accountIndex) },
                  ...(ledger.deviceName || ledger.deviceModelName
                      ? [{ label: 'Device', value: (ledger.deviceName ?? ledger.deviceModelName)! }]
                      : []),
              ]
            : []),
        ...(input.networkName ? [{ label: 'Network', value: input.networkName }] : []),
        ...(input.sites !== null
            ? [
                  {
                      label: 'Connected sites',
                      value:
                          input.sites === 0
                              ? 'None'
                              : `${input.sites} ${input.sites === 1 ? 'site' : 'sites'}`,
                  },
              ]
            : []),
        ...(wallet.source !== 'dev'
            ? [{ label: 'Portfolio', value: wallet.hiddenFromPortfolio ? 'Hidden' : 'Shown' }]
            : []),
    ];

    return {
        head: {
            caption:
                isInAppSource(wallet.source) && wallet.source !== 'dev'
                    ? 'Key on this phone'
                    : null,
            warnings:
                notFound.length > 0
                    ? ['proxy-not-found']
                    : isPure && input.proxies.state === 'ready' && relations.length === 0
                      ? ['pure-gone']
                      : [],
        },
        facts,
        notice:
            // Only a Ledger never connected here: the connection's state belongs to a screen where
            // it signs.
            ledgerUnlinked(wallet)
                ? { text: 'Connect it once to link it', action: 'connect-ledger' }
                : null,
        sections,
        pureIntents: input.routedSigning
            ? input.intents.map(intent => ({
                  id: intent.id,
                  label: intent.label,
                  note: pureIntentNote(intent, input.intentsChecked.has(intent.id)),
                  shareNeeded: intent.shareNeeded === true,
                  opens: canStopFollowing(intent),
                  addable: intent.proxyType === 'Any',
              }))
            : [],
        realPaysFees,
        defaultRoute,
        sheet: { route, holdings, technical },
    };
}

/**
 * Whether the account's page leaves: once its account is gone from this network's list — removed,
 * switched off, or another network's — judged only on a whole list (before the pures are read
 * they are not in it), and never under a sheet: it waits for the sheet to have gone.
 */
export function accountPageLeaves(input: {
    readonly present: boolean;
    /** The list is read and its pures with it (`isHydrated`, `puresKnown`). */
    readonly listWhole: boolean;
    /** A sheet of the page is on screen, closing included. */
    readonly sheetShown: boolean;
}): 'stay' | 'wait' | 'leave' {
    if (input.present || !input.listWhole) return 'stay';
    return input.sheetShown ? 'wait' : 'leave';
}
