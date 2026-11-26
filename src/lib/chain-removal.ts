/**
 * Whether "This phone and chain" can end an account on the chain now, and why not: one rule for
 * the removal view that offers it and the operation page that signs it, so the view never offers
 * a step the page refuses for what the chain holds — what nothing here can change
 * (2026-10-30). A refusal of the moment (a guard, a state not read, a route's own block) leaves the
 * choice open, and the page says it. The extension decides the same way, up front
 * (`PureProxyCard`, `ProxyDetails`). The page reads it all again right before it signs.
 */
import { NO_CHAIN_REMOVAL } from '@/src/backendless/wording';
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';
import { isSameAccount } from './address-format';
import {
    announcementVerb,
    announcingLink,
    announcingWords,
    END_PROXY_BLOCK_WORDS,
    endProxyBlocks,
    giveUpRelations,
    guardsLastController,
    killRouteAllowed,
    ledgersNotConnected,
    MULTISIG_ROUTE_WORDS,
    operationMethod,
    ownerOnlyWords,
    refusedForGood,
    removalReach,
    type EndProxyBlock,
} from './account-operation';
import type { HelpTopicId } from './help-topics';
import { captureNetworkCacheScope } from './network-cache-scope';
import { readAccountProxyState } from './proxy-account-state';
import { publicKeyOf, readProxies, type PublicKeyHex } from './proxy-relations';
import { KILL_BLOCK_WORDS, killPureBlocks, PURE_PROXY_TYPE, type KillBlock } from './pure-flows';
import { readPureHoldings } from './pure-holdings';
import { mostSpecificBlock } from './route-fold';
import type { ResolvedRoute } from './route-resolver';
import type { RoutedPlanResult, RoutedRequest } from './routed-signing';
import { signingRouteBlockReason } from './signing-route';
import { signerDescriptorOf } from './signer-descriptor';
import { getActiveSubtensorClient } from './subtensor-client-owner';
import { loadScopedRecoveryPackage } from './wallet-recovery-store';

/** How a flow plans its routes: `useAccountSigning().planRoute`. */
export type PlanRoute = (
    request: Omit<RoutedRequest, 'wallets' | 'preference'> &
        Partial<Pick<RoutedRequest, 'preference'>>
) => Promise<RoutedPlanResult>;

/** Why the chain's step of a removal cannot run now; none when it can. */
export type ChainBlock =
    /** No relation of the account names a key here: nothing of this phone's to end. */
    | 'nothing-to-end'
    /** A pure the chain holds no proxy for any more. */
    | 'gone'
    /** No route from here carries the removal: it is its owner's to end. */
    | 'owner-only'
    /** Only a route through a multisig waiting for approvals carries it, and none is taken. */
    | 'multisig-route'
    | EndProxyBlock
    | KillBlock;

/**
 * A block in the words its page says it; an open announcement with the action that clears it
 * (`verb`). A gone pure has none here: its own removal line says it (2026-10-30).
 */
export function chainBlockWords(
    block: ChainBlock,
    label: string,
    verb: 'reject' | 'withdraw' | null = null
): { readonly text: string; readonly topic?: HelpTopicId } | null {
    switch (block) {
        case 'nothing-to-end':
            return { text: NO_CHAIN_REMOVAL };
        case 'gone':
            return null;
        case 'owner-only':
            return { text: ownerOnlyWords(label) };
        case 'multisig-route':
            return { text: MULTISIG_ROUTE_WORDS['give-up-proxy'], topic: 'give-up-multisig-only' };
        case 'last-controller':
            return END_PROXY_BLOCK_WORDS[block];
        case 'announcing':
            return { text: announcingWords(verb) };
        default:
            return KILL_BLOCK_WORDS[block];
    }
}

/**
 * What the chain says of a pure, from the proxies its finalized block holds for it: held, or —
 * where that block holds none — read on the head too: gone where neither holds one, still being
 * created where only the head does, never said gone a moment after it was made. One rule for its
 * removal and its menu.
 */
export type PureChainState = 'held' | 'gone' | 'creating';

export async function pureChainState(
    client: ReturnType<typeof getActiveSubtensorClient>,
    address: string,
    /** How many proxies the finalized block holds for it. */
    onFinalized: number
): Promise<PureChainState> {
    if (onFinalized > 0) return 'held';
    const me = publicKeyOf(address);
    const head = await client.pinnedStateReader(await client.getHeadBlockHash());
    const onHead = (await readProxies(head, [address])).get(me);
    return (onHead?.relations.length ?? 0) > 0 ? 'creating' : 'gone';
}

