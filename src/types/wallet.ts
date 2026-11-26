/**
 * Wallet Type Definitions
 * Multi-wallet support with labels, source tracking, and wallet switching.
 */

// ─── Multi-Wallet ─────────────────────────────────────────────
import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import type {
    LedgerConnectionState,
    LedgerOperationOptions,
    LedgerWalletOperation,
    VerifiedLedgerAccount,
} from './ledger';

/** Every way a wallet can be added to the app and kept in the wallet store. */
export const WALLET_SOURCES = ['created', 'imported', 'viewonly', 'ledger'] as const;

/**
 * How a wallet came to be in the app: a stored source, or `dev` — an account Developer mode
 * lends while it shows it (`src/lib/dev-accounts.ts`), never stored.
 */
export type WalletSource = (typeof WALLET_SOURCES)[number] | 'dev';

/** Whether a stored value names a source this app still knows. */
export function isWalletSource(value: unknown): value is WalletSource {
    return (WALLET_SOURCES as readonly unknown[]).includes(value);
}

/**
 * Whether this source means the keys live in this app — the one predicate
 * behind every local signing / reveal / backup gate. Ledger keys live on the
 * device, so Ledger is explicitly outside the local source set. A dev account's
 * key lives here too, in memory only: it signs like the rest, and is kept out of
 * reveal and backup by name.
 */
export function isInAppSource(source: WalletSource): boolean {
    return source === 'created' || source === 'imported' || source === 'dev';
}

/**
 * Whether an account of this source is kept in the wallet store — every source but a dev
 * account, which Developer mode lends while it shows it. What is not stored is not backed up,
 * not restored over, not opened on at launch and not counted as the device's own.
 */
export function isStoredSource(source: WalletSource): boolean {
    return source !== 'dev';
}

export type WalletCryptoType = 'sr25519' | 'ed25519';
export type WalletMnemonicWordCount = 12 | 15 | 18 | 21 | 24;
/** Every length BIP39 defines, shortest first. */
export const MNEMONIC_WORD_COUNTS: readonly WalletMnemonicWordCount[] = [12, 15, 18, 21, 24];
/** What a new account gets unless the user asks for a longer phrase. */
export const DEFAULT_MNEMONIC_WORD_COUNT: WalletMnemonicWordCount = 12;

export const DEFAULT_WALLET_CRYPTO_TYPE: WalletCryptoType = 'sr25519';
export const LEDGER_APP_NAME = 'Polkadot' as const;

/** Public device identity only; reconnect hints never prove ownership of the key. */
export interface LedgerAccountDescriptor {
    version: 1;
    protocol: 'generic';
    /** Persist the supported app explicitly; never reinterpret another app's descriptor. */
    app: typeof LEDGER_APP_NAME;
    cryptoType: 'ed25519';
    ss58Prefix: 42;
    /** Exact 32-byte public key as 0x-prefixed hex. */
    publicKey: string;
    /** Canonical m/44'/354'/accountIndex'/0'/addressOffset' path. */
    derivationPath: string;
    accountIndex: number;
    addressOffset: number;
    // The device the account last connected through — set at import, refreshed on each
    // connect. A hint for reconnecting and a name to show; never proof of the key.
    deviceId?: string;
    /** The kit's model code (`nanoX`). */
    deviceModel?: string;
    /** The model's own name (`Ledger Nano X`). */
    deviceModelName?: string;
    deviceName?: string;
    /** The extension's `ledgerKeyHint`: kept as a backup brought it and written back. */
    keyHint?: string;
}

/**
 * `always` (the default) makes the watched address the active account, as adding one by hand
 * does; `if-none` only when no account is active — a restore adding it beside other accounts.
 */
export interface AddViewOnlyWalletOptions {
    activate?: 'always' | 'if-none';
    kept?: KeptRowIdentity;
    /** The network it is added on: a memory-only one keeps the row for its session only. */
    scope?: NetworkCacheScope;
}

