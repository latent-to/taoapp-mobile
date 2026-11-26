/**
 * The wallet side of WalletConnect's `polkadot` namespace: what a site may ask this app for,
 * and the shape every request has to have before anything is shown, let alone signed.
 *
 * Pure: no client, no chain, no storage. The live checks — runtime, checkpoint, era — are
 * the chain client's (`checkExternalPayloadCurrent`); this module refuses what is wrong on
 * its face.
 */
import {
    hexToU8a,
    isHex,
    stringToU8a,
    u8aIsWrapped,
    u8aToString,
    u8aUnwrapBytes,
} from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { isSameAccount } from '@/src/lib/address-format';
import { assertSubtensorSignedExtensionIdentifiers } from '@/src/lib/subtensor-signed-extensions';
import type { TransactionValidity } from '@/src/lib/pending-transactions';
import type { TransactionPayload } from '@/src/types/wallet';
import type { WalletConnectPeerMetadata } from './sign-client';

export const POLKADOT_NAMESPACE = 'polkadot';
export const SIGN_TRANSACTION_METHOD = 'polkadot_signTransaction';
export const SIGN_MESSAGE_METHOD = 'polkadot_signMessage';
export const SUPPORTED_METHODS: readonly string[] = [SIGN_TRANSACTION_METHOD, SIGN_MESSAGE_METHOD];
/**
 * Sent when the user renames an account a site was given: data is the same JSON as the
 * `taoapp_accountNames` session property, for the session's accounts as they are named now.
 */
export const ACCOUNT_NAMES_EVENT = 'taoapp_accountNamesChanged';

export const SUPPORTED_EVENTS: readonly string[] = [
    'accountsChanged',
    'chainChanged',
    ACCOUNT_NAMES_EVENT,
];

/**
 * The names of the accounts a site was given, as `sessionProperties[ACCOUNT_NAMES_PROPERTY]`:
 * JSON of `{ [ss58 address]: name }`. WalletConnect's `polkadot` namespace carries addresses
 * only; this is our own property, read by tao.app and ignored by anyone else. Set when the
 * session is approved — WalletConnect has no way to change it afterwards.
 */
export const ACCOUNT_NAMES_PROPERTY = 'taoapp_accountNames';

/** `{ [address]: name }` as JSON — the session property's value and the event's data. */
export function accountNamesJson(accounts: readonly { address: string; name: string }[]): string {
    const names: Record<string, string> = {};
    for (const { address, name } of accounts) names[address] = name;
    return JSON.stringify(names);
}

export function accountNamesProperty(
    accounts: readonly { address: string; name: string }[]
): Record<string, string> {
    return { [ACCOUNT_NAMES_PROPERTY]: accountNamesJson(accounts) };
}

/** A JSON-RPC error a site reads. */
export interface DappRpcError {
    code: number;
    message: string;
    /** What a site reads by machine, beside the words (e.g. `{ reason: 'started-in-app' }`). */
    data?: Record<string, unknown>;
}

/**
 * A request refused for what it is, the reason in the message. Outside JSON-RPC's reserved
 * range on purpose: the SDK replaces the message of a reserved code ("Invalid params") with
 * its stock text, and the site would never learn why.
 */
export const REQUEST_REFUSED = 4000;
export const METHOD_NOT_FOUND = 4001;
/**
 * Not signed here, started in TAOApp instead: a route that waits for approvals or a delay.
 * The site stops following it; the person follows it in Pending. Information, not an
 * error — any site may receive it, and its message says where the work went.
 */
export const STARTED_IN_APP_CODE = 4002;
export const STARTED_IN_APP_DATA = { reason: 'started-in-app' } as const;

/**
 * The 4002's `data`: the reason, and the transaction this phone sent — its hash and the blocks
 * it may land in, inclusive — for the site to follow it on chain to its verdict
 * (`docs/dapp-integration.md`, Errors).
 */