/** Where a block's button leads: the page that clears it. */
export type ChainWayOut = 'send' | 'stake' | 'proxies' | 'pending' | 'creation';

/** A block's way out: what its button says, where it leads, and the one item it opens. */
export interface WayOut {
    readonly label: string;
    readonly way: ChainWayOut;
    /** The Pending item to open, when the block names one. */
    readonly key?: string;
}

const CHAIN_WAYS_OUT: Partial<Record<ChainBlock, WayOut>> = {
    balance: { label: 'Send its TAO', way: 'send' },
    stake: { label: 'Open its stake', way: 'stake' },
    'proxies-changed': { label: 'Open account details', way: 'proxies' },
    'announcements-open': { label: 'Open Pending', way: 'pending' },
    announcing: { label: 'Open Pending', way: 'pending' },
    'creation-unverified': { label: 'Add its creation point', way: 'creation' },
};

/** Where an open announcement that keeps a removal leads: its one item, or Pending. */
export type AnnouncementLink = ReturnType<typeof announcingLink>;

/**
 * A block's way out, the same in the removal view and on its operation page: an announcement's
 * opens its one item where the check's read names it, else Pending.
 */
export function chainWayOut(block: ChainBlock, link: AnnouncementLink): WayOut | null {
    const way = CHAIN_WAYS_OUT[block];
    if (!way) return null;
    return way.way === 'pending' && link?.kind === 'item'
        ? { label: 'Open announcement', way: 'pending', key: link.key }
        : way;
}

/**
 * Why the chain's step of a removal cannot run now, with the open announcement that keeps it, if
 * one does: where its way out leads, and who clears it from here.
 */
export interface ChainCheck {
    readonly blocks: ChainBlock[];
    readonly announcement?: {
        readonly link: AnnouncementLink;
        readonly verb: 'reject' | 'withdraw' | null;
    };
}

/**
 * Why a removal's plan that took a multisig route is not reviewed: a route it may take, blocked
 * only for the moment, is said by its own block (§7.3); with none, the multisig words. Null when
 * the route taken is one it may take.
 */
export function removalRouteRefusal(
    plan: { readonly route: ResolvedRoute; readonly routes: readonly ResolvedRoute[] },
    op: keyof typeof MULTISIG_ROUTE_WORDS,
    labelOf: (publicKey: PublicKeyHex) => string
): string | null {
    if (killRouteAllowed(plan.route)) return null;
    const waiting = mostSpecificBlock(
        plan.routes.flatMap(route =>
            route.block !== null && !refusedForGood(route.block) && killRouteAllowed(route)
                ? [route.block]
                : []
        )
    );
    return waiting ? signingRouteBlockReason(waiting, labelOf) : MULTISIG_ROUTE_WORDS[op];
}

/**
 * Ending this phone's proxies of an account, checked as its page checks it: the relations to
 * keys here on the finalized block, what keeps them (`endProxyBlocks`), and how its plan reaches
 * the account (`removalReach`): no route at all is its owner's to end, only a multisig waiting for
 * approvals is refused; anything of the moment, or not known, is left to its page. Empty when it
 * can run.
 */
export async function giveUpCheck(input: {
    readonly account: StoredWallet;
    readonly wallets: readonly StoredWallet[];
    readonly planRoute: PlanRoute;
    /** Whether an account here signs a veto or a withdrawal at once (`signsAtOnceHere`). */
    readonly signsAtOnce: (account: PublicKeyHex) => boolean;
}): Promise<ChainCheck> {
    const state = await readAccountProxyState(getActiveSubtensorClient(), input.account.address);
    const keysHere = new Set(
        input.wallets
            .filter(wallet => isInAppSource(wallet.source) || wallet.source === 'ledger')
            .map(wallet => publicKeyOf(wallet.address))
    );
    const relations = giveUpRelations(state.proxies.relations, delegate => keysHere.has(delegate));
    if (relations.length === 0) return { blocks: ['nothing-to-end'] };
    const blocks = endProxyBlocks({
        relations: state.proxies.relations,
        removed: relations,
        guarded: guardsLastController(input.account),
        openAnnouncementsBy: state.openAnnouncementsBy,
    });
    if (blocks.length > 0) {
        return {
            blocks,
            ...(blocks.includes('announcing')
                ? {
                      announcement: {
                          link: announcingLink(state.announcementsOpen, state.account, relations),
                          verb: announcementVerb(
                              state.announcementsOpen,
                              state.account,
                              relations,
                              input.signsAtOnce
                          ),
                      },
                  }
                : {}),
        };
    }
    const planned = await input.planRoute({
        target: input.account.address,
        intent: operationMethod({ op: 'give-up-proxy', relations }),
        preference: null,
        intentSpendRao: 0n,
        allows: killRouteAllowed,
    });
    switch (removalReach(planned, ledgersNotConnected(input.wallets))) {
        case 'none':
            return { blocks: ['owner-only'] };
        case 'multisig-only':
            return { blocks: ['multisig-route'] };
        default:
            return { blocks: [] };
    }
}