/**
 * What a backup says of an account, kept on the row it becomes (`rowIdentity`): its id only
 * when well formed and not taken here, its date only when it reads as one.
 */
export interface KeptRowIdentity {
    id?: string;
    createdAt?: string;
    pinned?: false;
}

/**
 * What signs for an account this phone holds no key of — kept on a watched row only. `v` is the
 * descriptor's own version: the list keeps its shape, so an older build reading a row with one
 * keeps it as it is (it reads the row as a plain watched address) instead of dropping it.
 *
 * `delegated`: rights proven live on chain, nothing else kept. `multisig`: its signatories and
 * threshold, mirrored from the recovery package, which is the truth for them. `pure_proxy`: its
 * creation point lives in the recovery package. The names follow the browser extension's.
 */
export type StoredSignerDescriptor =
    | { readonly v: 1; readonly kind: 'delegated' }
    | {
          readonly v: 1;
          readonly kind: 'multisig';
          readonly signatories: readonly string[];
          readonly threshold: number;
      }
    | { readonly v: 1; readonly kind: 'pure_proxy' };

/** A descriptor as read from disk: a later build's may carry any version or kind, kept verbatim. */
export type StoredSignerRecord =
    | StoredSignerDescriptor
    | { readonly v: number; readonly kind: string; readonly [field: string]: unknown };

/** A wallet entry persisted in the wallet store. */
export interface StoredWallet {
    id: string;
    label: string;
    source: WalletSource;
    address: string;
    createdAt: string;
    /** Local in-app signing scheme. Missing legacy metadata is sr25519. */
    cryptoType?: WalletCryptoType;
    /** Ledger only: validate again before device use, including after hydration. */
    ledger?: LedgerAccountDescriptor;
    /**
     * Left out of the portfolio (the Portfolio screen and the watch). Absent means shown:
     * the key is only ever written as `true` or removed, never `false`.
     */
    hiddenFromPortfolio?: true;
    /**
     * Unpinned in the extension, where an account is pinned unless it says `false`: kept as a
     * backup brought it and written back, only ever `false`.
     */
    pinned?: false;
    /** Watched rows only: what signs for this account (`signer-descriptor.ts` reads it). */
    signer?: StoredSignerRecord;
    /**
     * A row a memory-only network added (a node kept on this phone until you leave): held for its
     * session in memory, never written to disk, gone when the session ends (`wallet-store.ts`).
     */
    ephemeral?: true;
}

/** Whether an account counts in the portfolio — the one predicate every portfolio view reads. */
export function isShownInPortfolio(wallet: Pick<StoredWallet, 'hiddenFromPortfolio'>): boolean {
    return wallet.hiddenFromPortfolio !== true;
}

// ─── Connection State ─────────────────────────────────────────

/**
 * Wallet connection state
 */
export interface WalletState {
    ledgerConnection?: LedgerConnectionState;
    address: string | null;
    isConnected: boolean;
    isConnecting: boolean;
    error: WalletError | null;
}

/**
 * Wallet error codes
 */
export type WalletErrorCode =
    | 'CONNECTION_FAILED'
    | 'CONNECTION_REJECTED'
    | 'WALLET_NOT_FOUND'
    | 'NETWORK_ERROR'
    | 'TIMEOUT'
    | 'UNKNOWN_ERROR';

/**
 * Wallet error
 */
export interface WalletError {
    code: WalletErrorCode;
    message: string;
    details?: unknown;
}

/**
 * One argument of a `TransactionMethod`, in the shape the call encoder coerces from metadata:
 * integers as decimal strings or safe integers, keys and byte blobs as hex, a flag as a
 * boolean, `null` for an absent `Option`, a struct as an object of its fields, a named enum
 * case as its name, a call as its method. JSON-safe on purpose — a method is kept and
 * compared as JSON.
 */
