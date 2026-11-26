/**
 * How an account signs for a site — the one rule every sheet of a site reads: with its own
 * key in this app or on its Ledger; through a route a key here has, proven on chain;
 * still being proven; or not at all — a watched account no key here reaches. Pure.
 */
import type { SigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { knownGenesisOfCaip2 } from '@/src/backendless/site-sessions';
import { knownNetworkOfGenesis, type KnownTaoNetworkId } from '@/src/config/tao-network';
import { isSameAccount } from '@/src/lib/address-format';
import { isValidLedgerAccountDescriptor } from '@/src/lib/ledger-account';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { genesisMatchesChain } from './dapp-protocol';
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';

export type SiteSigner = 'key' | 'routed' | 'checking' | 'none';

export function siteSignerOf(wallet: StoredWallet, reach: SigningRouteReach): SiteSigner {
    if (isInAppSource(wallet.source)) return 'key';
    // A Ledger signs a site's bytes on its device, once it has connected here and its
    // device is named; until then it cannot be reached, and it is not given to the site.
    if (wallet.source === 'ledger') {
        return isValidLedgerAccountDescriptor(wallet.ledger, wallet.address) &&
            wallet.ledger?.deviceId
            ? 'key'
            : 'none';
    }
    // A watched row signs only through a route.
    if (wallet.source !== 'viewonly') return 'none';
    // A read that failed is asked again on its own: still being checked, not gone from view.
    return reach === 'routes'
        ? 'routed'
        : reach === 'unknown' || reach === 'unread'
          ? 'checking'
          : 'none';
}

/** Whether the account can be given to a site and asked to sign for it now. */
export const signsForSites = (signer: SiteSigner) => signer === 'key' || signer === 'routed';

/** The reason a routed account cannot sign a message: what it does is dispatch calls (§7.2). */
export const ROUTED_MESSAGE_REFUSAL =
    'This account signs through another account, which cannot sign a message or a sign-in for it.';

/** A Ledger whose device this phone cannot name yet: it signs nothing for a site. */
export const LEDGER_NOT_CONNECTED = 'Connect this Ledger account once from its own account first.';

/** Why this account cannot sign a site's message or sign-in, or null when it can. */
export function siteMessageRefusal(wallet: StoredWallet | undefined): string | null {
    if (!wallet) return 'This account is not on this device.';
    if (wallet.source === 'viewonly') return ROUTED_MESSAGE_REFUSAL;
    if (siteSignerOf(wallet, 'none') === 'key') return null;
    return wallet.source === 'ledger'
        ? LEDGER_NOT_CONNECTED
        : 'This account is not on this device.';
}

/**
 * What a site is told when a routed account declines its transaction: no name of a key or an
 * account on this phone, nor how it reaches the one asked. The reason stays in the app.
 */
export const SITE_DECLINED = 'Declined in TAOApp.';

/** A site that did not ask for the transaction back (no `withSignedTransaction`): §7.3. */
export const OLD_SITE_REFUSAL =
    'This account signs through another account, and this site did not ask to get the signed transaction back (withSignedTransaction).';

/** A route that waits answers the site with this once TAOApp has started it. */
export const STARTED_IN_APP = 'Started in TAOApp. Follow it in Pending.';

/** MEV Shield never goes inside a route: a site's shielded flow, refused at once. */
export const SHIELD_ROUTED_REFUSAL =
    'This account signs through another account, so MEV Shield cannot protect it. Turn off MEV Shield and try again.';

/** A site asked to remove an account's control through a route: the app does it (§10.4). */
export const SITE_CONTROL_REFUSAL =
    'Removing this account’s proxies, or the account itself, is done in TAOApp, where it is checked first.';

/** A Ledger account asked by a site that did not ask for the transaction back. */
export const LEDGER_SITE_WST_REFUSAL =
    'A Ledger signs with its own metadata proof, so the signed transaction differs from the site’s bytes: the site must ask to get it back (withSignedTransaction).';

/** The route is held by an earlier signature still settling: the site is told only that. */
export const SITE_BUSY =
    'TAOApp is still waiting on an earlier transaction for this account. Try again in a few minutes.';

/**
 * What an account row says of how it signs for a site, under its name: only why a row cannot be
 * ticked yet. A routed account says nothing more — its kind's badge already says it signs through
 * another (2026-10-27).
 */
export function siteSignerNote(signer: SiteSigner): { note?: string } {
    if (signer === 'checking') return { note: 'Checking access…' };
    return {};
}

/** What a routed account's sheet does with a site's transaction. */
export type SiteRouteAnswer =
    /** Still read: nothing to do yet. */
    | { readonly kind: 'reading' }
    /** Signed here and handed back whole, for the site to send. */
    | { readonly kind: 'sign' }
    /** Waits for approvals or a delay: TAOApp starts it, and tells the site. */
    | { readonly kind: 'start-in-app' }
    | {
          readonly kind: 'refuse';
          /** Why, as the person reads it in the app. */
          readonly text: string;
          /** What the site is told, when it can act on it; otherwise only `SITE_DECLINED`. */
          readonly site?: string;
      };

/**
 * The answer, from the route the plan took and what the site can take back: a route that signs
 * at once answers a site that takes a whole transaction (`withSignedTransaction`), and refuses
 * one that cannot (§7.3); a route that waits is started in the app; any other refusal is the
 * route's own, in its words. A Ledger leaf answers like any other.
 */
export function siteRouteAnswer(input: {
    readonly reading: boolean;
    /**
     * The route's own refusal, in a line, when it has one — with what the site may be told of
     * it (a route held by an earlier signature: `SITE_BUSY`).
     */
    readonly refusal: string | null;
    readonly refusalForSite?: string | null;
    readonly mode: 'own-key' | 'immediate' | 'collect' | 'announce' | null;
    readonly withSignedTransaction: boolean;
    /** The site will shield it, or it is the shield's wrapper: never through a route. */
    readonly shield: boolean;
    /** The flow's own refusal of the route taken (a waiting one: the late-run rule), site-fixable. */
    readonly flowRefusal?: string | null;
}): SiteRouteAnswer {
    if (!input.withSignedTransaction) {
        return { kind: 'refuse', text: OLD_SITE_REFUSAL, site: OLD_SITE_REFUSAL };
    }
    if (input.shield) {
        return { kind: 'refuse', text: SHIELD_ROUTED_REFUSAL, site: SHIELD_ROUTED_REFUSAL };
    }
    if (input.flowRefusal) {
        return { kind: 'refuse', text: input.flowRefusal, site: input.flowRefusal };
    }
    if (input.refusal !== null) {
        return {
            kind: 'refuse',
            text: input.refusal,
            ...(input.refusalForSite ? { site: input.refusalForSite } : {}),
        };
    }
    if (input.reading || input.mode === null) return { kind: 'reading' };
    if (input.mode === 'collect' || input.mode === 'announce') return { kind: 'start-in-app' };
    if (input.mode === 'own-key') {
        return { kind: 'refuse', text: 'This account signs for itself.' };
    }
    return { kind: 'sign' };
}

/**
 * What the site is told when the person rejects a routed account's request: on a refusal, what
 * the site can act on (an old library, a shield, a price limit, a busy account, an undeclared
 * capability), else only that it was declined — the reason names keys and accounts on this
 * phone; otherwise the plain rejection every other request gets (undefined: `USER_REJECTED`).
 */
export function siteRefusalMessage(answer: SiteRouteAnswer | null): string | undefined {
    if (answer?.kind !== 'refuse') return undefined;
    return answer.site ?? SITE_DECLINED;
}

/** How long before a site's expiry its request stops being signed: the answer must reach it. */
export const SITE_EXPIRY_MARGIN_SECONDS = 15;

/**
 * Where a site's request stands on the phone: `open`; `expired` — its expiry is less than
 * `margin` seconds away (a signature may not reach the site in time); `gone` — the site no longer
 * waits. Nothing is signed, booked or started unless it is open. Pure.
 */
export function siteRequestStanding(input: {
    /** Seconds since the epoch, or null when the site did not say. */
    readonly expiryTimestamp: number | null;
    readonly nowMs: number;
    readonly stillWaiting: boolean;
    readonly marginSeconds?: number;
}): 'open' | 'expired' | 'gone' {
    if (!input.stillWaiting) return 'gone';
    if (
        input.expiryTimestamp !== null &&
        input.nowMs >=
            (input.expiryTimestamp - (input.marginSeconds ?? SITE_EXPIRY_MARGIN_SECONDS)) * 1000
    ) {
        return 'expired';
    }
    return 'open';
}

/** The shortest and longest era a routed signature for a site takes, in blocks. */
const SITE_ERA_MIN = 16;
const SITE_ERA_MAX = 64;

/**
 * The era a routed signature for a site is built with: the period the site asked for, within
 * [16, 64] blocks — long enough to pass the Face ID, never longer than the app's own. An era
 * it cannot read takes the longest (an immortal one never gets here: the payload check refuses
 * it). Pure.
 */
export function siteEraPeriod(era: unknown): number {
    if (typeof era !== 'string' || !/^0x[0-9a-f]{4}$/i.test(era)) return SITE_ERA_MAX;
    const encoded = parseInt(era.slice(2, 4), 16) + (parseInt(era.slice(4, 6), 16) << 8);
    const period = 2 << (encoded % 16);
    return Math.min(SITE_ERA_MAX, Math.max(SITE_ERA_MIN, period));
}

/**
 * Whether a session on `chainId` loses a routed account: only when its route was read on
 * that very network, with routed signing offered, and the chain showed none — never on a search
 * cut short, a reading not made, or another network's.
 */
export function routeKnownGone(input: {
    readonly routedOffered: boolean;
    readonly reach: SigningRouteReach;
    readonly readOn: string | null;
    readonly chainId: string;
}): boolean {
    return (
        input.routedOffered &&
        input.reach === 'none' &&
        input.readOn !== null &&
        genesisMatchesChain(input.readOn, input.chainId)
    );
}

/** An account a site's session keeps, and why: one rule for the host's sync and Manage site. */
export type SiteKeptAccount =
    /** On this network's list: it signs for sites, or a route not known gone may still. */
    | { readonly kind: 'here'; readonly wallet: StoredWallet }
    /** A dev account held while the network's verdict is pending: the verdict may show it. */
    | { readonly kind: 'awaiting-verdict'; readonly wallet: StoredWallet }
    /** A pure kept for the session's own chain, out of view on another network. */
    | {
          readonly kind: 'elsewhere';
          readonly wallet: StoredWallet;
          readonly network: KnownTaoNetworkId;
      };

/**
 * Whether a session on `chainId` keeps an account, in the host's order: one that
 * signs for sites; a dev account awaiting its verdict; with no row here, a pure kept for the
 * session's chain — kept while the package that says so is unread (`pureKeptOn` null); no other
 * row with a key of its own; a watched one unless its route is known gone there.
 */
export function siteKeptAccount(input: {
    readonly address: string;
    readonly chainId: string;
    readonly accounts: readonly {
        readonly wallet: StoredWallet;
        readonly signer: SiteSigner;
        readonly reach: SigningRouteReach;
        readonly readOn: string | null;
    }[];
    readonly awaitingVerdict: readonly StoredWallet[];
    readonly durable: readonly StoredWallet[];
    readonly pureKeptOn: (address: string, genesis: string) => boolean | null;
    readonly routedOffered: boolean;
}): SiteKeptAccount | null {
    const { address, chainId } = input;
    const entry = input.accounts.find(candidate =>
        isSameAccount(candidate.wallet.address, address)
    );
    if (entry && signsForSites(entry.signer)) return { kind: 'here', wallet: entry.wallet };
    const dev = input.awaitingVerdict.find(wallet => isSameAccount(wallet.address, address));
    if (dev) return { kind: 'awaiting-verdict', wallet: dev };
    if (!entry) {
        const genesis = knownGenesisOfCaip2(chainId);
        const network = genesis === null ? null : knownNetworkOfGenesis(genesis);
        const pure = input.durable.find(
            wallet =>
                isSameAccount(wallet.address, address) &&
                signerDescriptorOf(wallet)?.kind === 'pure_proxy'
        );
        if (!pure || genesis === null || network === null) return null;
        return input.pureKeptOn(pure.address, genesis) === false
            ? null
            : { kind: 'elsewhere', wallet: pure, network };
    }
    if (entry.wallet.source !== 'viewonly') return null;
    // Known gone only when read on the session's own network and found absent — not cut
    // short, not unread, never judged by another network's reading.
    const gone = routeKnownGone({
        routedOffered: input.routedOffered,
        reach: entry.reach,
        readOn: entry.readOn,
        chainId,
    });
    return gone ? null : { kind: 'here', wallet: entry.wallet };
}

/**
 * Whether Connected sites lets a row be checked or unchecked: an account the site was given can
 * always be taken back or kept; one with its key here can be given; a routed one only on the
 * session's own network, where its route was read.
 */
export function siteGrantTogglable(input: {
    readonly granted: boolean;
    readonly signer: SiteSigner;
    readonly sessionOnThisNetwork: boolean;
}): boolean {
    return (
        input.granted ||
        input.signer === 'key' ||
        (input.signer === 'routed' && input.sessionOnThisNetwork)
    );
}