export function startedInAppData(sent: {
    readonly extrinsicHash: string;
    readonly signedValidity: TransactionValidity;
}): Record<string, unknown> {
    return {
        ...STARTED_IN_APP_DATA,
        extrinsicHash: sent.extrinsicHash,
        firstValidBlock: sent.signedValidity.firstValidBlock,
        lastValidBlock: sent.signedValidity.lastValidBlock,
    };
}

// ─── Links ────────────────────────────────────────────────────

/** A WalletConnect v2 pairing URI, or null. */
export function parseWalletConnectUri(text: string): string | null {
    const value = text.trim();
    if (!/^wc:[0-9a-f]{64}@2\?/i.test(value)) return null;
    if (!/[?&]symKey=[0-9a-f]{64}(?:&|$)/i.test(value)) return null;
    if (!/[?&]relay-protocol=/.test(value)) return null;
    return value;
}

/** Parameters this app adds to a site's link, after the pairing URI. */
const OWN_LINK_PARAMS = ['from'] as const;

/**
 * A site's link to this app, and the query it carries: the app's own scheme
 * (`taoapp://wc?…`), or the https link on wallet.tao.app that iOS and Android hand to the
 * app as a Universal Link / App Link (`https://wallet.tao.app/wc?…`).
 */
const SITE_LINK = /^(?:taoapp:\/\/wc|https:\/\/wallet\.tao\.app\/wc)\/?\?(.*)$/i;

function siteLinkQuery(url: string): string | null {
    return SITE_LINK.exec(url.trim())?.[1] ?? null;
}

/**
 * The pairing URI a link carries: `taoapp://wc?uri=<encoded wc: URI>` or
 * `https://wallet.tao.app/wc?uri=<encoded wc: URI>`, as a site opens it from a phone's
 * browser. Anything else — the bare scheme a wallet returns the user with, the dev-client
 * link — is not ours and reads as null.
 */
export function parseDappDeepLink(url: string): string | null {
    const query = siteLinkQuery(url);
    if (query === null) return null;
    const at = /(?:^|&)uri=/.exec(query);
    if (!at) return null;
    const value = query.slice(at.index + at[0].length);
    // Encoded, as a site builds it: the URI ends at the next `&`.
    if (!/^wc:/i.test(value)) {
        try {
            return parseWalletConnectUri(decodeURIComponent(value.split('&')[0]));
        } catch {
            return null;
        }
    }
    // Delivered already decoded (some Android intents): the URI's own `&` parameters run on,
    // so only this app's own parameters are taken off before it is read.
    const own = value
        .split('&')
        .filter(part => !OWN_LINK_PARAMS.some(key => part.startsWith(`${key}=`)));
    return parseWalletConnectUri(own.join('&'));
}

/**
 * Whether a site's link was opened from a browser on this phone (`&from=browser`): the person
 * is then sent back to it after approving. The same link scanned from a computer's screen
 * carries no such mark.
 */
export function linkFromBrowser(url: string): boolean {
    return siteLinkQuery(url)?.split('&').includes('from=browser') ?? false;
}

/** The pairing topic of a `wc:` URI. */
export function pairingTopicOf(uri: string): string | null {
    return /^wc:([0-9a-f]{64})@/i.exec(uri)?.[1]?.toLowerCase() ?? null;
}

export type DappLinkAction =
    | { kind: 'pair'; uri: string; fromBrowser: boolean }
    | { kind: 'unavailable' }
    | { kind: 'ignore' };

/**
 * What a link opening the app does: a site's link pairs where sites can connect, and is
 * answered in words where they cannot — never dropped without a word. Any other link is
 * not ours.
 */
export function dappLinkAction(url: string | null, available: boolean): DappLinkAction {
    const uri = url ? parseDappDeepLink(url) : null;
    if (!uri || !url) return { kind: 'ignore' };
    return available
        ? { kind: 'pair', uri, fromBrowser: linkFromBrowser(url) }
        : { kind: 'unavailable' };
}

/**
 * What a scanned code or a pasted link pairs with: a bare WalletConnect URI, or a site's
 * link to this app (`taoapp://wc?uri=…` or `https://wallet.tao.app/wc?uri=…`) — the form a
 * site shows so a phone's own camera opens TAOApp.
 */