export interface KillCheck {
    readonly meta: {
        spawner: PublicKeyHex;
        index: number;
        height: number;
        extIndex: number;
    } | null;
    readonly blocks: KillBlock[];
    /** Where its open announcements lead: the one item, or Pending; null with none open. */
    readonly announcement: AnnouncementLink;
}

/**
 * What stops a pure proxy's removal, read on one finalized block with its creation point: the
 * bounded holdings, its proxy list and announcements, an `Any` route from this phone, and the
 * accounts on this phone it is a proxy or a signatory of.
 */
export async function checkKill(
    address: string,
    planRoute: PlanRoute,
    wallets: readonly StoredWallet[]
): Promise<KillCheck> {
    const pure = publicKeyOf(address);
    // Everything the kill depends on is read now, on one finalized block — never the page's
    // last-good figures, which another device may have changed since.
    const client = getActiveSubtensorClient();
    const reader = await client.pinnedStateReader(await client.getFinalizedBlockHash());
    const pkg = await loadScopedRecoveryPackage(captureNetworkCacheScope());
    const record = Object.values(
        pkg.networks[reader.genesisHash.toLowerCase()]?.pureMetas ?? {}
    ).find(entry => isSameAccount(entry.address, address));
    const meta = record
        ? {
              spawner: publicKeyOf(record.spawner),
              index: record.index,
              height: record.height,
              extIndex: record.extIndex,
          }
        : null;
    const others = wallets.filter(wallet => !isSameAccount(wallet.address, address));
    // What it holds is read on the head as well: funds sent a moment ago are not finalized yet.
    const head = await client.pinnedStateReader(
        await getActiveSubtensorClient().getHeadBlockHash()
    );
    const [state, finalizedHoldings, headHoldings, lists] = await Promise.all([
        readAccountProxyState(client, address, reader),
        readPureHoldings(reader, address),
        readPureHoldings(head, address),
        readProxies(
            reader,
            others.map(wallet => wallet.address)
        ),
    ]);
    const holdings = [...new Set([...finalizedHoldings, ...headHoldings])];
    const controls = [...lists.values()].some(list =>
        list.relations.some(relation => relation.delegate === pure)
    );
    const signatory = others.some(wallet => {
        const signer = signerDescriptorOf(wallet);
        return (
            signer?.kind === 'multisig' &&
            signer.signatories.some(entry => isSameAccount(entry, address))
        );
    });
    // A creation point of another type does not make the kill this app signs (Any, 0).
    const creationVerified = record?.status === 'verified' && record.proxyType === PURE_PROXY_TYPE;
    // Without a confirmed creation point there is no kill to plan — one planned from a point not
    // confirmed names another account: that is said, not a route's absence.
    const planned =
        meta && creationVerified
            ? await planRoute({
                  target: address,
                  intent: operationMethod({ op: 'kill-pure', ...meta }),
                  preference: null,
                  intentSpendRao: 0n,
                  allows: killRouteAllowed,
              })
            : null;
    // How a route the kill may take (§9) reaches it, by the rule its page reviews by.
    const reach =
        planned === null ? undefined : removalReach(planned, ledgersNotConnected(wallets));
    return {
        meta,
        blocks: killPureBlocks({
            reach,
            creationVerified,
            openAnnouncements: state.openAnnouncements,
            proxies: state.proxies,
            constants: state.constants,
            holdings,
            controls,
            signatory,
        }),
        // Every delegate's: the kill ends them all.
        announcement: announcingLink(
            state.announcementsOpen,
            state.account,
            state.proxies.relations
        ),
    };
}