export type TransactionArg =
    | string
    | number
    | boolean
    | null
    | TransactionMethod
    | readonly TransactionArg[]
    | { readonly [field: string]: TransactionArg };

/**
 * Transaction method in its structured form
 * Describes the extrinsic call in a structured format
 */
export interface TransactionMethod {
    callName: string;
    args: Record<string, TransactionArg>;
    moduleName: string;
}

/**
 * Transaction payload for polkadot_signTransaction
 *
 * Key format requirements:
 * - method: Hex-encoded SCALE call data (e.g., "0x0741...")
 * - era: Hex-encoded mortal era string (e.g., "0x4502")
 * - nonce/blockNumber: Decimal strings, NOT hex
 * - specVersion/transactionVersion: Numbers, NOT hex strings
 * - withSignedTransaction: true to get full signed extrinsic back
 */
export type TransactionSigningProfile = 'standard' | 'ledger';

export interface TransactionPayload {
    address: string;
    blockHash: string; // 0x prefixed hex
    blockNumber: string; // 0x prefixed hex (NOT decimal!)
    era: string; // 0x prefixed hex mortal era
    genesisHash: string; // 0x prefixed hex
    method: string; // 0x prefixed hex SCALE call data
    nonce: string; // 0x prefixed hex (NOT decimal!)
    specVersion: string; // 0x prefixed hex (NOT number!)
    tip: string; // 0x prefixed hex (NOT decimal!)
    transactionVersion: string; // 0x prefixed hex (NOT number!)
    signedExtensions: string[];
    version: number; // This one stays as number (4)
    withSignedTransaction: boolean;
    mode?: 0 | 1;
    metadataHash?: string | null;
}

/** The runtime a payload is signed for, read from its hex: the one reading every pre-sign check uses. */
export function payloadSpecVersion(payload: Pick<TransactionPayload, 'specVersion'>): number {
    return Number(BigInt(payload.specVersion));
}

/**
 * Wallet adapter interface
 */
export interface WalletAdapter {
    readonly name: string;

    /**
     * Check if wallet is available
     */
    isAvailable(): Promise<boolean>;

    /**
     * Connect to wallet
     * Returns the connected address
     */
    connect(): Promise<string>;

    /**
     * Disconnect from wallet
     */
    disconnect(): Promise<void>;
    /** Ends only the session owning `address` (Ledger); no-op elsewhere. */
    disconnectAddress?(address: string): Promise<boolean>;

    /**
     * Get current connected address
     */
    getAddress(): Promise<string | null>;

    /**
     * Sign a message
     */
    signMessage(message: string): Promise<string>;

    /**
     * Sign and send a transaction
     */
    signTransaction(payload: TransactionPayload): Promise<string>;

    /**
     * Get supported chains
     */
    getSupportedChains(): string[];

    /**
     * Check if current session is valid (without throwing)
     */
    checkSessionValid(): Promise<boolean>;
}

// ─── In-App Wallet Setup ──────────────────────────────────────────────────

/** Steps in the in-app wallet setup flow. Used for progress indicators. */
export type WalletSetupStep =
    'intro' | 'seed-phrase' | 'quiz' | 'import-intro' | 'enter-phrase' | 'validating' | 'success';

/**
 * Wallet context value — multi-wallet aware.
 */