export function parsePairingText(text: string): string | null {
    return parseWalletConnectUri(text) ?? parseDappDeepLink(text);
}

/** `polkadot:<chain>:<ss58>` for an account on a chain. */
export function caip10(caip2: string, address: string): string {
    return `${caip2}:${address}`;
}

/** The SS58 addresses of a session's accounts on one chain. */
export function sessionAddresses(accounts: readonly string[] | undefined, caip2: string): string[] {
    const prefix = `${caip2}:`;
    return (accounts ?? [])
        .filter(account => account.startsWith(prefix))
        .map(account => account.slice(prefix.length))
        .filter(Boolean);
}

/** Longer than any honest name, description or URL; the rest is cut. */
const METADATA_TEXT_MAX = 200;
const METADATA_ICONS_MAX = 5;

function metadataText(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim().slice(0, METADATA_TEXT_MAX);
    return text === '' ? undefined : text;
}

/**
 * A site's metadata as the app reads it. It is whatever the site sent — any JSON at all —
 * so it is read once, where it comes in: text only where it is text, cut to a sane length,
 * and icons only as a few https URLs.
 */
export function normalizePeerMetadata(raw: unknown): WalletConnectPeerMetadata {
    const record = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const icons = Array.isArray(record.icons)
        ? record.icons
              .filter(
                  (icon): icon is string =>
                      typeof icon === 'string' &&
                      icon.length <= 2048 &&
                      /^https:\/\//i.test(icon.trim())
              )
              .map(icon => icon.trim())
              .slice(0, METADATA_ICONS_MAX)
        : [];
    const metadata: WalletConnectPeerMetadata = { icons };
    const name = metadataText(record.name);
    const description = metadataText(record.description);
    const url = metadataText(record.url);
    if (name !== undefined) metadata.name = name;
    if (description !== undefined) metadata.description = description;
    if (url !== undefined) metadata.url = url;
    return metadata;
}

/** A site's address bar: the host of the URL its metadata names, or the URL as given. */
export function siteHost(url: string | undefined): string {
    if (!url) return 'Unknown site';
    const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(url.trim());
    return match ? match[1].toLowerCase() : url.trim();
}

/**
 * Where a site is, as far as this app can tell. A site's metadata names its own URL, so that
 * alone proves nothing: only an origin WalletConnect's Verify confirmed is `confirmed`. Where
 * Verify caught the claim out (INVALID), the origin it attested is where the site really is,
 * and that is the address shown. A site reported as a scam is never confirmed.
 */
export interface SiteIdentity {
    host: string;
    confirmed: boolean;
}

export function siteIdentity(
    peerUrl: string | undefined,
    verify: { validation: string; origin: string | null; isScam?: boolean }
): SiteIdentity {
    const attested =
        (verify.validation === 'VALID' || verify.validation === 'INVALID') && verify.origin
            ? siteHost(verify.origin)
            : null;
    if (attested === null) return { host: siteHost(peerUrl), confirmed: false };
    return { host: attested, confirmed: verify.validation === 'VALID' && verify.isScam !== true };
}

/**
 * How far a site is vouched for (2026-10-27): `ours` — Verify confirmed it and it is one of
 * TAOApp's own (`isTaoAppHost`); `domain` — Verify confirmed its address, but the site is not
 * ours: real, not vouched for; `none` — not confirmed, caught out by Verify, or reported as a
 * scam. Read from the confirmed origin, never from what the site says of itself, so no site can
 * name itself into `ours`.
 */
export type SiteTrust = 'ours' | 'domain' | 'none';

export function siteTrust(identity: SiteIdentity): SiteTrust {
    if (!identity.confirmed) return 'none';
    return isTaoAppHost(identity.host) ? 'ours' : 'domain';
}

/**
 * How a site is shown wherever it is named — a request's head, the Connected sites row — so the
 * two never name one site differently (2026-10-27). A site of ours leads with its name, its
 * address under it; any other leads with the address it is checked by, and the name it gives
 * itself, which nothing checks, comes second and only where it says more than the address. Its
 * icon is shown for a site of ours alone: another's is a picture it chose — anyone's logo — and
 * fetching it tells that site the phone opened its request. VoiceOver hears "verified" with the
 * address, never beside the self-given name.
 */
export interface SiteFace {
    readonly trust: SiteTrust;
    readonly host: string;
    readonly confirmed: boolean;
    /** The line the site is named by. */
    readonly lead: string;
    /** The quiet line under it; null when there is nothing more to say. */
    readonly under: string | null;
    /** An https icon of a site of ours; null for any other, which is drawn as a globe. */
    readonly icon: string | null;
    /** The whole head as one phrase for a screen reader. */
    readonly spoken: string;
}

export function siteFace(
    peer: { readonly url?: string; readonly name?: string; readonly icons?: readonly string[] },
    verify: { validation: string; origin: string | null; isScam?: boolean }
): SiteFace {
    const identity = siteIdentity(peer.url, verify);
    const { host, confirmed } = identity;
    const trust = siteTrust(identity);
    const ownName = peer.name?.trim() ?? '';
    const name = ownName.toLowerCase() === host ? '' : ownName;
    const nameFirst = trust === 'ours' && name !== '';
    const calls = name !== '' ? `. Calls itself ${name}` : '';
    return {
        trust,
        host,
        confirmed,
        lead: nameFirst ? name : host,
        under: nameFirst ? host : name !== '' ? name : null,
        icon: trust === 'ours' ? (peer.icons?.find(url => /^https:\/\//.test(url)) ?? null) : null,
        spoken:
            trust === 'ours'
                ? `${nameFirst ? `${name}, ${host}` : host}, TAOApp verified`
                : trust === 'domain'
                  ? `${host}, domain verified${calls}`
                  : `${host}${calls}`,
    };
}

/**
 * How a system prompt (Face ID, the passcode) names the site: by its host only when Verify
 * confirmed it. A prompt shows nothing else, so an unconfirmed site never borrows a name there.
 */
export function promptSiteName(identity: SiteIdentity): string {
    return identity.confirmed ? identity.host : 'an unconfirmed site';
}

export type SignInVerdict =
    { ok: true } | { ok: false; reason: 'other-site' | 'unconfirmed'; message: string };

/**
 * Whether a Sign-In With Substrate message is signed for the site asking: only for a site
 * whose address Verify confirmed, and only for that address. A sign-in for another domain is
 * how a site passes off another site's sign-in as its own; one from a site that could not be
 * confirmed may be exactly that, with nothing to tell it apart.
 */
export function signInVerdict(domain: string, site: SiteIdentity): SignInVerdict {
    if (domain.toLowerCase() !== site.host) {
        return {
            ok: false,
            reason: 'other-site',
            message: `Sign-in is for ${domain}, not ${site.host}`,
        };
    }
    if (!site.confirmed) {
        return {
            ok: false,
            reason: 'unconfirmed',
            message: "This site's address could not be confirmed, so its sign-in is not signed.",
        };
    }
    return { ok: true };
}

/** tao.app and its subdomains — the one site this app is made with. */
export function isTaoAppHost(host: string): boolean {
    return host === 'tao.app' || host === 'www.tao.app' || host.endsWith('.tao.app');
}

// ─── Proposals ────────────────────────────────────────────────

interface NamespaceRequest {
    chains?: string[];
    methods?: string[];
    events?: string[];
}

export type ProposalRefusal = 'unsupported-chains' | 'unsupported-methods' | 'unsupported-events';

export type ProposalVerdict =
    { ok: true } | { ok: false; reason: ProposalRefusal; message: string };

/** The WalletConnect error a refused proposal is answered with. */
export const PROPOSAL_REFUSAL_ERRORS = {
    'unsupported-chains': 'UNSUPPORTED_CHAINS',
    'unsupported-methods': 'UNSUPPORTED_METHODS',
    'unsupported-events': 'UNSUPPORTED_EVENTS',
} as const satisfies Record<ProposalRefusal, string>;

/**
 * Whether this app can be the wallet a proposal asks for, on the chain in front of it.
 *
 * Everything a site *requires* must be ours: the `polkadot` namespace only, this chain
 * only, our two methods and our events only. What it lists as optional is answered with what
 * we have.
 */
export function evaluateProposal(
    proposal: {
        requiredNamespaces?: Record<string, NamespaceRequest>;
        optionalNamespaces?: Record<string, NamespaceRequest>;
    },
    caip2: string
): ProposalVerdict {
    const required = proposal.requiredNamespaces ?? {};
    for (const [key, namespace] of Object.entries(required)) {
        const chains = namespace.chains ?? (key.includes(':') ? [key] : []);
        if (!key.startsWith(POLKADOT_NAMESPACE) || chains.some(chain => chain !== caip2)) {
            return {
                ok: false,
                reason: 'unsupported-chains',
                message: 'The site asks for a network this app is not on.',
            };
        }
        if ((namespace.methods ?? []).some(method => !SUPPORTED_METHODS.includes(method))) {
            return {
                ok: false,
                reason: 'unsupported-methods',
                message: 'The site asks for something this wallet cannot do.',
            };
        }
        if ((namespace.events ?? []).some(event => !SUPPORTED_EVENTS.includes(event))) {
            return {
                ok: false,
                reason: 'unsupported-events',
                message: 'The site asks for something this wallet cannot do.',
            };
        }
    }
    const offered = [
        ...Object.entries(required),
        ...Object.entries(proposal.optionalNamespaces ?? {}),
    ].some(
        ([key, namespace]) =>
            key.startsWith(POLKADOT_NAMESPACE) &&
            (namespace.chains ?? (key.includes(':') ? [key] : [])).includes(caip2)
    );
    if (!offered) {
        return {
            ok: false,
            reason: 'unsupported-chains',
            message: 'The site does not ask for the network this app is on.',
        };
    }
    return { ok: true };
}

// ─── Requests ─────────────────────────────────────────────────

export class DappRequestError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DappRequestError';
    }
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HEX_NUMBER = /^0x[0-9a-fA-F]+$/;

function hexField(payload: Record<string, unknown>, key: string, max: bigint): string {
    const value = payload[key];
    if (typeof value !== 'string' || !HEX_NUMBER.test(value) || BigInt(value) > max) {
        throw new DappRequestError(`The transaction's ${key} is malformed.`);
    }
    return value;
}

/** `polkadot_signTransaction` params, or a refusal naming what is wrong. */
export function parseSignTransactionParams(params: unknown): {
    address: string;
    payload: TransactionPayload;
    /**
     * The site will encrypt this transaction for MEV Shield (`shield: true` beside `address`
     * and `transactionPayload`): an account that signs through another one cannot be shielded.
     */
    shield: boolean;
} {
    const record = (params ?? {}) as Record<string, unknown>;
    const raw = record.transactionPayload as Record<string, unknown> | undefined;
    if (!raw || typeof raw !== 'object') {
        throw new DappRequestError('The request carries no transaction.');
    }
    const address = typeof record.address === 'string' ? record.address : raw.address;
    if (typeof address !== 'string' || typeof raw.address !== 'string') {
        throw new DappRequestError('The request names no account.');
    }
    if (!isSameAccount(address, raw.address)) {
        throw new DappRequestError('The request and its transaction name different accounts.');
    }
    const u32 = (1n << 32n) - 1n;
    for (const key of ['genesisHash', 'blockHash'] as const) {
        if (typeof raw[key] !== 'string' || !HEX32.test(raw[key] as string)) {
            throw new DappRequestError(`The transaction's ${key} is malformed.`);
        }
    }
    if (typeof raw.method !== 'string' || !/^0x(?:[0-9a-fA-F]{2}){2,}$/.test(raw.method)) {
        throw new DappRequestError('The transaction carries no call.');
    }
    if (typeof raw.era !== 'string' || !/^0x[0-9a-fA-F]{4}$/.test(raw.era)) {
        // A one-byte era is `0x00`: immortal. Everything signed here expires.
        throw new DappRequestError('Transactions that never expire are not signed.');
    }
    if (raw.version !== 4) {
        throw new DappRequestError('Only version 4 transactions are signed.');
    }
    if (raw.assetId !== undefined && raw.assetId !== null) {
        throw new DappRequestError('Fees paid in another asset are not supported.');
    }
    // CheckMetadataHash: a site's metadata hash is a claim about metadata this app did not
    // read. Until the app computes its own, only the disabled mode is signed.
    if ((raw.mode !== undefined && raw.mode !== 0) || (raw.metadataHash ?? null) !== null) {
        throw new DappRequestError('Metadata-hash transactions are not supported yet.');
    }
    const signedExtensions = raw.signedExtensions;
    if (!Array.isArray(signedExtensions) || !signedExtensions.every(e => typeof e === 'string')) {
        throw new DappRequestError("The transaction's extensions are malformed.");
    }
    try {
        assertSubtensorSignedExtensionIdentifiers(signedExtensions as string[]);
    } catch {
        throw new DappRequestError('The transaction is not built for this chain.');
    }
    try {
        decodeAddress(address);
    } catch {
        throw new DappRequestError('The request names no account.');
    }
    const payload: TransactionPayload = {
        address: raw.address,
        blockHash: raw.blockHash as string,
        blockNumber: hexField(raw, 'blockNumber', u32),
        era: raw.era,
        genesisHash: raw.genesisHash as string,
        method: raw.method,
        nonce: hexField(raw, 'nonce', u32),
        specVersion: hexField(raw, 'specVersion', u32),
        // ChargeTransactionPayment carries the tip as Compact<u64>.
        tip: hexField(raw, 'tip', (1n << 64n) - 1n),
        transactionVersion: hexField(raw, 'transactionVersion', u32),
        signedExtensions: signedExtensions as string[],
        version: 4,
        withSignedTransaction: raw.withSignedTransaction === true,
        mode: 0,
        metadataHash: null,
    };
    return { address, payload, shield: record.shield === true };
}

/** The genesis a CAIP-2 id names: its 32 hex characters, which a genesis hash must open with. */
export function genesisMatchesChain(genesisHash: string, caip2: string): boolean {
    const reference = caip2.split(':')[1]?.toLowerCase();
    return !!reference && genesisHash.toLowerCase().slice(2, 34) === reference;
}

export interface MessageToSign {
    address: string;
    /** The bytes the site sent, before the `<Bytes>` wrap. */
    bytes: Uint8Array;
    /** The bytes as text, when they read as text. */
    text: string | null;
}

/**
 * `polkadot_signMessage` params. Wallets in the wild read `message` (Nova, SubWallet) and the
 * specification writes `data`; both are taken, hex or plain text.
 *
 * A message the site wrapped in `<Bytes>…</Bytes>` itself is read without the wrap: the
 * signature wraps it once (`u8aWrapBytes` leaves a wrapped message as it is), so what is
 * shown and checked is exactly what the signature stands for. One wrapped twice, or carrying
 * an Ethereum prefix, could only stand for something other than what it shows, and is refused.
 */
export function parseSignMessageParams(params: unknown): MessageToSign {
    const record = (params ?? {}) as Record<string, unknown>;
    const address = record.address;
    if (typeof address !== 'string') throw new DappRequestError('The request names no account.');
    try {
        decodeAddress(address);
    } catch {
        throw new DappRequestError('The request names no account.');
    }
    const raw = typeof record.message === 'string' ? record.message : record.data;
    if (typeof raw !== 'string') throw new DappRequestError('The request carries no message.');
    let bytes = isHex(raw) ? hexToU8a(raw) : stringToU8a(raw);
    if (u8aIsWrapped(bytes, false)) bytes = u8aUnwrapBytes(bytes);
    if (u8aIsWrapped(bytes, true)) {
        throw new DappRequestError('This message is already wrapped, so it is not signed.');
    }
    return { address, bytes, text: readableText(bytes) };
}

/** The bytes as text when they are printable UTF-8, else null. */
function readableText(bytes: Uint8Array): string | null {
    if (bytes.length === 0) return '';
    const text = u8aToString(bytes);
    if (text.includes('�')) return null;
    // Control characters other than line breaks and tabs mean bytes, not words.
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return null;
    return text;
}

// ─── Sign-In With Substrate ───────────────────────────────────

export interface SiwsMessage {
    domain: string;
    address: string;
    statement: string | null;
    uri: string | null;
    chainId: string | null;
    nonce: string | null;
    issuedAt: string | null;
    expirationTime: string | null;
}

/**
 * A Sign-In With Substrate message (EIP-4361's shape), read for display. Signature checks are
 * the site's; what the wallet does with this is show the domain the sign-in is for.
 */
export function parseSiwsMessage(text: string): SiwsMessage | null {
    // Read as a lenient verifier would: no byte-order mark, any line ending, nothing before.
    const lines = text
        .replace(/^\uFEFF/, '')
        .replace(/\r\n?/g, '\n')
        .trimStart()
        .split('\n');
    const head = /^(\S+) wants you to sign in with your .+ account:$/.exec(lines[0] ?? '');
    if (!head || !lines[1]) return null;
    const field = (name: string) => {
        const line = lines.find(entry => entry.startsWith(`${name}: `));
        return line ? line.slice(name.length + 2).trim() : null;
    };
    const statement =
        lines[2] === '' && lines[3] && !/^[A-Z][A-Za-z ]+: /.test(lines[3]) ? lines[3] : null;
    return {
        domain: head[1],
        address: lines[1].trim(),
        statement,
        uri: field('URI'),
        chainId: field('Chain ID'),
        nonce: field('Nonce'),
        issuedAt: field('Issued At'),
        expirationTime: field('Expiration Time'),
    };
}

export type SignInReading =
    | { kind: 'message' }
    | { kind: 'sign-in'; siws: SiwsMessage }
    | { kind: 'unreadable'; message: string }
    | { kind: 'other-account'; message: string };

/**
 * Unicode's invisible format characters (category Cf): the soft hyphen, zero-width spaces and
 * joiners, word joiners, direction marks and overrides, the byte-order mark, tag characters.
 * Spelt out rather than as `\p{Cf}`, which not every engine this ships on reads; a test
 * holds the list to the category.
 */
const FORMAT_CHARACTERS =
    /[\u00AD\u0600-\u0605\u061C\u06DD\u070F\u0890\u0891\u08E2\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\u{110BD}\u{110CD}\u{13430}-\u{1343F}\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0001}\u{E0020}-\u{E007F}]/gu;