export interface WalletContextValue extends WalletState {
    /** True after persisted wallet selection has been resolved for this launch. */
    isHydrated: boolean;
    /** The currently active wallet (null when no wallet is active). */
    activeWallet: StoredWallet | null;
    /**
     * The accounts the network in view shows: every stored one but a pure proxy of another
     * network (it exists only on its own chain), the rows a node kept until you leave added for
     * its session, and the dev accounts shown.
     */
    wallets: StoredWallet[];
    /**
     * Every stored account, whatever network is in view, without what a session added: what a
     * backup carries, what a duplicate is checked against, what outlives every session.
     */
    walletsDurable: StoredWallet[];
    /** Whether the pure proxies kept for the network in view have been read for it. */
    puresKnown: boolean;
    /**
     * Whether a pure proxy's creation point is kept for the network of this genesis; null while
     * the package that says so has not read (unknown, so kept wherever that matters).
     */
    pureKeptOn(address: string, genesis: string): boolean | null;
    /** Whether the account list has been read; until then an empty list is not "none". */
    walletsRead: boolean;
    /** Reads the list again after a launch whose read failed, as a launch does. */
    readWalletsAgain(): Promise<void>;
    /** The names of every account stored on this device, any network's: a new name counts them. */
    labelsOnDevice: readonly string[];

    /** Generate a mnemonic + address without persisting. Phase 1 of wallet creation. */
    generateWalletPreview(
        cryptoType?: WalletCryptoType,
        wordCount?: WalletMnemonicWordCount,
        pendingMnemonic?: string
    ): Promise<{ id: string; mnemonic: string; address: string; cryptoType: WalletCryptoType }>;
    /** Persist and activate a previously previewed wallet. Phase 2 of wallet creation. */
    finalizeWalletCreation(
        id: string,
        label: string,
        mnemonic: string,
        cryptoType?: WalletCryptoType
    ): Promise<{ isFirstLocalWallet: boolean }>;
    /** Import an existing wallet from a mnemonic. */
    importInAppWallet(
        mnemonic: string,
        label: string,
        cryptoType?: WalletCryptoType,
        kept?: KeptRowIdentity
    ): Promise<{ isFirstLocalWallet: boolean }>;
    /** Add address for read-only portfolio access (no signing). */
    addViewOnlyWallet(
        address: string,
        label?: string,
        options?: AddViewOnlyWalletOptions
    ): Promise<void>;
    /** Own a Ledger onboarding/reconnect request before showing native discovery. */
    beginLedgerOperation(): LedgerWalletOperation;
    /** Retain the verified reconnect owner without replacing its device session. */
    captureLedgerOperation(expectedWalletId: string): LedgerWalletOperation;
    /** Live account identity, independent of a device session or consuming screen. */
    isAccountActive(walletId: string, address: string): boolean;
    /** Register a selection from the same live device session; cancellation rolls back the batch. */
    registerLedgerWallets(
        accounts: readonly { account: VerifiedLedgerAccount; label?: string }[],
        operation: LedgerWalletOperation
    ): Promise<StoredWallet[]>;
    /**
     * A Ledger account from a backup file, added without the device. The record must
     * already be checked (`getBackupLedgerAccount`); signing still needs the device.
     */
    restoreLedgerWallet(
        account: { address: string; descriptor: LedgerAccountDescriptor },
        label?: string,
        kept?: KeptRowIdentity
    ): Promise<void>;
    /**
     * Records the device of Ledger accounts that named none, after each one's address was
     * read from that device at its own path and matched the stored key. Resolves to how
     * many were linked.
     */
    linkLedgerDevice(
        walletIds: readonly string[],
        device: Pick<
            LedgerAccountDescriptor,
            'deviceId' | 'deviceModel' | 'deviceModelName' | 'deviceName'
        >
    ): Promise<number>;
    /** Switch the active wallet. */
    switchWallet(id: string): Promise<void>;
    /** Permanently remove a wallet from the device. */
    removeWallet(id: string): Promise<void>;
    /** Permanently remove several wallets; the active one, if among them, moves on once. */
    removeWallets(ids: readonly string[]): Promise<void>;
    /** Rename a wallet. */
    renameWallet(id: string, label: string): Promise<void>;
    /** Show the wallet in the portfolio, or leave it out. Affects nothing else. */
    setShownInPortfolio(id: string, shown: boolean): Promise<void>;