/** The text as a reader sees it: every invisible format character taken out, nothing else. */
export function withoutFormatCharacters(text: string): string {
    return text.replace(FORMAT_CHARACTERS, '');
}

/**
 * Words a sign-in carries, in any capitals, anywhere in the message, with any run of white
 * space between them (a no-break space included) once the invisible characters are out.
 * Letters are not folded: the phrase spelt with look-alikes (a Cyrillic а) stays a plain
 * message, because no verifier that reads the phrase as written takes it for a sign-in.
 */
const SIGN_IN_PHRASE = /wants\s+you\s+to\s+sign\s+in\s+with/i;

/**
 * Whether a message is a sign-in. One that reads as a sign-in is checked as one: for the
 * account asked to sign it here (its address line, in any address format), and later, by
 * `signInVerdict`, for the site it comes from (its domain). One that only looks like one —
 * the words are there but not in the shape this app reads, or around bytes that are not
 * text — is refused: signed as a plain message, a verifier more lenient than this parser
 * could still take it as a sign-in, unchecked.
 */
export function readSignIn(message: MessageToSign): SignInReading {
    const siws = message.text === null ? null : parseSiwsMessage(message.text);
    if (siws) {
        if (!isSameAccount(siws.address, message.address)) {
            return {
                kind: 'other-account',
                message: 'This sign-in is for another account, so it is not signed.',
            };
        }
        return { kind: 'sign-in', siws };
    }
    if (SIGN_IN_PHRASE.test(withoutFormatCharacters(message.text ?? u8aToString(message.bytes)))) {
        return {
            kind: 'unreadable',
            message: 'This sign-in message could not be read, so it is not signed.',
        };
    }
    return { kind: 'message' };
}