    /** Reconnect the current active wallet (no new wallet record). Returns new address. */
    reconnect: (
        options?: LedgerOperationOptions & { deviceId?: string; operation?: LedgerWalletOperation }
    ) => Promise<string>;
    signMessage: (message: string) => Promise<string>;
    signTransaction: (
        payload: TransactionPayload,
        options?: LedgerOperationOptions
    ) => Promise<string>;
    /**
     * Signs with a *different* local wallet than the active one.
     *
     * Exists for the MEV Shield relay account: the wrapper carrying the ciphertext is paid
     * for and signed by an account of the user's choosing, while the trade inside it is
     * signed by the account actually trading. Only in-app wallets qualify — a Ledger
     * account would need a second device session, and a watch-only one holds no key.
     */
    signTransactionAs: (walletId: string, payload: TransactionPayload) => Promise<string>;
    /** Reads the rows back from the store: after a definition or descriptor was kept there. */
    reloadWallets: () => Promise<void>;
    /**
     * Signs as the leaf of a route — the local key a proxy or multisig route ends in — while
     * the account in view is the one the route acts for (§10.6). An in-app leaf passes the
     * "Confirm transactions" check, as every in-app signature does; a Ledger leaf is reached
     * on its own device, its key read and compared, the device's buttons being the consent.
     * Refuses unless `route.target` is the account in view, and when that account changes, the
     * app leaves the foreground, or the leaf is no longer on this device.
     */
    signAsLeaf: (
        route: { readonly leaf: string; readonly target: string },
        payload: TransactionPayload,
        options?: LedgerOperationOptions
    ) => Promise<string>;
    /**
     * Signers scoped to ONE transaction intent: the "Confirm transactions"
     * prompt runs once, at the intent's first in-app signature, and the
     * intent's remaining signatures (a MEV wrapper and its retries) ride the
     * same consent. `deviceConfirmed` intents (Ledger — the device's buttons
     * are the consent) never raise the in-app prompt. Every signature still
     * takes a fresh App Lock lease, and the held consent dies with the
     * app-lock generation it was given under.
     */
    createTransactionIntent: (input: { deviceConfirmed: boolean }) => TransactionIntentSigners;
    /**
     * Signs for a site that asked over WalletConnect, as the in-app account `address` names —
     * whichever account is active. The caller has shown the request and had it swiped; the
     * fresh check (Face ID or the passcode, `prompt` on it) is made here, every time, and
     * throws `SiteAuthenticationError` when refused.
     */
    signPayloadForSite: (
        address: string,
        payload: TransactionPayload,
        prompt: string
    ) => Promise<{ signature: string; signedExtrinsic: string }>;
    /**
     * Signs for a site on the Ledger the account `address` names: the same fresh check
     * first, then the device's own review. The site's mode0 payload is rebuilt as mode1 with
     * the app's metadata digest and proof, and returned as the whole signed transaction (wST).
     */
    signSitePayloadOnLedger: (
        address: string,
        payload: TransactionPayload,
        prompt: string,
        options?: LedgerOperationOptions
    ) => Promise<{ signature: string; signedExtrinsic: string }>;
    /** Signs a site's message as `address`, inside the `<Bytes>` wrap; the bare signature. */
    signBytesForSite: (
        address: string,
        bytes: Uint8Array,
        prompt: string,
        options?: LedgerOperationOptions
    ) => Promise<string>;
    clearError: () => void;
}

/** What `createTransactionIntent` hands back: the intent's own signers. */
export interface TransactionIntentSigners {
    signTransaction(payload: TransactionPayload, options?: LedgerOperationOptions): Promise<string>;
    signTransactionAs(walletId: string, payload: TransactionPayload): Promise<string>;
    /**
     * Signs as a route's in-app leaf for the account in view (`signAsLeaf`), inside the same
     * consent: a routed shield's trade and wrapper.
     */
    signAsLeaf(
        route: { readonly leaf: string; readonly target: string },
        payload: TransactionPayload
    ): Promise<string>;
}
