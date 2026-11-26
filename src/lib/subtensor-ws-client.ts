import { ExtrinsicSubmissionUncertainError } from '@/src/types/ledger';
import type { TransactionPublicationGuard } from '@/src/types/ledger';
/**
 * Direct WebSocket Client for Subtensor Blockchain
 *
 * Connects directly to Subtensor RPC nodes using native React Native WebSocket.
 * Uses Polkadot.js SCALE codec for proper encoding/decoding.
 */

import { AppState } from 'react-native';
import { TypeRegistry } from '@polkadot/types';
import type { Metadata } from '@polkadot/types/metadata';
import type { DispatchError, EventRecord } from '@polkadot/types/interfaces/system';
import {
    checkAddress,
    decodeAddress,
    xxhashAsU8a,
    blake2AsU8a,
    blake2AsHex,
} from '@polkadot/util-crypto';
import { u8aToHex, hexToU8a, u8aConcat, compactStripLength } from '@polkadot/util';
import { SS58_ADDRESS_SOURCE } from '@/src/lib/address-format';
import { walkHeights } from './block-walk';
import { decodeSubnetInfoV2 } from './scale-codec-utils';
import {
    enumerateNetworkNetuids,
    fetchHotkeyAlphaByNetuid,
    fetchMyValidatorsSnapshot,
    myValidatorsKeys,
    type HotkeyAlphaRow,
    type MyValidatorsChainReader,
    type MyValidatorsSnapshot,
} from './my-validators';
import {
    decodeChainIdentityV2,
    decodeSubnetIdentityV3,
    fetchOwnedSubnets,
    fetchColdkeyIdentityEligibility,
    subnetAdminKeys,
    type DecodedColdkeyIdentity,
    type DecodedSubnetIdentity,
} from './subnet-admin';
import { fetchHalvingSnapshot, type HalvingSnapshot } from './halvings';
import {
    readColdkeyIdentities,
    readRootMetagraph,
    readSubnetValidators,
    readValidatorIdentities,
    type BackendlessChainReader,
    type SubnetValidator,
} from '@/src/backendless/validators';
import type { MetagraphItem, ValidatorIdentity } from '@/src/types/api';
import {
    decodeBasketSummary,
    fetchBasketBuyCheck,
    fetchBasketList,
    BASKET_SUMMARY_RUNTIME_METHOD,
    basketBuyKeys,
    type BasketList,
    type BasketBuyCheck,
    type BasketCard,
} from './basket-buy';
import {
    basketPreviewSupported,
    CLAIM_PREVIEWS_RUNTIME_METHOD,
    decodeClaimPreviews,
    fetchBasketValue,
    fetchClaimCheck,
    fetchRootClaimSnapshot,
    type BasketValue,
    type ClaimCheck,
    type RootClaimChainReader,
    type RootClaimSnapshot,
} from './root-claim';
import {
    fetchStakeLockSnapshot,
    type StakeLocksChainReader,
    type StakeLockSnapshot,
} from './stake-locks';
import { decodeSubnetMetadataRuntimeResult, type SubnetMetadataSnapshot } from './subnet-metadata';
import { formatDispatchErrorForUser } from './subtensor-dispatch-errors';
import { createSubtensorCallEncoder, type SubtensorCallEncoder } from './subtensor-call-encoder';
import {
    createSubtensorCallDecoder,
    type CallDecodeResult,
    type CallReadResult,
    type CallStructure,
    type SubtensorCallDecoder,
} from './subtensor-call-decoder';
import { callHashOf } from './call-hash';
import { createSubtensorStorageCodec, type SubtensorStorageCodec } from './subtensor-storage-codec';
import {
    ALL_PROXY_TYPES_ARGUMENT,
    GET_PROXY_FILTERS,
    GET_PROXY_TYPES,
    parseProxyFilterTable,
    PROXY_FILTER_RUNTIME_API,
    runtimeHasProxyFilters,
    type ProxyFilterTable,
} from './proxy-filters';
import type { PinnedStateReader } from './proxy-relations';
import type { ChainSetupPhase } from './network-ux';
import type { RouteLayer } from './route-calls';
import { callNodeOf, openingCallOf, type CallNode, type OpeningCall } from './opening-call';
import { decodeRuntimeApiResult, prepareRegistry } from './runtime-api-v15';
import type {
    TransactionPayload,
    TransactionMethod,
    TransactionSigningProfile,
} from '@/src/types/wallet';
import { captureError, captureWarning, logWarning } from './sentry-utils';
import { MIN_VISIBLE_STAKE_RAO } from './holdings-valuation';
import {
    buildSubtensorSigningData,
    assembleSubtensorExtrinsic,
    extractSubtensorSignedExtensionMetadata,
    SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS,
    validateSubtensorSignedExtensionMetadata,
} from './subtensor-signed-extensions';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import {
    deriveCustomDirectCapabilities,
    type CustomDirectCapabilities,
} from '@/src/lib/custom-rpc';
import {
    MetadataCacheConflictError,
    subtensorMetadataCache,
    type MetadataCacheIdentity,
} from './subtensor-metadata-cache';
import {
    decodeSubnetAlphaPrices,
    decodeSubnetTradeRuntimeResults,
    type SubnetTradeItem,
} from './subnet-trade';

import {
    waitForLedgerRequest,
    createLedgerPreparedTransaction,
    createLedgerSitePreparedTransaction,
    createLedgerMetadata,
    decodeLedgerMetadataEnvelope,
    validateLedgerPayload,
    assertLedgerEraCurrent,
    type LedgerPreparedTransaction,
} from './ledger-transaction';
import type { LedgerOperationOptions } from '@/src/types/ledger';

export const RAO_PER_TAO = 1_000_000_000;

/**
 * One u64 field of the swap simulation's result, as rao. `.toJSON()` would hand back a JS
 * number below 2^53 and a hex string above it; `.toBigInt()` is the value itself.
 */
function swapSimAmountRao(decoded: unknown, field: 'taoAmount' | 'alphaAmount' | 'taoFee'): bigint {
    const value = (decoded as { get(key: string): { toBigInt(): bigint } | undefined }).get(field);
    return value ? value.toBigInt() : 0n;
}

/**
 * Dust fallback for when the chain's own threshold cannot be read. The real cutoff is
 * `SubtensorModule.InitialMinStake` from runtime metadata; this floor only covers the moment
 * before metadata is available. The exact rao value lives in holdings-valuation, where the
 * display dust rule reads it; this is its float shadow for the TAO-denominated fallback.
 */
export const MIN_VISIBLE_STAKE_TAO = Number(MIN_VISIBLE_STAKE_RAO) / RAO_PER_TAO;

/** How long an ordinary RPC may run before it is declared timed out. */
const RPC_TIMEOUT_MS = 30_000;

/**
 * TLS + WS upgrade + the four serial handshake reads must fit this window. On a slow
 * mobile link (600 ms RTT) 8 s was not enough and read as "no connection" where a
 * patient dial would have connected; a dead endpoint still fails fast on its own.
 */
const CONNECT_TIMEOUT_MS = 15_000;

/**
 * The metadata artifacts are ~1.6 MB and restart from byte zero on a timeout, so under
 * the ordinary 30 s cap a slow link could never finish the download; signing setup
 * then deserves a window sized to the payload, not to a figure read.
 */
const METADATA_RPC_TIMEOUT_MS = 120_000;

/** 'meta' magic plus the version byte 14: the cheap shape check for signing metadata. */
const V14_METADATA_PREFIX = '0x6d6574610e';

/**
 * The bytes must be the artifact they claim to be before anyone decodes with them or
 * they reach disk. V15 runs the very registry preparation its readers decode with, so
 * the check and the warm-up are one step; V14 keeps its full decode (signed extensions
 * included) with its signing consumers, and only the shape is read here.
 */
function assertRuntimeMetadataArtifact(
    artifact: MetadataCacheIdentity['artifact'],
    metadataHex: string
): void {
    if (artifact === 'runtime-api-v15') {
        prepareRegistry(metadataHex);
        return;
    }
    if (!metadataHex.toLowerCase().startsWith(V14_METADATA_PREFIX)) {
        throw new Error('Subtensor signing metadata is not V14');
    }
}
/** The liveness probe is a single cheap round trip, so it gets a much shorter window. */
const PROBE_TIMEOUT_MS = 5_000;

export class SubtensorGenesisMismatchError extends Error {
    readonly code = 'SUBTENSOR_GENESIS_MISMATCH';
}

const SUBNET_METADATA_RUNTIME_METHOD = 'SubnetInfoRuntimeApi_get_all_dynamic_info';
const SUBNET_PRICE_RUNTIME_METHOD = 'SwapRuntimeApi_current_alpha_price_all';
const STAKE_INFO_RUNTIME_METHOD = 'StakeInfoRuntimeApi_get_stake_info_for_coldkey';
const METADATA_V15_RUNTIME_METHOD = 'Metadata_metadata_at_version';
const METADATA_V15_INPUT = '0x0f000000';
const EMPTY_ACCOUNT_ID_HEX = `0x${'00'.repeat(32)}`;
const SYSTEM_ACCOUNT_INFO_BYTES = 56;

// Re-export for convenience
export type { TransactionPayload, TransactionMethod };

// Call index cache for SubtensorModule calls
interface CallIndex {
    palletIndex: number;
    callIndex: number;
}

interface RPCRequest {
    id: number;
    jsonrpc: string;
    method: string;
    params: any[];
}

/** A structured node response, unlike a transport timeout or socket loss. */
class RpcResponseError extends Error {
    constructor(
        readonly code: number,
        message: string,
        /** The node's detail: for a refused transaction, the pool's reason. */
        readonly data?: unknown
    ) {
        super(`RPC Error: ${message} (${code})`);
    }
}

/** `author_submitExtrinsic` refused as an invalid transaction. */
const INVALID_TRANSACTION_CODE = 1010;

/**
 * Whether the node turned a transaction away because whoever pays its fee cannot: the pool's
 * `InvalidTransaction::Payment`. With a proxy whose real has agreed to pay, that payer is the
 * real account, not the signer — the words for it say "the account paying the fee".
 */
export function isFeePaymentRefusal(error: unknown): boolean {
    return (
        error instanceof RpcResponseError &&
        error.code === INVALID_TRANSACTION_CODE &&
        typeof error.data === 'string' &&
        /inability to pay/i.test(error.data)
    );
}

interface RPCResponse {
    id: number;
    jsonrpc: string;
    result?: any;
    error?: {
        code: number;
        message: string;
        data?: unknown;
    };
}

/**
 * A failure of the link to the node — connecting, verifying, or carrying a request —
 * never an answer about the thing asked. The one base every caller may classify by,
 * so nothing anywhere decides by message text.
 */
export class ChainConnectionError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ChainConnectionError';
    }
}

/** Whether an error is a failure of the link, not an answer about the thing asked. */
export function isConnectionFailure(error: unknown): error is ChainConnectionError {
    return error instanceof ChainConnectionError;
}

/**
 * One voice for a failed chain read. A connection failure is quiet: console.log keeps
 * LogBox closed, and a Sentry Logs line keeps the remote trace (a timeout already sent
 * its warning from the request timer, so it is not reported twice). Anything else is a
 * real error and stays loud.
 */
export function logChainFailure(tag: string, error: unknown): void {
    if (isConnectionFailure(error)) {
        console.log(tag, error.message);
        if (!(error instanceof RpcTimeoutError)) logWarning(`${tag} ${error.message}`);
        return;
    }
    console.error(tag, error);
}

/**
 * The node did not answer within the request's window. The socket itself may be alive —
 * the probe decides that — so this never means "ask again" by itself. The message is the
 * one it always had: tests and logs read it.
 */
export class RpcTimeoutError extends ChainConnectionError {
    constructor(readonly method: string) {
        super(`Request timeout for ${method}`);
        this.name = 'RpcTimeoutError';
    }
}

/**
 * A request the node's socket closed under — the app was put away and the connection died
 * with it, or the network dropped. The request may be asked again on a new connection. The
 * message is the one it always had: callers read it.
 */
export class SocketClosedError extends ChainConnectionError {
    constructor(message: string) {
        super(message);
        this.name = 'SocketClosedError';
    }
}

/**
 * A transport failure during a capability probe is not a capability verdict: rethrown,
 * it surfaces as a connection failure instead of reading as "not compatible". A
 * timeout's own message names an RPC method, so it gets a sentence a user can act on.
 */
export function rethrowProbeTransportFailure(error: unknown): void {
    if (error instanceof RpcTimeoutError) {
        throw new ChainConnectionError('Custom RPC answered too slowly to prove itself.');
    }
    if (error instanceof ChainConnectionError) throw error;
}

interface PendingRequest {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout;
    /** Named in the log when the socket closes under it. */
    method: string;
    /**
     * A metadata download: hundreds of kilobytes in one frame. While one is on the wire
     * the probe does not judge the socket — it would queue behind the frame and depose a
     * living link on a slow network; the download's own timer is the verdict then.
     */
    heavy: boolean;
}

interface RuntimeMetadataSnapshot {
    metadata: Metadata;
    /** Raw SCALE metadata, as the call encoder consumes it. */
    metadataBytes: Uint8Array;
    signedExtensions: string[];
    specVersion: number;
}

interface CallEncoderSnapshot {
    encoder: SubtensorCallEncoder;
    specVersion: number;
}

interface CallDecoderSnapshot {
    decoder: SubtensorCallDecoder;
    specVersion: number;
}

interface StorageCodecSnapshot {
    codec: SubtensorStorageCodec;
    /** The verified chain it was built for (Network Cache Invariant), beside its runtime. */
    genesisHash: string | null;
    specVersion: number;
}

/** Where a transaction someone else built stands against the live chain. */
export interface ExternalPayloadStanding {
    /** The head the check read. */
    readonly currentBlock: number;
    /** The first block the transaction is no longer valid in. */
    readonly deathBlock: number;
}

interface CallIndicesSnapshot {
    indices: Map<string, CallIndex>;
    specVersion: number;
}

export interface SubtensorWSClientConfig {
    readonly endpoints: readonly string[];
    readonly expectedGenesisHash: string | null;
    readonly metadataPersistence?: 'persistent' | 'memory-only';
    readonly redactEndpointLogs?: boolean;
}

export interface StakeInfo {
    hotkey: string;
    coldkey: string;
    netuid: number;
    stake: number;
    /**
     * The same holding in exact rao, straight from the codec.
     * `stake` is `stakeRao / 1e9` and cannot be turned back into it, so anything that has
     * to match the chain exactly — a full exit above all — must read this instead.
     */
    stakeRao: bigint;
    /**
     * Decoded because the SCALE tuple carries it, but the chain hardcodes it to 0
     * (rpc_info/stake_info.rs) — never consume it; locks come from `stake-locks.ts`.
     */
    locked: number;
    emission: number;
    taoEmission: number;
    drain: number;
    isRegistered: boolean;
    // Computed field for display
    validator: string;
}

/**
 * A Bittensor account address: the shape ('5' and 47 base58 characters) and the SS58
 * checksum for the network's prefix. A typo that keeps the shape — one character changed —
 * fails the checksum here, where it is typed, instead of at signing.
 */
export const isValidSubstrateAddress = (address: string): boolean =>
    new RegExp(`^${SS58_ADDRESS_SOURCE}$`).test(address) &&
    checkAddress(address, TAO_NETWORK_PROFILES.finney.ss58Prefix)[0];

/** An account's balances in rao, as `System.Account` stores them. */
export interface AccountBalancesRao {
    /** What the account holds outside any reserve. */
    readonly free: bigint;
    /** Set aside by the runtime, outside `free`. */
    readonly reserved: bigint;
    /** The part of `free` plus `reserved` that locks and holds keep in place. */
    readonly frozen: bigint;
}

const NO_ACCOUNT_BALANCES: AccountBalancesRao = Object.freeze({
    free: 0n,
    reserved: 0n,
    frozen: 0n,
});

// Truncate a Substrate address for display (first 6 and last 4 characters)

/** Result of waiting for an extrinsic to be included and executed on-chain. */
/**
 * Where an extrinsic landed, alongside how it went.
 *
 * The block is part of the answer, not a detail of finding it: an encrypted submission is
 * two extrinsics, and the second one is looked for *in the block the first landed in* —
 * that is where the block author puts it. Without the block, the only way to find the
 * inner transaction would be to scan blindly forward.
 */
/** How an extrinsic dispatched, before it is said where. */
type ExtrinsicDispatchResult =
    | { status: 'included'; dispatchSuccess: true; routedEffect?: RoutedEffect }
    | { status: 'included'; dispatchSuccess: false; message: string; errorName?: string };

/**
 * What a routed signature left on chain when its inner call did not simply run: a multisig
 * operation opened and waiting for approvals, or a call announced and waiting for its delay.
 */
export type RoutedEffect = 'opened' | 'approved' | 'announced';

/** The events a route's own wrappers leave; anything else an extrinsic emits is not read here. */
const ROUTE_EVENTS = new Set([
    'proxy.ProxyExecuted',
    'proxy.Announced',
    'multisig.MultisigExecuted',
    'multisig.NewMultisig',
    'multisig.MultisigApproval',
    'multisig.MultisigCancelled',
    'utility.BatchCompleted',
    'utility.BatchInterrupted',
    'utility.ItemCompleted',
]);

type DispatchResultField = { isErr?: boolean; asErr?: DispatchError };

/**
 * How a routed signature's own wrappers report the call they carried. A wrapper's event is
 * deposited after what it dispatched, so the outermost comes last: each layer, outermost first,
 * is matched to the next event from the end. A `ProxyExecuted` or `MultisigExecuted` that
 * failed is the verdict, and so is the envelope's interrupted item; an opening multisig (its
 * operation stored — an opening never names a timepoint, so it never approves another's, it is
 * refused with `NoTimepoint`) or an announcement ends the walk with what it left. A failed `as_multi_threshold_1` returns its error, so its event is rolled
 * back and the layer above carries it. The intent's own events lie below every layer and are
 * never read: a batch or proxy inside the intent says what it says unrouted.
 *
 * Null when the events lack the shape the layers promise: not read, never guessed.
 */
export function readRoutedDispatch(
    records: readonly EventRecord[],
    layers: readonly RouteLayer[]
): { ran: true; effect?: RoutedEffect } | { ran: false; error: DispatchError } | null {
    const events = records
        .map(record => ({
            name: `${record.event.section.toString()}.${record.event.method.toString()}`,
            data: record.event.data as unknown as readonly unknown[],
        }))
        .filter(event => ROUTE_EVENTS.has(event.name));
    let at = events.length - 1;
    const next = () => (at >= 0 ? events[at--] : null);
    for (const layer of layers) {
        const event = next();
        if (!event) return null;
        const result = (index: number) => event.data[index] as DispatchResultField | undefined;
        const failed = (index: number) => {
            const field = result(index);
            return field?.isErr && field.asErr ? { ran: false as const, error: field.asErr } : null;
        };
        switch (layer) {
            case 'envelope':
                if (event.name === 'utility.BatchInterrupted') {
                    return { ran: false, error: event.data[1] as DispatchError };
                }
                if (event.name !== 'utility.BatchCompleted') return null;
                if (next()?.name !== 'utility.ItemCompleted') return null;
                break;
            case 'proxy':
                if (event.name !== 'proxy.ProxyExecuted' || result(0)?.isErr === undefined) {
                    return null;
                }
                if (result(0)?.isErr) return failed(0);
                break;
            case 'multisig-open':
                return event.name === 'multisig.NewMultisig'
                    ? { ran: true, effect: 'opened' }
                    : null;
            case 'multisig-approve':
                return event.name === 'multisig.MultisigApproval'
                    ? { ran: true, effect: 'approved' }
                    : null;
            case 'multisig-cancel':
                return event.name === 'multisig.MultisigCancelled' ? { ran: true } : null;
            case 'multisig':
                if (event.name !== 'multisig.MultisigExecuted' || result(4)?.isErr === undefined) {
                    return null;
                }
                if (result(4)?.isErr) return failed(4);
                break;
            case 'announce':
                return event.name === 'proxy.Announced' ? { ran: true, effect: 'announced' } : null;
        }
    }
    return { ran: true };
}

/** Where an included extrinsic sits: enough to read back what it did (`getExtrinsicEvents`). */
export interface InclusionReceipt {
    readonly blockHash: string;
    readonly extrinsicIndex: number;
    /** Where it landed by height, when the lookup said; a settled record keeps it. */
    readonly blockNumber?: number;
}

/** One event an extrinsic emitted, its fields as the chain's own strings (u64 as decimal). */
export interface ExtrinsicEvent {
    readonly section: string;
    readonly method: string;
    readonly data: readonly string[];
}

export type ExtrinsicOutcome =
    | {
          status: 'included';
          dispatchSuccess: true;
          /** Present on a routed signature that opened or announced rather than ran. */
          routedEffect?: RoutedEffect;
          blockNumber: number;
          blockHash: string;
          extrinsicIndex: number;
      }
    | {
          status: 'included';
          dispatchSuccess: false;
          message: string;
          errorName?: string;
          blockNumber: number;
          blockHash: string;
          extrinsicIndex: number;
      }
    /** Looked through every block it could be in; it is not there. */
    | { status: 'absent' }
    /** Stopped looking before the answer existed. Not the same as absent, and never
     * reported as one: a suspended app and a missing transaction look identical from
     * inside a deadline, and only one of them means nothing was charged. */
    | { status: 'unknown' };

/**
 * Encodes a number or bigint as a SCALE compact integer.
 * Uses variable-length encoding based on value size.
 * Exported for unit testing.
 */
export const encodeCompact = (value: number | bigint): Uint8Array => {
    const n = typeof value === 'bigint' ? value : BigInt(value);

    // Single byte mode (0-63): value << 2 | 0
    if (n <= BigInt(63)) {
        return new Uint8Array([Number(n) << 2]);
    }

    // Two byte mode (64-16383): value << 2 | 1, little endian
    if (n <= BigInt(16383)) {
        const bytes = new Uint8Array(2);
        const encoded = (Number(n) << 2) | 1;
        bytes[0] = encoded & 0xff;
        bytes[1] = (encoded >> 8) & 0xff;
        return bytes;
    }

    // Four byte mode (16384-1073741823): value << 2 | 2, little endian
    if (n <= BigInt(1073741823)) {
        const bytes = new Uint8Array(4);
        const encoded = (Number(n) << 2) | 2;
        bytes[0] = encoded & 0xff;
        bytes[1] = (encoded >> 8) & 0xff;
        bytes[2] = (encoded >> 16) & 0xff;
        bytes[3] = (encoded >> 24) & 0xff;
        return bytes;
    }

    // Big integer mode: header byte = (byteLen - 4) << 2 | 0x03, then LE bytes
    const bytes: number[] = [];
    let remaining = n;
    while (remaining > 0n) {
        bytes.push(Number(remaining & 0xffn));
        remaining >>= 8n;
    }
    const header = ((bytes.length - 4) << 2) | 0x03;
    return new Uint8Array([header, ...bytes]);
};

/**
 * Eras for the two extrinsics of an on-chain MEV Shield submission — the pair every client
 * signs with, the browser extension's `WRAPPER_ERA_PERIOD` and `INNER_ERA_PERIOD` included.
 *
 * The wrapper's 8 is the standard and a hard ceiling: the runtime rejects a
 * `submit_encrypted` signed with an immortal era or a period above `MAX_SHIELD_ERA_PERIOD`
 * at pool submission. It is also what the watch windows are sized to
 * (`SHIELD_WRAPPER_BLOCK_WINDOW`). A wrapper lands a few blocks after it is signed — on
 * Finney two to five — so a shorter era only takes away the blocks it can be opened in.
 *
 * The inner's 16 is deliberately longer so the wrapper dies first — a stale inner that
 * outlived its wrapper could otherwise be replayed by a later author.
 */
/**
 * The mortal era an ordinary signed call lives for, in blocks from the one its payload
 * was built at. Past it the call can no longer be included — so a watcher that has seen
 * the whole window knows the answer, where one that only ran out of time does not.
 */
export const STANDARD_ERA_PERIOD = 64;
const SHIELD_INNER_ERA_PERIOD = 16;
const SHIELD_WRAPPER_ERA_PERIOD = 8;

/**
 * The shield's fixed wire overhead, from the pallet's own benchmark: key hash 16 + KEM
 * ciphertext length 2 + ML-KEM-768 ciphertext 1088 + AEAD nonce 24.
 */
const SHIELD_WIRE_OVERHEAD_BYTES = 1130;
/** Poly1305 authentication tag, appended to every AEAD ciphertext. */
const AEAD_TAG_BYTES = 16;

/** How many recent blocks keep their reads, and how many bytes of values each may hold. */
const BLOCK_READS_KEPT = 4;
/** A finalized head older than this (several blocks missed) is asked of the node again. */
const FINALIZED_FRESH_MS = 30_000;
const EARLY_NOTIFICATIONS_KEPT = 4;
const BLOCK_READ_BYTES = 2 * 1024 * 1024;

/**
 * The node streams this client follows: a closed set. A subscription id the node assigns names
 * one of them, never code to run; a notification counts only under the method of its own stream.
 */
type NodeStream = 'finalized-heads' | 'runtime-version';
const NODE_STREAMS: readonly {
    readonly stream: NodeStream;
    readonly subscribe: string;
    readonly notification: string;
}[] = [
    {
        stream: 'finalized-heads',
        subscribe: 'chain_subscribeFinalizedHeads',
        notification: 'chain_finalizedHead',
    },
    {
        stream: 'runtime-version',
        subscribe: 'state_subscribeRuntimeVersion',
        notification: 'state_runtimeVersion',
    },
];

/**
 * The reads made at one block: each asked once, its answer shared by every reader there and
 * by any reader still waiting for it. A read that fails keeps nothing, so the next one asks
 * again. Values past the byte budget are read but not kept.
 */
class BlockReads {
    private readonly once = new Map<string, Promise<unknown>>();
    private readonly values = new Map<string, string | null>();
    private readonly reading = new Map<string, Promise<string | null>>();
    private bytes = 0;

    /** `read` once at this block; an answer `keep` turns down (not found) is not kept. */
    remember<T>(key: string, read: () => Promise<T>, keep: (value: T) => boolean = () => true) {
        const found = this.once.get(key) as Promise<T> | undefined;
        if (found) return found;
        const made = read().then(
            value => {
                if (!keep(value)) this.once.delete(key);
                return value;
            },
            error => {
                this.once.delete(key);
                throw error;
            }
        );
        this.once.set(key, made);
        return made;
    }

    async storage(
        keys: readonly string[],
        read: (keys: readonly string[]) => Promise<Map<string, string | null>>
    ): Promise<Map<string, string | null>> {
        // Each key's answer is taken now — kept, being read, or read in this one batch — so a
        // read that ends while this one waits can never leave a key without its value.
        const answers = new Map<string, Promise<string | null>>();
        const missing: string[] = [];
        for (const key of new Set(keys)) {
            if (this.values.has(key))
                answers.set(key, Promise.resolve(this.values.get(key) ?? null));
            else if (this.reading.has(key)) answers.set(key, this.reading.get(key)!);
            else missing.push(key);
        }
        if (missing.length > 0) {
            const batch = read(missing);
            for (const key of missing) {
                const one = batch.then(found => found.get(key) ?? null);
                answers.set(key, one);
                this.reading.set(key, one);
                one.then(
                    value => {
                        this.reading.delete(key);
                        const size = key.length + (value?.length ?? 0);
                        if (this.bytes + size <= BLOCK_READ_BYTES) {
                            this.values.set(key, value);
                            this.bytes += size;
                        }
                    },
                    () => this.reading.delete(key)
                );
            }
        }
        const out = new Map<string, string | null>();
        for (const key of keys) out.set(key, await answers.get(key)!);
        return out;
    }
}

/**
 * Keeps `value` under `key`, dropping the oldest past four: what a past runtime builds is read
 * for a block or two, rarely across many upgrades.
 */
function keepFew<T>(cache: Map<string, T>, key: string, value: T): void {
    if (cache.size >= 4) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, value);
}

export class SubtensorWSClient {
    private ws: WebSocket | null = null;
    private messageId = 0;
    private pendingRequests = new Map<number, PendingRequest>();
    private connectionPromise: Promise<void> | null = null;
    private connectingSocket: WebSocket | null = null;
    private connectionAttempt = 0;
    /** Cancels the complete endpoint-fallback run, not only its current socket. */
    private lifecycleEpoch = 0;
    private retired = false;
    private connectionGeneration = 0;
    private verifiedGenesisHash: string | null = null;
    private registry: TypeRegistry;

    // Connection status callback for context updates
    private onConnectionChange: ((connected: boolean) => void) | null = null;

    /** The context's view of `chainSetupPhase`, told only when the answer changes. */
    private onSetupPhaseChange: ((phase: ChainSetupPhase | null) => void) | null = null;
    private lastSetupPhase: ChainSetupPhase | null = null;
    /** Metadata downloads on the wire right now (disk reads and past runtimes excluded). */
    private metadataDownloadsInFlight = 0;

    // The selected-network owner supplies endpoints after local network hydration.
    private endpoints: readonly string[];

    // Cache for call indices fetched from runtime metadata
    private callIndicesCache: CallIndicesSnapshot | null = null;

    /** Validated runtime metadata for SCALE decoding, keyed by runtime specVersion. */
    private cachedMetadata: RuntimeMetadataSnapshot | null = null;
    /** The verified genesis `cachedMetadata` was loaded under. */
    private cachedMetadataGenesisHash: string | null = null;
    /**
     * Decoded metadata waiting for the node to confirm it: prepared from disk at app open,
     * or kept from a connection that closed. Never used — for decoding or signing — until
     * `ensureMetadataLoaded` sees the same verified genesis and live specVersion.
     */
    private stagedMetadata: { genesisHash: string; snapshot: RuntimeMetadataSnapshot } | null =
        null;
    private prewarmStarted = false;
    /** One metadata load at a time: concurrent callers share the one that ran first. */
    private metadataLoadQueue: Promise<unknown> = Promise.resolve();
    /** Metadata-driven call encoder, keyed by runtime specVersion. */
    private callEncoderCache: CallEncoderSnapshot | null = null;
    /** Metadata-driven call decoder, for calls a site asks to sign; keyed like the encoder. */
    private callDecoderCache: CallDecoderSnapshot | null = null;
    /** Metadata-driven storage keys and values; keyed by verified genesis and runtime. */
    private storageCodecCache: StorageCodecSnapshot | null = null;
    /**
     * What was read at a block, kept while the block is recent: state at a block never
     * changes, so a read there answers every later read there exactly. Per client — one per
     * network or custom session, retired with it — and keyed by the verified genesis and the
     * block. Only answers that passed their checks are kept; a failed read keeps nothing.
     */
    private readonly blockReads = new Map<string, BlockReads>();
    /**
     * The finalized head and the runtime as the node pushes them, for reads only —
     * never for a signature: the signing path keeps its own reads from the node. Per
     * connection; a head silent for longer than `FINALIZED_FRESH_MS` is asked again.
     */
    private finalizedHead: {
        readonly hash: string;
        readonly number: number;
        readonly at: number;
        readonly generation: number;
    } | null = null;
    private runtimePushed: {
        readonly specVersion: number;
        readonly transactionVersion: number;
        readonly generation: number;
    } | null = null;
    /** Which stream each subscription id the node gave is, and on which connection. */
    private readonly subscriptions = new Map<
        string,
        { readonly stream: NodeStream; readonly generation: number }
    >();
    /**
     * A notification that came before its subscription's id was known: a node may send the first
     * one in the same frame as the answer (the runtime stream sends nothing more until an upgrade).
     */
    private readonly earlyNotifications = new Map<
        string,
        { readonly method: string; readonly result: unknown }
    >();
    private subscribedGeneration: number | null = null;
    /**
     * The proxy filter tables of one runtime (its genesis and spec are inside). Not dropped on
     * a reconnect: a table belongs to a runtime, not to a socket, and is only ever served for
     * the runtime it names.
     */
    private proxyFilterTable: ProxyFilterTable | null = null;
    /** The one load in flight, shared by everyone asking for the same runtime meanwhile. */
    private proxyFilterLoad: { key: string; promise: Promise<ProxyFilterTable> } | null = null;
    /** Whether anything asked for proxy filters this session: only then is an upgrade refetched. */
    private proxyFiltersInUse = false;
    /** The socket a liveness probe is in flight on; one probe per socket at a time. */
    private probingSocket: WebSocket | null = null;
    /** Chain dust threshold (SubtensorModule.InitialMinStake), in TAO; null until read. */
    private cachedMinStakeTao: number | null = null;
    /** The same threshold in exact rao, for comparisons a float cannot make safely. */
    private cachedMinStakeRao: bigint | null = null;
    /** `Balances.ExistentialDeposit`, cached with the metadata it was read from. */
    private cachedExistentialDepositRao: bigint | null = null;

    /** Invalidates async metadata loads that span a disconnect or runtime cache reset. */
    private runtimeCacheGeneration = 0;
    /** One compiled V15 context per client; request ownership is never cached. */
    private ledgerMetadata: {
        key: string;
        envelope: string;
        compiled: ReturnType<typeof createLedgerMetadata>;
    } | null = null;

    private readonly expectedGenesisHash: string | null;
    /** A discovered custom genesis is immutable for this client's lifetime. */
    private sessionGenesisHash: string | null;
    private readonly metadataPersistence: 'persistent' | 'memory-only';
    private readonly redactEndpointLogs: boolean;

    constructor(
        config: SubtensorWSClientConfig = {
            endpoints: TAO_NETWORK_PROFILES.finney.rpcEndpoints
                .filter(endpoint => endpoint.roles.includes('live'))
                .map(endpoint => endpoint.url),
            expectedGenesisHash: TAO_NETWORK_PROFILES.finney.expectedGenesisHash,
        }
    ) {
        this.registry = new TypeRegistry();
        this.endpoints = config.endpoints;
        this.expectedGenesisHash = config.expectedGenesisHash?.toLowerCase() ?? null;
        this.sessionGenesisHash = this.expectedGenesisHash;
        this.metadataPersistence = config.metadataPersistence ?? 'persistent';
        this.redactEndpointLogs = config.redactEndpointLogs ?? false;
    }

    /**
     * Set callback for connection status changes
     */
    setConnectionChangeCallback(callback: ((connected: boolean) => void) | null) {
        this.onConnectionChange = callback;
        callback?.(this.isConnected());
    }

    /**
     * Notify connection status change
     */
    private notifyConnectionChange(connected: boolean) {
        if (this.onConnectionChange) {
            this.onConnectionChange(connected);
        }
        this.notifySetupPhase();
    }

    /**
     * What the chain is busy with before pages can be live: connecting and verifying, or
     * downloading the runtime's metadata. Derived — the socket and the loader already
     * know — never stored a second time.
     */
    chainSetupPhase(): ChainSetupPhase | null {
        if (this.retired) return null;
        if (!this.verifiedGenesisHash) return 'connecting';
        if (this.metadataDownloadsInFlight > 0) return 'loading';
        return null;
    }

    setSetupPhaseCallback(callback: ((phase: ChainSetupPhase | null) => void) | null) {
        this.onSetupPhaseChange = callback;
        this.lastSetupPhase = this.chainSetupPhase();
        callback?.(this.lastSetupPhase);
    }

    private notifySetupPhase() {
        const phase = this.chainSetupPhase();
        if (phase === this.lastSetupPhase) return;
        this.lastSetupPhase = phase;
        this.onSetupPhaseChange?.(phase);
    }

    private invalidateRuntimeCaches(): void {
        this.ledgerMetadata = null;
        this.runtimeCacheGeneration += 1;
        // Decoded metadata outlives the connection it was verified on: a reconnect (the app
        // back from the background) re-promotes it under the same guard instead of decoding
        // it again. A different genesis or runtime simply fails that guard.
        if (this.cachedMetadata && this.cachedMetadataGenesisHash) {
            this.stagedMetadata = {
                genesisHash: this.cachedMetadataGenesisHash,
                snapshot: this.cachedMetadata,
            };
        }
        this.cachedMetadata = null;
        this.cachedMetadataGenesisHash = null;
        this.callIndicesCache = null;
        this.callEncoderCache = null;
        this.callDecoderCache = null;
        this.storageCodecCache = null;
        this.cachedMinStakeTao = null;
        this.cachedMinStakeRao = null;
        this.cachedExistentialDepositRao = null;
    }

    private metadataMemoryKey(identity: MetadataCacheIdentity): string {
        return [
            identity.genesisHash.toLowerCase(),
            identity.specVersion,
            identity.metadataVersion,
            identity.artifact,
        ].join(':');
    }

    /**
     * One memory for runtime metadata: resolved entries and loads in flight share the
     * same map, so a second consumer joins the first instead of fetching its own copy.
     * An entry lives for this client's lifetime (one per network); only a failed load or
     * a digest conflict leaves the map, so the next caller asks again.
     */
    private readonly runtimeMetadataLoads = new Map<string, Promise<string>>();

    /**
     * This runtime's metadata artifact, for everyone: memory, then disk, then one shared
     * download at `blockHash` — a block the caller verified to run `identity.specVersion`.
     * The bytes are checked as the artifact they claim to be before anyone decodes with
     * them or they reach disk, and saved once, here. A save failure other than a digest
     * conflict keeps the bytes in memory: every consumer this launch reads this entry,
     * and the next launch reads disk again.
     */
    private runtimeMetadata(
        identity: MetadataCacheIdentity,
        blockHash: string,
        options?: {
            /**
             * A past runtime's artifact: read for a block or two, rarely across many
             * upgrades — kept in its own small memory, never on disk, so old runtimes
             * neither grow the cache nor evict the live entries.
             */
            readonly transient?: boolean;
        }
    ): Promise<string> {
        const transient = options?.transient === true;
        const store = transient ? this.pastRuntimeMetadataLoads : this.runtimeMetadataLoads;
        const key = this.metadataMemoryKey(identity);
        const known = this.runtimeMetadataLoads.get(key) ?? store.get(key);
        if (known) return known;
        const load = (async () => {
            if (!transient && this.metadataPersistence !== 'memory-only') {
                let stored: string | null = null;
                try {
                    stored = await subtensorMetadataCache.load(identity);
                } catch {
                    // An unreadable cache is an absent one: the network still answers.
                    stored = null;
                }
                if (stored !== null) return stored;
            }
            if (!transient) {
                this.metadataDownloadsInFlight += 1;
                this.notifySetupPhase();
            }
            let fetched: unknown;
            try {
                fetched =
                    identity.artifact === 'runtime-api-v15'
                        ? await this.call(
                              'state_call',
                              [METADATA_V15_RUNTIME_METHOD, METADATA_V15_INPUT, blockHash],
                              METADATA_RPC_TIMEOUT_MS
                          )
                        : await this.call(
                              'state_getMetadata',
                              [blockHash],
                              METADATA_RPC_TIMEOUT_MS
                          );
            } finally {
                if (!transient) {
                    this.metadataDownloadsInFlight -= 1;
                    this.notifySetupPhase();
                }
            }
            if (typeof fetched !== 'string' || !fetched.startsWith('0x')) {
                throw new Error('Subtensor runtime metadata returned no data');
            }
            assertRuntimeMetadataArtifact(identity.artifact, fetched);
            if (!transient && this.metadataPersistence !== 'memory-only') {
                try {
                    await subtensorMetadataCache.save(identity, fetched);
                } catch (error) {
                    if (error instanceof MetadataCacheConflictError) throw error;
                    // Not saved, still held: the bytes passed their shape check, and
                    // whoever asks this launch reads this entry instead of the network.
                }
            }
            return fetched;
        })();
        load.catch(() => {
            if (store.get(key) === load) store.delete(key);
        });
        if (transient) keepFew(store, key, load);
        else store.set(key, load);
        return load;
    }

    private rejectPendingRequests(
        message: string,
        ErrorType: new (message: string) => Error = Error
    ): void {
        this.pendingRequests.forEach(request => {
            clearTimeout(request.timeout);
            request.reject(new ErrorType(message));
        });
        this.pendingRequests.clear();
    }

    /**
     * A socket died (or must be treated as dead) with requests still in flight. Reads are
     * rejected as `SocketClosedError`: asking again on a new connection is safe. A submitted
     * extrinsic is not a read — the node may have accepted it before the link was lost — so
     * it gets the submit-timeout message instead, which the retry loop in
     * `submitSignedExtrinsic` deliberately does not match: the same signed bytes must never
     * be sent again after an unknown outcome.
     */
    private rejectPendingsForLostSocket(message: string): void {
        this.rejectPendingsWithSubmitCarveOut(() => new SocketClosedError(message));
    }

    /**
     * The one carve-out, whatever closed the pipe: a submitted extrinsic's outcome is
     * unknown — the node may hold it — so it must never look like something safe to ask
     * again. Reads get `readError`, whose class says whether re-asking is safe.
     */
    private rejectPendingsWithSubmitCarveOut(readError: () => Error): void {
        this.pendingRequests.forEach(request => {
            clearTimeout(request.timeout);
            if (request.method === 'author_submitExtrinsic') {
                request.reject(new RpcTimeoutError('author_submitExtrinsic'));
            } else {
                request.reject(readError());
            }
        });
        this.pendingRequests.clear();
    }

    /** Treats `ws` as dead: the same transition `onclose` makes, forced from our side. */
    private teardownDeadSocket(ws: WebSocket): void {
        if (this.ws !== ws) return;
        this.ws = null;
        this.verifiedGenesisHash = null;
        this.connectionGeneration += 1;
        this.invalidateRuntimeCaches();
        this.forgetSubscriptions();
        this.notifyConnectionChange(false);
        this.rejectPendingsForLostSocket('WebSocket connection closed');
        try {
            ws.close();
        } catch {
            // Already closing; the late onclose sees it is no longer `this.ws` and stays quiet.
        }
    }

    /**
     * One request timing out does not prove the socket is dead — the call may just be heavy.
     * A probe settles it: `state_getRuntimeVersion` answers in one round trip, so when even
     * that cannot return within its short window, every later call would hang the same 30 s
     * and the socket is torn down. One verdict rule: any answer at all — an RPC error
     * included — means the link lives; anything else (silence, a pipe no longer open, a
     * failed send) means it does not. A socket already let go tears down as a no-op.
     */
    private probeSocket(ws: WebSocket): void {
        if (this.ws !== ws || !this.verifiedGenesisHash) return;
        // A metadata download owns the pipe (measured: on a slow link the probe queued
        // behind its frame and deposed a living socket). Its own timer is the verdict;
        // a request that timed out has already left the queue, so a dead socket under a
        // download is still found the moment the download's window closes.
        for (const pending of this.pendingRequests.values()) {
            if (pending.heavy) return;
        }
        if (this.probingSocket === ws) return;
        this.probingSocket = ws;
        this.sendRpc(ws, 'state_getRuntimeVersion', [], PROBE_TIMEOUT_MS)
            .catch((error: unknown) => {
                if (!(error instanceof RpcResponseError)) this.teardownDeadSocket(ws);
            })
            .finally(() => {
                if (this.probingSocket === ws) this.probingSocket = null;
            });
    }

    /**
     * One cheap liveness check for the moment nothing fresh proves the link — the return
     * to the foreground. A fresh finalized-head stream already proves the socket, so
     * nothing is sent; a stale one gets the same single probe a timed-out request would
     * start, and a dead socket is found within the probe window instead of a first
     * read's full one. A retired or unconnected client does nothing.
     */
    checkLiveness(): void {
        if (this.retired) return;
        const ws = this.ws;
        if (!ws || ws.readyState !== WebSocket.OPEN || !this.verifiedGenesisHash) return;
        if (this.latestFinalized() !== null) return;
        this.probeSocket(ws);
    }

    getVerifiedGenesisHash(): string | null {
        return this.verifiedGenesisHash;
    }

    getSessionGenesisHash(): string | null {
        return this.sessionGenesisHash;
    }

    getConnectionGeneration(): number {
        return this.connectionGeneration;
    }

    /**
     * Connect to Subtensor WebSocket endpoint.
     * Uses a connection promise as mutex to prevent parallel connection attempts.
     *
     * @param options.reportConnectAllFailed When false, exhaustion of all endpoints does not
     *   emit Sentry `connect_all_failed` (use during `submitSignedExtrinsic` retries so the caller
     *   reports a single transaction-level error instead of N duplicate connect events).
     */
    async connect(options?: { reportConnectAllFailed?: boolean }): Promise<void> {
        this.assertNotRetired();
        if (this.ws?.readyState === WebSocket.OPEN && this.verifiedGenesisHash) {
            return;
        }

        if (this.connectionPromise) {
            return this.connectionPromise;
        }

        if (this.verifiedGenesisHash || this.ws) {
            this.ws = null;
            this.verifiedGenesisHash = null;
            this.connectionGeneration += 1;
            this.invalidateRuntimeCaches();
            this.forgetSubscriptions();
            // Only a socket that died without saying so reaches here (see `SocketClosedError`).
            // An in-flight submit is carved out: its outcome is unknown, it must not retry.
            this.rejectPendingsForLostSocket('WebSocket connection is being reverified');
            this.notifyConnectionChange(false);
        }

        const reportConnectAllFailed = options?.reportConnectAllFailed !== false;

        const lifecycleEpoch = this.lifecycleEpoch;
        this.connectionPromise = this.doConnect(reportConnectAllFailed, lifecycleEpoch);

        try {
            await this.connectionPromise;
        } finally {
            this.connectionPromise = null;
        }
    }

    /**
     * Internal connection logic with endpoint fallback
     */
    private async doConnect(
        reportConnectAllFailed: boolean,
        lifecycleEpoch: number
    ): Promise<void> {
        let lastError: Error | null = null;

        for (let i = 0; i < this.endpoints.length; i++) {
            this.assertConnectRunActive(lifecycleEpoch);
            const endpointIndex = i;
            const endpoint = this.endpoints[endpointIndex];

            try {
                await this.connectToEndpoint(endpoint);
                this.assertConnectRunActive(lifecycleEpoch);
                if (
                    !this.ws ||
                    this.ws.readyState !== WebSocket.OPEN ||
                    !this.verifiedGenesisHash
                ) {
                    throw new ChainConnectionError(
                        'Subtensor verified connection closed before publication'
                    );
                }
                this.notifyConnectionChange(true);
                return;
            } catch (error) {
                const failure =
                    error instanceof Error
                        ? error
                        : new ChainConnectionError('Subtensor connection failed');
                if (this.redactEndpointLogs) {
                    const message = failure.message.split(endpoint).join('[custom endpoint]');
                    // The class carries meaning now, so redaction rewraps into the same kind.
                    lastError =
                        message === failure.message
                            ? failure
                            : failure instanceof SubtensorGenesisMismatchError
                              ? new SubtensorGenesisMismatchError(message)
                              : failure instanceof ChainConnectionError
                                ? new ChainConnectionError(message)
                                : new Error(message);
                } else {
                    lastError = failure;
                }
                this.assertConnectRunActive(lifecycleEpoch);
                // Continue to next endpoint
            }
        }

        const err = lastError || new ChainConnectionError('Failed to connect to any endpoint');
        if (reportConnectAllFailed) {
            captureError(err, 'subtensor', 'connect_all_failed', {
                ...(this.redactEndpointLogs
                    ? { endpointCount: this.endpoints.length }
                    : { endpoints: this.endpoints }),
            });
        }
        throw err;
    }

    private assertConnectRunActive(lifecycleEpoch: number): void {
        this.assertNotRetired();
        if (lifecycleEpoch !== this.lifecycleEpoch) {
            throw new ChainConnectionError('Subtensor connection run was cancelled');
        }
    }

    private assertNotRetired(): void {
        if (this.retired) {
            throw new Error('Subtensor client has been retired');
        }
    }

    /**
     * Connect to a specific endpoint
     */
    private connectToEndpoint(endpoint: string): Promise<void> {
        const attempt = ++this.connectionAttempt;
        return new Promise((resolve, reject) => {
            console.log(
                this.redactEndpointLogs
                    ? '[SubtensorWS] Connecting to custom endpoint…'
                    : `[SubtensorWS] Connecting to ${endpoint}...`
            );

            const ws = new WebSocket(endpoint);
            this.connectingSocket = ws;
            let resolved = false;
            // For the close log: how long the socket lived, and how long it had been quiet.
            let verifiedAt: number | null = null;
            let lastMessageAt: number | null = null;

            const cleanup = () => {
                clearTimeout(timeout);
            };

            ws.onopen = async () => {
                if (resolved) return;
                try {
                    if (attempt !== this.connectionAttempt || this.connectingSocket !== ws) {
                        throw new Error('Subtensor connection attempt was cancelled');
                    }
                    this.ws = ws;
                    const genesisHash = await this.sendRpc(ws, 'chain_getBlockHash', [0]);
                    const normalizedGenesisHash =
                        typeof genesisHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(genesisHash)
                            ? genesisHash.toLowerCase()
                            : null;
                    if (
                        !normalizedGenesisHash ||
                        (this.sessionGenesisHash !== null &&
                            normalizedGenesisHash !== this.sessionGenesisHash)
                    ) {
                        throw new SubtensorGenesisMismatchError(
                            this.redactEndpointLogs
                                ? 'Custom RPC genesis changed or was invalid; the session was closed.'
                                : `Subtensor genesis mismatch: expected ${this.sessionGenesisHash}, received ${String(genesisHash)}`
                        );
                    }
                    const header = await this.sendRpc(ws, 'chain_getHeader', []);
                    const headHash = await this.sendRpc(ws, 'chain_getBlockHash', [header?.number]);
                    const runtime = await this.sendRpc(ws, 'state_getRuntimeVersion', [headHash]);
                    if (
                        typeof headHash !== 'string' ||
                        !runtime ||
                        typeof runtime.specVersion !== 'number' ||
                        typeof runtime.transactionVersion !== 'number'
                    ) {
                        throw new Error('Subtensor endpoint did not return a usable head/runtime');
                    }
                    if (attempt !== this.connectionAttempt || this.connectingSocket !== ws) {
                        throw new Error('Subtensor connection attempt was cancelled');
                    }
                    resolved = true;
                    cleanup();
                    this.connectingSocket = null;
                    this.sessionGenesisHash ??= normalizedGenesisHash;
                    this.verifiedGenesisHash = normalizedGenesisHash;
                    this.connectionGeneration += 1;
                    verifiedAt = Date.now();
                    console.log(
                        this.redactEndpointLogs
                            ? '[SubtensorWS] ✅ Verified custom endpoint'
                            : `[SubtensorWS] ✅ Verified ${endpoint}`
                    );
                    resolve();
                } catch (error) {
                    if (this.ws === ws) this.ws = null;
                    this.verifiedGenesisHash = null;
                    this.connectingSocket = null;
                    resolved = true;
                    cleanup();
                    ws.close();
                    // One rule: a handshake that did not complete is a connection failure,
                    // whatever tripped it — except the genesis verdict, which is an answer.
                    const failure = error instanceof Error ? error : new Error(String(error));
                    reject(
                        failure instanceof SubtensorGenesisMismatchError ||
                            failure instanceof ChainConnectionError
                            ? failure
                            : new ChainConnectionError(failure.message)
                    );
                }
            };

            ws.onmessage = event => {
                lastMessageAt = Date.now();
                try {
                    const response: RPCResponse = JSON.parse(event.data);
                    this.handleResponse(response);
                } catch (error) {
                    console.error('[SubtensorWS] Failed to parse message:', error);
                }
            };

            ws.onerror = () => {
                // Error will be followed by close, handle there
            };

            ws.onclose = (event: any) => {
                if (!resolved) {
                    resolved = true;
                    cleanup();
                    if (this.connectingSocket === ws) this.connectingSocket = null;
                    if (this.ws === ws) this.ws = null;
                    this.verifiedGenesisHash = null;
                    this.rejectPendingRequests(
                        'WebSocket closed during identity verification',
                        ChainConnectionError
                    );
                    reject(
                        new ChainConnectionError(
                            this.redactEndpointLogs
                                ? `Custom RPC connection failed: ${event.reason || 'closed'}`
                                : `Connection to ${endpoint} failed: ${event.reason || 'closed'}`
                        )
                    );
                    return;
                }

                // Clear the websocket reference and all runtime-derived state for this connection.
                const wasCurrentSocket = this.ws === ws;

                // Connection was established but then closed. Said with what tells the causes
                // apart: the close code and reason, whether we closed it ourselves (a socket
                // we let go is no longer `this.ws`), how long it lived and had been quiet,
                // whether the app was on screen, and what was asked of it at the time.
                const now = Date.now();
                const inFlight = Array.from(this.pendingRequests.values(), r => r.method);
                console.log(
                    `${
                        this.redactEndpointLogs
                            ? '[SubtensorWS] Custom endpoint connection closed'
                            : `[SubtensorWS] Connection closed: ${endpoint}`
                    } code=${event?.code ?? '?'} reason=${event?.reason || '-'} ` +
                        `ours=${!wasCurrentSocket} ` +
                        `alive=${verifiedAt === null ? '?' : now - verifiedAt}ms ` +
                        `quiet=${lastMessageAt === null ? '?' : now - lastMessageAt}ms ` +
                        `app=${AppState.currentState} inFlight=[${inFlight.join(',')}]`
                );
                if (wasCurrentSocket) {
                    this.ws = null;
                    this.verifiedGenesisHash = null;
                    this.connectionGeneration += 1;
                    this.invalidateRuntimeCaches();
                    this.forgetSubscriptions();
                    this.notifyConnectionChange(false);
                }

                // Reject pending requests; whoever asked may ask again (`SocketClosedError`) —
                // except a submitted extrinsic, whose outcome is now unknown and must not retry.
                if (wasCurrentSocket) {
                    this.rejectPendingsForLostSocket('WebSocket connection closed');
                }
            };

            // Connection timeout
            const timeout = setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    if (this.connectingSocket === ws) this.connectingSocket = null;
                    if (this.ws === ws) this.ws = null;
                    this.verifiedGenesisHash = null;
                    this.rejectPendingRequests(
                        'WebSocket identity verification timed out',
                        ChainConnectionError
                    );
                    ws.close();
                    reject(
                        new ChainConnectionError(
                            this.redactEndpointLogs
                                ? 'Custom RPC connection timeout'
                                : `Connection timeout: ${endpoint}`
                        )
                    );
                }
            }, CONNECT_TIMEOUT_MS);
        });
    }

    /**
     * Ensure connected before making a request (lazy connection)
     */
    async ensureConnected(): Promise<void> {
        this.assertNotRetired();
        if (this.ws?.readyState === WebSocket.OPEN && this.verifiedGenesisHash) {
            return;
        }
        await this.connect();
    }

    /**
     * Handle RPC response
     */
    private handleResponse(response: RPCResponse) {
        // A subscription's notification carries no id: it goes to its subscription.
        const notification = response as unknown as {
            method?: string;
            params?: { subscription?: string | number; result?: unknown };
        };
        if (notification.method !== undefined && notification.params?.subscription !== undefined) {
            const id = String(notification.params.subscription);
            const { method } = notification;
            const { result } = notification.params;
            const subscription = this.subscriptions.get(id);
            if (subscription) this.noteStream(subscription, method, result);
            else if (this.subscribedGeneration === this.connectionGeneration) {
                // Kept for the subscription about to be known; only the latest, and only a few.
                this.earlyNotifications.delete(id);
                this.earlyNotifications.set(id, { method, result });
                if (this.earlyNotifications.size > EARLY_NOTIFICATIONS_KEPT) {
                    this.earlyNotifications.delete(this.earlyNotifications.keys().next().value!);
                }
            }
            return;
        }
        const request = this.pendingRequests.get(response.id);
        if (!request) return;

        clearTimeout(request.timeout);
        this.pendingRequests.delete(response.id);

        if (response.error) {
            request.reject(
                new RpcResponseError(
                    response.error.code,
                    response.error.message,
                    response.error.data
                )
            );
        } else {
            request.resolve(response.result);
        }
    }

    /**
     * Make an RPC call
     */
    private async call(
        method: string,
        params: any[] = [],
        timeoutMs: number = RPC_TIMEOUT_MS
    ): Promise<any> {
        this.assertNotRetired();
        if (!this.verifiedGenesisHash) {
            if (this.connectionPromise) await this.connectionPromise;
            else await this.connect();
        }
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.verifiedGenesisHash) {
            await this.connect();
        }

        return this.sendRpc(this.ws!, method, params, timeoutMs);
    }

    private sendRpc(
        ws: WebSocket,
        method: string,
        params: any[] = [],
        timeoutMs: number = RPC_TIMEOUT_MS,
        guard?: TransactionPublicationGuard
    ): Promise<any> {
        const generation = this.connectionGeneration;
        const id = ++this.messageId;
        const message: RPCRequest = {
            id,
            jsonrpc: '2.0',
            method,
            params,
        };

        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.pendingRequests.delete(id);
                captureWarning(`RPC timeout: ${method}`, 'subtensor', {
                    method,
                    timeout_ms: timeoutMs,
                });
                // The timeout alone does not kill the socket: a probe decides whether this
                // was one heavy call or a connection that died while the app slept.
                this.probeSocket(ws);
                reject(new RpcTimeoutError(method));
            }, timeoutMs);

            const heavy =
                method === 'state_getMetadata' ||
                (method === 'state_call' && params[0] === METADATA_V15_RUNTIME_METHOD);
            this.pendingRequests.set(id, { resolve, reject, timeout, method, heavy });

            // Use setImmediate to ensure send happens after any pending state updates
            setImmediate(async () => {
                try {
                    if (guard) {
                        if (!this.pendingRequests.has(id)) return;
                        await guard.check();
                        // Timeout/disconnect may have retired the pending request while
                        // freshness was read. Such a request must never reach the socket.
                        if (!this.pendingRequests.has(id)) return;
                        this.assertNotRetired();
                        if (
                            this.ws !== ws ||
                            this.connectionGeneration !== generation ||
                            !this.verifiedGenesisHash
                        )
                            throw new ChainConnectionError('Ledger publication connection changed');
                    }
                    if (ws.readyState !== WebSocket.OPEN) {
                        clearTimeout(timeout);
                        this.pendingRequests.delete(id);
                        reject(new ChainConnectionError('WebSocket connection lost'));
                        return;
                    }
                    const encoded = JSON.stringify(message);
                    // No await or deferred dispatch after the final owner check. Only
                    // here can publication hand the verified session back to its provider.
                    guard?.assertCurrent();
                    guard?.onHandedOff?.();
                    ws.send(encoded);
                } catch (error) {
                    clearTimeout(timeout);
                    this.pendingRequests.delete(id);
                    reject(error);
                }
            });
        });
    }

    /**
     * Encode SS58 address to AccountId32 (32-byte public key)
     * Returns null if address has invalid checksum
     */
    private encodeAddress(address: string): string | null {
        try {
            const publicKey = decodeAddress(address);

            // SCALE encode as AccountId32: just the 32 bytes
            return u8aToHex(publicKey);
        } catch (error) {
            // Silently handle invalid checksums - treat as empty address
            return null;
        }
    }

    /**
     * Encode u16 as SCALE-encoded hex string (little-endian)
     */
    private encodeU16(value: number): string {
        const buffer = new ArrayBuffer(2);
        const view = new DataView(buffer);
        view.setUint16(0, value, true); // true = little-endian
        return u8aToHex(new Uint8Array(buffer));
    }

    /**
     * Encode netuid (u16) and amount (u64) together for swap runtime calls
     */
    /** netuid (u16) and an amount in rao (u64), as the swap runtime API reads them. */
    private encodeSwapParams(netuid: number, amountRao: bigint): string {
        const buffer = new ArrayBuffer(10);
        const view = new DataView(buffer);
        view.setUint16(0, netuid, true);
        view.setBigUint64(2, amountRao, true);
        return u8aToHex(new Uint8Array(buffer));
    }

    /**
     * Get stake info for a coldkey using the runtime API
     * Matches the approach in etl/node/stakeUtils.ts
     */
    async getStakeInfoForColdkey(coldkey: string): Promise<StakeInfo[]> {
        try {
            return await this.getStakeInfoForColdkeyStrict(coldkey);
        } catch (error) {
            logChainFailure('[SubtensorWS] Error in getStakeInfoForColdkey:', error);
            return [];
        }
    }

    /**
     * The chain's own dust line: `SubtensorModule.InitialMinStake`, read from runtime
     * metadata and cached until the runtime changes. Falls back to MIN_VISIBLE_STAKE_TAO
     * when the constant cannot be read, the display dust rule carries its own floor for that case.
     */
    async getMinStakeTao(): Promise<number> {
        if (this.cachedMinStakeTao !== null) return this.cachedMinStakeTao;
        try {
            const rao = await this.readAmountConstantRao('SubtensorModule', 'InitialMinStake');
            if (rao !== null) {
                this.cachedMinStakeRao = rao;
                const minStakeTao = Number(rao) / RAO_PER_TAO;
                if (Number.isFinite(minStakeTao) && minStakeTao > 0) {
                    this.cachedMinStakeTao = minStakeTao;
                    return minStakeTao;
                }
            }
        } catch {
            // The stake list must not fail because a constant read did.
        }
        return MIN_VISIBLE_STAKE_TAO;
    }

    /**
     * An amount the runtime declares as a pallet constant, in rao, from the loaded metadata;
     * null when the pallet or the constant is not there. The chain's balances are u64; a
     * u128 encoding is read as such rather than cut to its low half.
     */
    private async readAmountConstantRao(
        palletName: string,
        constantName: string
    ): Promise<bigint | null> {
        const { metadata } = await this.ensureMetadataLoaded();
        for (const pallet of metadata.asV14.pallets) {
            if (pallet.name.toString() !== palletName) continue;
            for (const constant of pallet.constants) {
                if (constant.name.toString() !== constantName) continue;
                const bytes = constant.value.toU8a(true);
                const type = bytes.byteLength === 16 ? 'u128' : 'u64';
                return this.registry.createType(type, bytes).toBigInt();
            }
        }
        return null;
    }

    /**
     * The least an account may hold and still exist (`Balances.ExistentialDeposit`), in rao;
     * null when it could not be read — callers treat that as unknown, never as zero.
     */
    async getExistentialDepositRao(): Promise<bigint | null> {
        if (this.cachedExistentialDepositRao !== null) return this.cachedExistentialDepositRao;
        try {
            const generation = this.runtimeCacheGeneration;
            const rao = await this.readAmountConstantRao('Balances', 'ExistentialDeposit');
            // A runtime that changed during the read owns the cache now: the answer is
            // returned, but kept only when it is still the current runtime's.
            if (rao !== null && generation === this.runtimeCacheGeneration) {
                this.cachedExistentialDepositRao = rao;
            }
            return rao;
        } catch {
            return null;
        }
    }

    /** One current-runtime storage read; absent SubtokenEnabled defaults to false. */
    async getSubtokenEnabled(netuid: number): Promise<boolean> {
        if (!Number.isInteger(netuid) || netuid < 0 || netuid > 0xffff) {
            throw new Error('Invalid subnet ID');
        }
        // SubtokenEnabled: StorageMap<Identity, NetUid (u16), bool, ValueQuery>.
        const key = u8aToHex(
            u8aConcat(
                xxhashAsU8a('SubtensorModule', 128),
                xxhashAsU8a('SubtokenEnabled', 128),
                new Uint8Array([netuid & 0xff, netuid >> 8])
            )
        );
        const raw: unknown = await this.call('state_getStorage', [key]);
        if (raw === null || raw === '0x00') return false;
        if (raw === '0x01') return true;
        throw new Error('Invalid SubtokenEnabled response');
    }

    /**
     * The same dust line in exact rao. The swap batch planner compares position sizes
     * against it, and a float threshold cannot decide a full exit without leaving dust.
     * Returns null when the constant could not be read — callers must treat that as
     * "unknown", not as zero.
     */
    async getMinStakeRao(): Promise<bigint | null> {
        if (this.cachedMinStakeRao !== null) return this.cachedMinStakeRao;
        await this.getMinStakeTao();
        return this.cachedMinStakeRao;
    }

    /**
     * The chain's marginal alpha price per subnet, TAO per alpha, netuid → price.
     *
     * This is `SwapRuntimeApi_current_alpha_price_all` — the pool's own `tao_in / alpha_in`
     * ratio, the exact quantity the swap simulation trades against. Price impact is only
     * meaningful measured against it: the backend screener price is a different, lagging
     * series, and measuring against it gives phantom impact (negative values included). Reuses the
     * verified trade-data read so there is no second hand-rolled decode of the price vector.
     */
    /** netuid → TAO rao per one whole alpha, exactly as the chain quotes it. */
    async getAlphaPrices(): Promise<Record<string, bigint>> {
        await this.ensureConnected();
        const genesisHash = this.verifiedGenesisHash;
        if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
        const blockHash = await this.call('chain_getBlockHash', []);
        const runtime = await this.getRuntimeVersion(blockHash);
        const identity = {
            genesisHash,
            specVersion: runtime.specVersion,
            metadataVersion: 15 as const,
            artifact: 'runtime-api-v15' as const,
        };
        const [resolvedMetadataHex, pricesResultHex] = await Promise.all([
            this.runtimeMetadata(identity, blockHash),
            this.call('state_call', [SUBNET_PRICE_RUNTIME_METHOD, '0x', blockHash]),
        ]);
        if (
            typeof resolvedMetadataHex !== 'string' ||
            typeof pricesResultHex !== 'string' ||
            pricesResultHex === '0x'
        ) {
            throw new Error('Subtensor price runtime API returned no data');
        }
        return decodeSubnetAlphaPrices(resolvedMetadataHex, pricesResultHex);
    }

    private async getStakeInfoForEncodedColdkeyStrict(
        encodedColdkey: string
    ): Promise<StakeInfo[]> {
        const resultHex = await this.call('state_call', [
            STAKE_INFO_RUNTIME_METHOD,
            encodedColdkey,
        ]);
        if (typeof resultHex !== 'string' || resultHex === '0x') {
            throw new Error('StakeInfo runtime API returned no data');
        }
        // Prewarm the chain's minimum-stake constant while the metadata is hot: the display
        // dust rule (holdings-valuation) and the swap read it right after this list lands.
        // Nothing is filtered here — every position the chain reports reaches the caller,
        // and what is too small to draw is decided where prices exist (isDustHolding).
        await this.getMinStakeTao();
        return this.decodeStakeInfoStrict(resultHex).map(item => ({
            ...item,
            stake: item.stake / RAO_PER_TAO,
            stakeRao: item.stakeRao,
            locked: item.locked / RAO_PER_TAO,
            emission: item.emission / RAO_PER_TAO,
            taoEmission: item.taoEmission / RAO_PER_TAO,
            drain: item.drain / RAO_PER_TAO,
            validator: item.hotkey,
        }));
    }

    /** Strict portfolio read: failures are not converted into a legitimate empty stake list. */
    async getStakeInfoForColdkeyStrict(coldkey: string): Promise<StakeInfo[]> {
        const encodedColdkey = this.encodeAddress(coldkey);
        if (!encodedColdkey) {
            throw new Error('Invalid coldkey address');
        }

        return this.getStakeInfoForEncodedColdkeyStrict(encodedColdkey);
    }

    /**
     * Decode SCALE-encoded stake info result using Polkadot.js codec
     * Matches the Rust struct:
     * pub struct StakeInfo<AccountId> {
     *   hotkey: AccountId,
     *   coldkey: AccountId,
     *   netuid: Compact<NetUid>,
     *   stake: Compact<AlphaCurrency>,
     *   locked: Compact<u64>,
     *   emission: Compact<AlphaCurrency>,
     *   tao_emission: Compact<TaoCurrency>,
     *   drain: Compact<u64>,
     *   is_registered: bool,
     * }
     */
    private decodeStakeInfoStrict(hexString: string): Array<{
        hotkey: string;
        coldkey: string;
        netuid: number;
        stake: number;
        stakeRao: bigint;
        locked: number;
        emission: number;
        taoEmission: number;
        drain: number;
        isRegistered: boolean;
    }> {
        const bytes = hexToU8a(hexString);

        const stakeInfoType = this.registry.createType(
            'Vec<(AccountId32, AccountId32, Compact<u16>, Compact<u64>, Compact<u64>, Compact<u64>, Compact<u64>, Compact<u64>, bool)>',
            bytes
        );
        if (stakeInfoType.encodedLength !== bytes.length) {
            throw new Error('Malformed stake info runtime result');
        }
        if (u8aToHex(stakeInfoType.toU8a()) !== u8aToHex(bytes)) {
            throw new Error('Non-canonical stake info runtime result');
        }

        const decoded = stakeInfoType.toJSON();
        if (!Array.isArray(decoded)) {
            throw new Error('Malformed stake info runtime result');
        }

        return decoded.map(item => {
            if (!Array.isArray(item) || item.length !== 9 || typeof item[8] !== 'boolean') {
                throw new Error('Malformed stake info item');
            }
            const numeric = item.slice(2, 8).map(value => Number(value));
            if (numeric.some(value => !Number.isFinite(value) || value < 0)) {
                throw new Error('Malformed stake info numeric value');
            }
            if (typeof item[0] !== 'string' || typeof item[1] !== 'string') {
                throw new Error('Malformed stake info account');
            }
            // Read the stake a second time as a bigint: `Number()` above is exact only
            // below 2^53 rao, and the exact value is what a full exit has to send.
            const stakeRao = this.compactToBigInt(item[3]);
            return {
                hotkey: item[0],
                coldkey: item[1],
                netuid: numeric[0],
                stake: numeric[1],
                stakeRao,
                locked: numeric[2],
                emission: numeric[3],
                taoEmission: numeric[4],
                drain: numeric[5],
                isRegistered: item[8],
            };
        });
    }

    /** `toJSON()` renders a Compact as a number when it is small and a hex string when it is not. */
    private compactToBigInt(value: unknown): bigint {
        if (typeof value === 'bigint') return value;
        if (typeof value === 'number') {
            if (!Number.isSafeInteger(value) || value < 0) {
                throw new Error('Malformed stake info numeric value');
            }
            return BigInt(value);
        }
        if (typeof value === 'string') {
            const parsed = BigInt(value);
            if (parsed < 0n) throw new Error('Malformed stake info numeric value');
            return parsed;
        }
        throw new Error('Malformed stake info numeric value');
    }

    private getSystemAccountStoragePrefix(): string {
        return u8aToHex(u8aConcat(xxhashAsU8a('System', 128), xxhashAsU8a('Account', 128)));
    }

    private getAccountStorageKey(encodedColdkey: string): string {
        const coldkeyBytes = hexToU8a(encodedColdkey);
        return u8aToHex(
            u8aConcat(
                hexToU8a(this.getSystemAccountStoragePrefix()),
                blake2AsU8a(coldkeyBytes, 128),
                coldkeyBytes
            )
        );
    }

    /**
     * The account's balances, in rao, exactly as the chain stores them: `AccountInfo` is
     * four u32 counters, then `AccountData` — free, reserved, frozen (u64 each), flags.
     */
    private decodeAccountBalancesRaoStrict(storageValue: unknown): AccountBalancesRao {
        if (typeof storageValue !== 'string' || storageValue === '0x') {
            throw new Error('Malformed System.Account storage: no data');
        }
        const buffer = hexToU8a(storageValue);
        if (buffer.byteLength !== SYSTEM_ACCOUNT_INFO_BYTES) {
            throw new Error('Malformed System.Account storage layout');
        }
        const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        return {
            free: view.getBigUint64(16, true),
            reserved: view.getBigUint64(24, true),
            frozen: view.getBigUint64(32, true),
        };
    }

    /** The account's free balance, in rao, exactly as the chain stores it. */
    private decodeBalanceRaoStrict(storageValue: unknown): bigint {
        return this.decodeAccountBalancesRaoStrict(storageValue).free;
    }

    /** Only an absent `System.Account` entry is a legitimate zero. */
    private async getAccountBalancesRaoForEncodedColdkeyStrict(
        encodedColdkey: string,
        blockHash?: string
    ): Promise<AccountBalancesRao> {
        const storageKey = this.getAccountStorageKey(encodedColdkey);
        const storageValue = blockHash
            ? await this.call('state_getStorageAt', [storageKey, blockHash])
            : await this.call('state_getStorage', [storageKey]);
        if (storageValue === null) return NO_ACCOUNT_BALANCES;
        return this.decodeAccountBalancesRaoStrict(storageValue);
    }

    private async getBalanceRaoForEncodedColdkeyStrict(
        encodedColdkey: string,
        blockHash?: string
    ): Promise<bigint> {
        return (await this.getAccountBalancesRaoForEncodedColdkeyStrict(encodedColdkey, blockHash))
            .free;
    }

    /** The same read in TAO, for the screens that show it; amounts are sized from the rao. */
    private async getBalanceForEncodedColdkeyStrict(
        encodedColdkey: string,
        blockHash?: string
    ): Promise<number> {
        const rao = await this.getBalanceRaoForEncodedColdkeyStrict(encodedColdkey, blockHash);
        return Number(rao) / RAO_PER_TAO;
    }

    private async probeCustomWalletReadsStrict(): Promise<void> {
        const accountPrefix = this.getSystemAccountStoragePrefix();
        const storageKeys = await this.call('state_getKeysPaged', [accountPrefix, 1]);
        if (
            !Array.isArray(storageKeys) ||
            storageKeys.length === 0 ||
            typeof storageKeys[0] !== 'string' ||
            !storageKeys[0].toLowerCase().startsWith(accountPrefix.toLowerCase())
        ) {
            throw new Error('System.Account storage is unavailable');
        }
        const storageKeyBytes = hexToU8a(storageKeys[0]);
        const expectedStorageKeyLength = 32 + 16 + 32;
        if (storageKeyBytes.byteLength !== expectedStorageKeyLength) {
            throw new Error('System.Account storage key has an unsupported layout');
        }
        const encodedAccountId = u8aToHex(storageKeyBytes.slice(-32));
        if (
            this.getAccountStorageKey(encodedAccountId).toLowerCase() !==
            storageKeys[0].toLowerCase()
        ) {
            throw new Error('System.Account storage does not use the supported key layout');
        }
        const storageValue = await this.call('state_getStorage', [storageKeys[0]]);
        if (storageValue === null) {
            throw new Error('System.Account storage returned no data');
        }
        this.decodeBalanceRaoStrict(storageValue);
        await this.getStakeInfoForEncodedColdkeyStrict(EMPTY_ACCOUNT_ID_HEX);
    }

    /**
     * Get balance for a coldkey
     * Storage key = xxh128("System") + xxh128("Account") + blake2_256(coldkey)
     */
    async getBalanceForColdkey(coldkey: string, blockHash?: string): Promise<number> {
        try {
            return await this.getBalanceForColdkeyStrict(coldkey, blockHash);
        } catch {
            return 0;
        }
    }

    /** Free, reserved and frozen in rao — what a transfer's spendable amount is sized from. */
    async getAccountBalancesRaoStrict(coldkey: string): Promise<AccountBalancesRao> {
        const encodedColdkey = this.encodeAddress(coldkey);
        if (!encodedColdkey) {
            throw new Error('Invalid coldkey address');
        }
        return this.getAccountBalancesRaoForEncodedColdkeyStrict(encodedColdkey);
    }

    /** The free balance in rao — what an amount is sized from. Same rules as below. */
    async getBalanceRaoForColdkeyStrict(coldkey: string, blockHash?: string): Promise<bigint> {
        const encodedColdkey = this.encodeAddress(coldkey);
        if (!encodedColdkey) {
            throw new Error('Invalid coldkey address');
        }

        return this.getBalanceRaoForEncodedColdkeyStrict(encodedColdkey, blockHash);
    }

    /** Strict portfolio read: only an absent System.Account entry is a legitimate zero. */
    async getBalanceForColdkeyStrict(coldkey: string, blockHash?: string): Promise<number> {
        const encodedColdkey = this.encodeAddress(coldkey);
        if (!encodedColdkey) {
            throw new Error('Invalid coldkey address');
        }

        return this.getBalanceForEncodedColdkeyStrict(encodedColdkey, blockHash);
    }

    /**
     * Get a delegate's take (commission) as a percentage 0-100.
     * Storage: SubtensorModule.Delegates — StorageMap<Blake2_128Concat, AccountId, PerU16>.
     * An unset key means the chain applies DefaultDelegateTake (ValueQuery
     * defaults live runtime-side, so a raw storage read returns null for them).
     * Returns null only when the hotkey is invalid or the read fails.
     */
    async getDelegateTake(hotkey: string): Promise<number | null> {
        // runtime/src/lib.rs: SubtensorInitialDefaultTake = 11_796 ("18% honest number")
        const DEFAULT_DELEGATE_TAKE_PER_U16 = 11_796;
        try {
            const encodedHotkey = this.encodeAddress(hotkey);
            if (!encodedHotkey) return null;

            const moduleHash = xxhashAsU8a('SubtensorModule', 128);
            const storageHash = xxhashAsU8a('Delegates', 128);
            const hotkeyBytes = hexToU8a(encodedHotkey);
            const hotkeyHashPart = blake2AsU8a(hotkeyBytes, 128);
            const storageKey = u8aToHex(
                u8aConcat(moduleHash, storageHash, hotkeyHashPart, hotkeyBytes)
            );

            const storageValue: string | null = await this.call('state_getStorage', [storageKey]);
            if (!storageValue) {
                return (DEFAULT_DELEGATE_TAKE_PER_U16 / 65535) * 100;
            }

            // PerU16 encodes as a little-endian u16 with 65535 = 100%
            const bytes = hexToU8a(storageValue);
            if (bytes.length < 2) return null;
            const rawTake = bytes[0] | (bytes[1] << 8);
            return (rawTake / 65535) * 100;
        } catch (error) {
            logChainFailure('[SubtensorWS] Error fetching delegate take:', error);
            return null;
        }
    }

    /**
     * The hotkeys the given coldkey owns and their registrations across subnets,
     * assembled by `fetchMyValidatorsSnapshot` from hand-built storage keys
     * (`src/lib/my-validators.ts`). Throws on a failed spine read; vector or
     * header failures degrade to defaults inside the snapshot.
     */
    async getMyValidatorsSnapshot(coldkey: string): Promise<MyValidatorsSnapshot> {
        const reader: MyValidatorsChainReader = {
            getStorageKeysPaged: async (prefixHex, count, startKeyHex) =>
                (await this.call('state_getKeysPaged', [
                    prefixHex,
                    count,
                    startKeyHex ?? null,
                ])) as string[],
            getStorageRaw: async keyHex =>
                ((await this.call('state_getStorage', [keyHex])) as string | null) ?? null,
            getStorageBatch: keysHex => this.queryStorageBatch(keysHex),
            getBlockNumber: async () => {
                try {
                    const { blockNumber } = await this.getBlockInfo();
                    return blockNumber;
                } catch {
                    return null;
                }
            },
        };
        return fetchMyValidatorsSnapshot(reader, coldkey);
    }

    /** One head block for every read of a backendless view, so its parts agree. */
    private async backendlessReader(): Promise<BackendlessChainReader> {
        const { blockHash, blockNumber } = await this.getBlockInfo();
        return {
            getStorageKeysPaged: async (prefixHex, count, startKeyHex) =>
                (await this.call('state_getKeysPaged', [
                    prefixHex,
                    count,
                    startKeyHex ?? null,
                    blockHash,
                ])) as string[],
            getStorageBatch: keysHex => this.queryStorageBatch(keysHex, blockHash),
            callRuntime: async (method, argsHex) =>
                (await this.call('state_call', [method, argsHex, blockHash])) as string,
            getBlockNumber: async () => blockNumber,
        };
    }

    /** A subnet's validators and their stake from the chain (backendless networks). */
    async getSubnetValidatorsFromChain(netuid: number): Promise<SubnetValidator[]> {
        return readSubnetValidators(await this.backendlessReader(), netuid);
    }

    /** Root's validators and stake from the chain, in the backend's metagraph shape. */
    async getRootMetagraphFromChain(): Promise<MetagraphItem[]> {
        return readRootMetagraph(await this.backendlessReader());
    }

    /** These validators' names and logos from the chain, in the backend's shape. */
    async getValidatorIdentitiesFromChain(
        hotkeys: readonly string[]
    ): Promise<ValidatorIdentity[]> {
        return readValidatorIdentities(await this.backendlessReader(), hotkeys);
    }

    /** These accounts' on-chain identity names, by address (a multisig's signatories). */
    async getAccountIdentityNamesFromChain(
        addresses: readonly string[]
    ): Promise<Map<string, string>> {
        const identities = await readColdkeyIdentities(await this.backendlessReader(), addresses);
        return new Map([...identities].map(([address, identity]) => [address, identity.name]));
    }

    /**
     * Issuance against the cap and the reward a block mints now (`src/lib/halvings.ts`).
     * Throws when issuance cannot be read; a node without the reward API falls back to
     * the chain's own formula inside the snapshot.
     */
    async getHalvingSnapshot(): Promise<HalvingSnapshot> {
        return fetchHalvingSnapshot({
            getStorageRaw: async keyHex =>
                ((await this.call('state_getStorage', [keyHex])) as string | null) ?? null,
            callRuntime: async method => {
                const result = await this.call('state_call', [method, '0x']);
                return typeof result === 'string' && result !== '0x' ? result : null;
            },
            getBlockNumber: () => this.getBlockNumber(),
        });
    }

    async getStakeLockSnapshot(
        coldkey: string,
        stakedPairs: { netuid: number; hotkey: string }[]
    ): Promise<StakeLockSnapshot> {
        return fetchStakeLockSnapshot(
            this.stakeLocksReader(await this.headBlockHash()),
            coldkey,
            stakedPairs
        );
    }

    /**
     * What the coldkey can claim from the root validators' baskets, as the runtime previews
     * it (`src/lib/root-claim.ts`). Every read here is strict: a failure throws, so only a
     * runtime proven to lack the preview or the call reads as unsupported.
     */
    async getRootClaimSnapshot(
        coldkey: string,
        profile?: TransactionSigningProfile
    ): Promise<RootClaimSnapshot> {
        // Every read of one snapshot at one block, so its previews, funds and the walk the
        // coldkey-wide claim would make describe the same chain state.
        const blockHash = await this.headBlockHash();
        return fetchRootClaimSnapshot(this.rootClaimReader(profile, blockHash), coldkey);
    }

    /**
     * What the coldkey's baskets are worth as a holding (`src/lib/root-claim.ts`): one
     * preview call. Strict: a failure throws, and the wallet decides what that means.
     */
    async getBasketValue(coldkey: string): Promise<BasketValue> {
        return fetchBasketValue(this.rootClaimReader(), coldkey);
    }

    /**
     * One validator's basket as the validator page shows it: whether this chain sells into
     * baskets at all, the fund, whether it is still being seeded, and what the coldkey's
     * part would pay on a claim (null without a coldkey or a part). Strict: a failure throws.
     */
    async getBasketCard(hotkey: string, coldkey: string | null): Promise<BasketCard> {
        const reader = this.rootClaimReader();
        const [apis, hasBuy] = await Promise.all([
            reader.getRuntimeApis(),
            reader.hasCall('SubtensorModule.stake_into_basket'),
        ]);
        if (!basketPreviewSupported(apis) || !hasBuy) return { kind: 'unavailable' };
        const [rootUid, summaryHex, seed, previewsHex] = await Promise.all([
            reader.getStorageRaw(myValidatorsKeys.uids(0, decodeAddress(hotkey))),
            reader.callRuntime(BASKET_SUMMARY_RUNTIME_METHOD, u8aToHex(decodeAddress(hotkey))),
            reader.getStorageRaw(basketBuyKeys.seedInProgress()),
            coldkey === null
                ? Promise.resolve(null)
                : reader.callRuntime(
                      CLAIM_PREVIEWS_RUNTIME_METHOD,
                      u8aToHex(decodeAddress(coldkey))
                  ),
        ]);
        // Off Root there is nothing to buy into.
        if (rootUid === null) return { kind: 'unavailable' };
        const preview =
            previewsHex === null
                ? undefined
                : decodeClaimPreviews(previewsHex).find(entry => entry.hotkey === hotkey);
        const positionRao = preview === undefined ? null : BigInt(preview.redeemableRao);
        return {
            kind: 'ready',
            summary: decodeBasketSummary(summaryHex),
            seeding: seed !== null,
            positionRao: positionRao !== null && positionRao > 0n ? positionRao : null,
        };
    }

    /**
     * Every validator's basket, with what the coldkey's part of each would pay on a claim
     * (`src/lib/basket-buy.ts`). Strict: a failure throws.
     */
    async getBasketList(coldkey: string | null): Promise<BasketList> {
        const blockHash = await this.call('chain_getBlockHash', []);
        if (typeof blockHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(blockHash)) {
            throw new Error('Could not read the basket snapshot block');
        }
        const reader = this.rootClaimReader(undefined, blockHash);
        const [apis, hasBuy] = await Promise.all([
            reader.getRuntimeApis(),
            reader.hasCall('SubtensorModule.stake_into_basket'),
        ]);
        if (!basketPreviewSupported(apis) || !hasBuy) return { kind: 'unavailable' };
        return fetchBasketList(reader, coldkey, blockHash);
    }

    /** Everything a basket buy is checked against, read live (`src/lib/basket-buy.ts`). */
    async getBasketBuyCheck(coldkey: string, hotkey: string): Promise<BasketBuyCheck> {
        return fetchBasketBuyCheck(this.rootClaimReader(undefined, await this.headBlockHash()), {
            coldkey,
            hotkey,
        });
    }

    /** One validator's preview, fund size and fee: the re-check right before signing. */
    async getRootClaimCheck(
        coldkey: string,
        hotkey: string,
        profile?: TransactionSigningProfile
    ): Promise<ClaimCheck> {
        const blockHash = await this.headBlockHash();
        return fetchClaimCheck(this.rootClaimReader(profile, blockHash), coldkey, hotkey);
    }

    /** The head block's hash, to pin a view's reads to one chain state. */
    private async headBlockHash(): Promise<string> {
        const blockHash = await this.call('chain_getBlockHash', []);
        if (typeof blockHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(blockHash)) {
            throw new Error('Could not read the head block');
        }
        return blockHash;
    }

    /**
     * The best head's hash: for a guard that refuses, which must see what is already included
     * and not finalized yet (a relation just removed, funds just sent), never for a review.
     */
    async getHeadBlockHash(): Promise<string> {
        return this.headBlockHash();
    }

    /**
     * The last finalized block's hash: the state a proxy or multisig route is checked against,
     * so what the review read cannot be reorganised away under it.
     */
    async getFinalizedBlockHash(): Promise<string> {
        const pushed = this.latestFinalized();
        if (pushed) return pushed.hash;
        const blockHash = await this.call('chain_getFinalizedHead', []);
        if (typeof blockHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(blockHash)) {
            throw new Error('Could not read the finalized block');
        }
        return blockHash;
    }

    /** The route codec of the runtime last asked for (`getRouteCodec`), by network and spec. */
    private routeCodecCache: {
        readonly genesisHash: string;
        readonly specVersion: number;
        readonly metadataBytes: Uint8Array;
        readonly encoder: ReturnType<typeof createSubtensorCallEncoder>;
        readonly decoder: ReturnType<typeof createSubtensorCallDecoder>;
    } | null = null;

    /**
     * The calls of one runtime, for a route judged on a snapshot of it: encoded, read back by
     * type and hashed (`callHashOf`, the one hash source), all by that runtime's own metadata.
     * Refuses when the runtime the node pushed (or, without one, the node's own) is another —
     * a plan on a runtime already gone is not offered; the signature itself is held to the
     * node's runtime by its payload.
     */
    async getRouteCodec(specVersion: number): Promise<{
        encodeHex(method: TransactionMethod): string;
        read(method: TransactionMethod): CallStructure;
        hashOf(method: TransactionMethod): string;
    }> {
        const { specVersion: live } = await this.readRuntime();
        if (live !== specVersion) {
            throw new Error('The chain is between two runtimes; try again in a moment');
        }
        const genesisHash = this.getVerifiedGenesisHash()?.toLowerCase();
        if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
        // Built once per runtime: every Send and Swap plan asks for it; a hit asks the node
        // nothing more.
        const cached = this.routeCodecCache;
        if (cached?.genesisHash !== genesisHash || cached.specVersion !== specVersion) {
            const snapshot = await this.ensureMetadataLoaded(specVersion);
            this.routeCodecCache = {
                genesisHash,
                specVersion,
                metadataBytes: snapshot.metadataBytes,
                encoder: createSubtensorCallEncoder(snapshot.metadataBytes),
                decoder: createSubtensorCallDecoder(snapshot.metadataBytes),
            };
        }
        const { encoder, decoder } = this.routeCodecCache!;
        const encodeHex = (method: TransactionMethod) => u8aToHex(encoder.encodeCall(method));
        return {
            encodeHex,
            read: method => {
                const result = decoder.readCall(encoder.encodeCall(method));
                if (result.status !== 'read') throw new Error('The call does not read back');
                return result.call;
            },
            hashOf: method => callHashOf(encodeHex(method)),
        };
    }

    /**
     * The weight a call is charged when dispatched (`TransactionPaymentCallApi_query_call_info`
     * on the head block), in both dimensions: what an executing multisig approval must allow.
     * Null when the node gives no answer.
     */
    async queryCallWeight(
        method: TransactionMethod
    ): Promise<{ refTime: bigint; proofSize: bigint } | null> {
        const { specVersion } = await this.readRuntime();
        const call = hexToU8a((await this.getRouteCodec(specVersion)).encodeHex(method));
        const length = new Uint8Array(4);
        new DataView(length.buffer).setUint32(0, call.length, true);
        const resultHex = await this.call('state_call', [
            'TransactionPaymentCallApi_query_call_info',
            u8aToHex(u8aConcat(call, length)),
        ]);
        if (typeof resultHex !== 'string' || resultHex === '0x') return null;
        const info = this.registry.createType(
            '{"weight": {"refTime": "Compact<u64>", "proofSize": "Compact<u64>"}, "class": "u8", "partialFee": "u128"}',
            hexToU8a(resultHex)
        ) as unknown as {
            weight: { refTime: { toBigInt(): bigint }; proofSize: { toBigInt(): bigint } };
        };
        return {
            refTime: info.weight.refTime.toBigInt(),
            proofSize: info.weight.proofSize.toBigInt(),
        };
    }

    /** The metadata-driven storage codec of this chain's runtime; built once per network and spec. */
    private async getStorageCodec(specVersion: number): Promise<SubtensorStorageCodec> {
        const genesisHash = this.getVerifiedGenesisHash()?.toLowerCase() ?? null;
        const cached = this.storageCodecCache;
        if (cached?.genesisHash === genesisHash && cached.specVersion === specVersion)
            return cached.codec;
        const snapshot = await this.ensureMetadataLoaded(specVersion);
        const codec = createSubtensorStorageCodec(snapshot.metadataBytes);
        this.storageCodecCache = { codec, genesisHash, specVersion };
        return codec;
    }

    /** The runtime a block runs, by its hash: immutable, so read once (the block cache). */
    private async runtimeAtBlock(
        blockHash: string
    ): Promise<{ specVersion: number; transactionVersion: number }> {
        const genesis = this.getVerifiedGenesisHash();
        if (!genesis) throw new Error('Subtensor chain identity is not verified');
        const runtime = await this.blockReadsFor(genesis, blockHash).remember('runtime', () =>
            this.getRuntimeVersion(blockHash)
        );
        // A verified block's runtime newer than the one pushed raises it.
        this.raiseRuntimeHint(runtime);
        return runtime;
    }

    /**
     * Storage reads pinned to one block, for the proxy and multisig readers. The block must run
     * the live runtime: its values are decoded with that runtime's codec, and a block from the
     * other side of an upgrade is refused here rather than misread.
     */
    async pinnedStateReader(
        blockHash: string,
        /** A bulk read (the proxy scan): read at the block, never kept — it would crowd out the rest. */
        options: { readonly bulk?: boolean } = {}
    ): Promise<PinnedStateReader> {
        const genesisAtStart = this.getVerifiedGenesisHash();
        if (!genesisAtStart) throw new Error('Subtensor chain identity is not verified');
        const block = this.blockReadsFor(genesisAtStart, blockHash);
        const [live, atBlock, blockNumber] = await Promise.all([
            this.readRuntime(),
            this.runtimeAtBlock(blockHash),
            this.getBlockNumberForHash(blockHash),
        ]);
        if (atBlock.specVersion < live.specVersion) {
            throw new Error('The chain is between two runtimes; try again in a moment');
        }
        if (atBlock.specVersion !== live.specVersion) {
            // The block runs a newer runtime than the one pushed: asked of the node itself.
            const asked = await this.getRuntimeVersion();
            if (asked.specVersion !== atBlock.specVersion) {
                throw new Error('The chain is between two runtimes; try again in a moment');
            }
        }
        if (blockNumber === null) throw new Error('Could not read the block height');
        const genesisHash = this.getVerifiedGenesisHash();
        if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
        // The block's own runtime, the live one now (equal, or confirmed by the node above).
        const storage = await this.getStorageCodec(atBlock.specVersion);
        return {
            genesisHash: genesisHash.toLowerCase(),
            blockHash,
            blockNumber,
            specVersion: atBlock.specVersion,
            storage,
            getStorageBatch: async keys => {
                // Asked for nothing, the node answers with no change set at all.
                if (keys.length === 0) return new Map<string, string | null>();
                const read = (asked: readonly string[]) => this.readStorageAt(blockHash, asked);
                const values = options.bulk
                    ? await read(keys)
                    : await block.storage(
                          keys.map(key => key.toLowerCase()),
                          read
                      );
                return new Map(keys.map(key => [key, values.get(key.toLowerCase()) ?? null]));
            },
            getKeysPaged: async (prefix, count, start) => {
                const page = () =>
                    this.call('state_getKeysPaged', [prefix, count, start, blockHash]) as Promise<
                        string[]
                    >;
                return options.bulk
                    ? page()
                    : block.remember(`keys:${prefix}:${count}:${start ?? ''}`, page);
            },
        };
    }

    /** One change set, for exactly this block, holding every key asked for (lower-cased). */
    private async readStorageAt(
        blockHash: string,
        keys: readonly string[]
    ): Promise<Map<string, string | null>> {
        const sets = (await this.call('state_queryStorageAt', [[...keys], blockHash])) as
            { block?: string; changes?: [string, string | null][] }[] | null;
        if (
            !Array.isArray(sets) ||
            sets.length !== 1 ||
            typeof sets[0]?.block !== 'string' ||
            sets[0].block.toLowerCase() !== blockHash.toLowerCase()
        ) {
            throw new Error('The node answered for another block than the one asked');
        }
        const byKey = new Map(
            (sets[0].changes ?? []).map(([key, value]) => [key.toLowerCase(), value] as const)
        );
        const out = new Map<string, string | null>();
        for (const key of keys) {
            const value = byKey.get(key.toLowerCase());
            if (value === undefined) {
                throw new Error('The node left a requested key out of its answer');
            }
            out.set(key.toLowerCase(), value);
        }
        return out;
    }

    /** The reads kept for one block of this network: the most recent few blocks only. */
    private blockReadsFor(genesisHash: string, blockHash: string): BlockReads {
        const key = `${genesisHash.toLowerCase()}|${blockHash.toLowerCase()}`;
        const found = this.blockReads.get(key);
        if (found) {
            // Most recently used last: the oldest is the first let go.
            this.blockReads.delete(key);
            this.blockReads.set(key, found);
            return found;
        }
        const made = new BlockReads();
        this.blockReads.set(key, made);
        while (this.blockReads.size > BLOCK_READS_KEPT) {
            const oldest = this.blockReads.keys().next().value;
            if (oldest === undefined) break;
            this.blockReads.delete(oldest);
        }
        return made;
    }

    /**
     * What each proxy type allows on the live runtime, from `ProxyFilterRuntimeApi` itself.
     *
     * Served only for the runtime it was read from: a table of another spec is never returned,
     * not even while the new one loads. Any failure — a node without the API, an empty answer,
     * a shape the parser refuses, the runtime changing mid-read — is a throw, never a fallback.
     */
    async getProxyFilterTable(): Promise<ProxyFilterTable> {
        this.proxyFiltersInUse = true;
        await this.ensureConnected();
        const genesisHash = this.verifiedGenesisHash?.toLowerCase();
        if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
        const { specVersion } = await this.readRuntime();
        const table = this.proxyFilterTable;
        if (table && table.genesisHash === genesisHash && table.specVersion === specVersion) {
            return table;
        }
        const key = `${genesisHash}:${specVersion}:${this.connectionGeneration}`;
        if (this.proxyFilterLoad?.key === key) return this.proxyFilterLoad.promise;
        const promise = this.loadProxyFilterTable(genesisHash, specVersion);
        this.proxyFilterLoad = { key, promise };
        try {
            return await promise;
        } finally {
            if (this.proxyFilterLoad?.promise === promise) this.proxyFilterLoad = null;
        }
    }

    private readonly runtimeListeners = new Set<(specVersion: number) => void>();
    private readonly finalizedListeners = new Set<(number: number) => void>();
    /** The runtime metadata was last loaded for: what an upgrade is told apart by. */
    private lastLoadedSpecVersion: number | null = null;

    /**
     * Told when the runtime this client reads by changes under it (§10.8): what was reviewed
     * against the old one — decoded calls, weights, routes — is dropped and recomputed. Returns
     * the way to stop listening.
     */
    onRuntimeChange(listener: (specVersion: number) => void): () => void {
        this.runtimeListeners.add(listener);
        return () => {
            this.runtimeListeners.delete(listener);
        };
    }

    /**
     * Told each time the node finalizes a further block, with its number: what is read at the
     * finalized block can be read again once it is past a block of interest. Returns the way to
     * stop listening.
     */
    onFinalizedHead(listener: (number: number) => void): () => void {
        this.finalizedListeners.add(listener);
        return () => {
            this.finalizedListeners.delete(listener);
        };
    }

    /**
     * The runtime this client now reads by — from a metadata load or from the node's own
     * notification: an upgrade exactly when it differs from the last one noted (none yet:
     * not an upgrade), so the change is told once whichever comes first, and one that happened
     * across a reconnect is not lost.
     */
    private noteRuntime(specVersion: number): void {
        const upgraded =
            this.lastLoadedSpecVersion !== null && this.lastLoadedSpecVersion !== specVersion;
        this.lastLoadedSpecVersion = specVersion;
        this.proxyFiltersOnRuntime(specVersion);
        if (upgraded) this.emitRuntimeChange(specVersion);
    }

    /** Starts the head and runtime subscriptions of this connection, once; never waited on. */
    private ensureSubscriptions(): void {
        const ws = this.ws;
        const generation = this.connectionGeneration;
        if (!ws || !this.verifiedGenesisHash || this.subscribedGeneration === generation) return;
        this.subscribedGeneration = generation;
        for (const { stream, subscribe } of NODE_STREAMS) {
            void (async () => {
                try {
                    const id = await this.sendRpc(ws, subscribe, []);
                    if (generation !== this.connectionGeneration) return;
                    if (typeof id !== 'string' && typeof id !== 'number') throw new Error('no id');
                    const subscription = { stream, generation };
                    this.subscriptions.set(String(id), subscription);
                    const early = this.earlyNotifications.get(String(id));
                    if (early) {
                        this.earlyNotifications.delete(String(id));
                        this.noteStream(subscription, early.method, early.result);
                    }
                } catch {
                    // A node without it is read the usual way for this connection — never asked
                    // again on every read; the next connection tries again.
                }
            })();
        }
    }

    /** A notification of one of this connection's streams, taken only under that stream's method. */
    private noteStream(
        subscription: { readonly stream: NodeStream; readonly generation: number },
        method: string,
        result: unknown
    ): void {
        const { stream, generation } = subscription;
        if (NODE_STREAMS.find(entry => entry.stream === stream)?.notification !== method) return;
        switch (stream) {
            case 'finalized-heads':
                this.noteFinalizedHeader(result, generation);
                return;
            case 'runtime-version':
                this.noteRuntimeVersion(result, generation);
                return;
        }
    }

    private noteFinalizedHeader(header: unknown, generation: number): void {
        if (generation !== this.connectionGeneration) return;
        const number = parseInt((header as { number?: string } | null)?.number ?? '', 16);
        if (!Number.isSafeInteger(number)) return;
        let hash: string;
        try {
            hash = this.registry.createType('Header', header as never).hash.toHex();
        } catch {
            return;
        }
        // Never back within one connection; a new one (another endpoint) starts from its own.
        if (
            this.finalizedHead &&
            this.finalizedHead.generation === generation &&
            this.finalizedHead.number > number
        ) {
            return;
        }
        this.finalizedHead = { hash, number, at: Date.now(), generation };
        for (const listener of [...this.finalizedListeners]) listener(number);
    }

    private noteRuntimeVersion(runtime: unknown, generation: number): void {
        if (generation !== this.connectionGeneration) return;
        const value = runtime as { specVersion?: unknown; transactionVersion?: unknown } | null;
        if (
            typeof value?.specVersion !== 'number' ||
            typeof value.transactionVersion !== 'number'
        ) {
            return;
        }
        this.runtimePushed = {
            specVersion: value.specVersion,
            transactionVersion: value.transactionVersion,
            generation,
        };
        this.noteRuntime(value.specVersion);
    }

    /** A verified block's runtime newer than the one pushed raises it: a quiet stream never holds it back. */
    private raiseRuntimeHint(runtime: { specVersion: number; transactionVersion: number }): void {
        const pushed = this.runtimePushed;
        if (
            pushed &&
            pushed.generation === this.connectionGeneration &&
            runtime.specVersion > pushed.specVersion
        ) {
            this.runtimePushed = { ...runtime, generation: pushed.generation };
            this.noteRuntime(runtime.specVersion);
        }
    }

    private forgetSubscriptions(): void {
        this.finalizedHead = null;
        this.runtimePushed = null;
        this.subscriptions.clear();
        this.earlyNotifications.clear();
        this.subscribedGeneration = null;
    }

    /** The last finalized head the node pushed on this connection, while its stream is alive. */
    latestFinalized(): { readonly hash: string; readonly number: number } | null {
        this.ensureSubscriptions();
        const head = this.finalizedHead;
        if (
            !head ||
            head.generation !== this.connectionGeneration ||
            Date.now() - head.at > FINALIZED_FRESH_MS
        ) {
            return null;
        }
        return { hash: head.hash, number: head.number };
    }

    /**
     * The runtime the node last pushed, while its head stream shows the connection alive (the
     * runtime stream is silent between upgrades). For reads only: never a signature's runtime.
     */
    runtimeHint(): { readonly specVersion: number; readonly transactionVersion: number } | null {
        const pushed = this.runtimePushed;
        if (!pushed || pushed.generation !== this.connectionGeneration) return null;
        if (!this.latestFinalized()) return null;
        return { specVersion: pushed.specVersion, transactionVersion: pushed.transactionVersion };
    }

    /** The live runtime for a read: the pushed one while fresh, else asked of the node. */
    private async readRuntime(): Promise<{ specVersion: number; transactionVersion: number }> {
        return this.runtimeHint() ?? (await this.getRuntimeVersion());
    }

    private emitRuntimeChange(specVersion: number): void {
        for (const listener of [...this.runtimeListeners]) {
            try {
                listener(specVersion);
            } catch (error) {
                console.warn('[SubtensorWS] runtime listener failed:', error);
            }
        }
    }

    /**
     * A runtime upgrade: the old proxy filters are never served again (the table names its
     * spec), and the new ones are read ahead so a review opening next does not wait on a 32 KB
     * call — only where this session has used them at all. A reconnect to the same runtime
     * changes nothing.
     */
    private proxyFiltersOnRuntime(specVersion: number): void {
        if (!this.proxyFilterTable || this.proxyFilterTable.specVersion === specVersion) return;
        this.proxyFilterTable = null;
        if (this.proxyFiltersInUse) {
            queueMicrotask(() => {
                void this.getProxyFilterTable().catch(() => undefined);
            });
        }
    }

    private async loadProxyFilterTable(
        genesisHash: string,
        specVersion: number
    ): Promise<ProxyFilterTable> {
        for (let attempt = 0; attempt < 2; attempt++) {
            const generation = this.connectionGeneration;
            // The filters are the runtime's code, not chain state: any block of the live
            // runtime gives the same table. The head is that block even right after an upgrade,
            // while finality is still a few blocks behind on the old runtime.
            const blockHash = await this.headBlockHash();
            const atBlock = await this.getRuntimeVersion(blockHash);
            if (atBlock.specVersion !== specVersion) {
                if (attempt === 0) continue;
                throw new Error('The chain is between two runtimes; try again in a moment');
            }
            const identity = {
                genesisHash,
                specVersion,
                metadataVersion: 15 as const,
                artifact: 'runtime-api-v15' as const,
            };
            const [resolvedMetadataHex, typesHex, filtersHex] = await Promise.all([
                this.runtimeMetadata(identity, blockHash),
                this.call('state_call', [
                    `${PROXY_FILTER_RUNTIME_API}_${GET_PROXY_TYPES}`,
                    '0x',
                    blockHash,
                ]),
                this.call('state_call', [
                    `${PROXY_FILTER_RUNTIME_API}_${GET_PROXY_FILTERS}`,
                    ALL_PROXY_TYPES_ARGUMENT,
                    blockHash,
                ]),
            ]);
            for (const [what, hex] of [
                ['V15 metadata', resolvedMetadataHex],
                [GET_PROXY_TYPES, typesHex],
                [GET_PROXY_FILTERS, filtersHex],
            ] as const) {
                if (typeof hex !== 'string' || hex === '0x' || !hex.startsWith('0x')) {
                    throw new Error(`${what} returned no data`);
                }
            }
            const table = parseProxyFilterTable({
                genesisHash,
                specVersion,
                blockHash,
                proxyTypes: decodeRuntimeApiResult(
                    resolvedMetadataHex,
                    PROXY_FILTER_RUNTIME_API,
                    GET_PROXY_TYPES,
                    typesHex,
                    0,
                    true
                ),
                proxyFilters: decodeRuntimeApiResult(
                    resolvedMetadataHex,
                    PROXY_FILTER_RUNTIME_API,
                    GET_PROXY_FILTERS,
                    filtersHex,
                    1,
                    true
                ),
            });
            const live =
                generation === this.connectionGeneration ? await this.getRuntimeVersion() : null;
            if (
                !live ||
                generation !== this.connectionGeneration ||
                genesisHash !== this.verifiedGenesisHash?.toLowerCase() ||
                live.specVersion !== specVersion
            ) {
                if (attempt === 0) continue;
                throw new Error('The chain changed while its proxy filters were read; try again');
            }
            this.proxyFilterTable = table;
            return table;
        }
        throw new Error('The chain changed while its proxy filters were read; try again');
    }

    private stakeLocksReader(blockHash: string): StakeLocksChainReader {
        const reader = this.rootClaimReader(undefined, blockHash);
        return {
            getBlockNumber: async () => {
                const header = (await this.call('chain_getHeader', [blockHash])) as {
                    number?: string;
                } | null;
                if (!header || typeof header.number !== 'string') {
                    throw new Error('stake-locks: no header for pinned block');
                }
                return BigInt(header.number);
            },
            getRuntimeApis: reader.getRuntimeApis,
            hasCall: reader.hasCall,
            callRuntime: reader.callRuntime,
            getStorageRaw: reader.getStorageRaw,
            getStorageBatch: reader.getStorageBatch,
            getKeysPaged: async prefixHex => {
                const keys: string[] = [];
                let cursor = prefixHex;
                const pageSize = 256;
                for (;;) {
                    const page = await reader.getStorageKeysPaged(prefixHex, pageSize, cursor);
                    for (const key of page) {
                        if (!key.startsWith(prefixHex) || key <= cursor) {
                            throw new Error('Unexpected stake lock storage key');
                        }
                        keys.push(key);
                        cursor = key;
                    }
                    if (page.length < pageSize) return keys;
                }
            },
        };
    }

    private rootClaimReader(
        profile?: TransactionSigningProfile,
        blockHash?: string
    ): RootClaimChainReader {
        const at = blockHash ? [blockHash] : [];
        return {
            getRuntimeApis: async () => {
                const version = await this.call('state_getRuntimeVersion', at);
                if (!Array.isArray(version?.apis)) {
                    throw new Error('Runtime version carries no API list');
                }
                return version.apis as Array<[string, number]>;
            },
            // Not `hasChainCall`: that reads a failed metadata load as "absent", and
            // here absent means "not available on this network", not "try again".
            hasCall: async name => (await this.getCallIndices()).has(name),
            callRuntime: async (method, argsHex) => {
                const result = await this.call('state_call', [method, argsHex, ...at]);
                if (typeof result !== 'string') throw new Error(`${method} returned no data`);
                return result;
            },
            getStorageRaw: async keyHex =>
                ((await this.call('state_getStorage', [keyHex, ...at])) as string | null) ?? null,
            getStorageBatch: keysHex => this.queryStorageBatch(keysHex, blockHash),
            countKeys: async prefixHex => {
                const PAGE = 1000;
                let count = 0;
                let startKey: string = prefixHex;
                for (;;) {
                    const page = (await this.call('state_getKeysPaged', [
                        prefixHex,
                        PAGE,
                        startKey,
                        ...at,
                    ])) as string[];
                    count += page.length;
                    if (page.length < PAGE) return count;
                    startKey = page[page.length - 1];
                }
            },
            getStorageKeysPaged: async (prefixHex, count, startKey) => {
                const page = await this.call('state_getKeysPaged', [
                    prefixHex,
                    count,
                    startKey,
                    ...at,
                ]);
                if (!Array.isArray(page)) throw new Error('state_getKeysPaged returned no list');
                return page as string[];
            },
            estimateFee: (signer, method) => this.estimateFeeRao(signer, method, profile),
        };
    }

    /**
     * One validator's alpha across every subnet (`TotalHotkeyAlpha` prefix scan
     * plus one batched read) — two round trips, named validator or not.
     */
    async getHotkeyAlphaByNetuid(hotkey: string): Promise<HotkeyAlphaRow[]> {
        return fetchHotkeyAlphaByNetuid(
            {
                getStorageKeysPaged: async (prefixHex, count, startKeyHex) =>
                    (await this.call('state_getKeysPaged', [
                        prefixHex,
                        count,
                        startKeyHex ?? null,
                    ])) as string[],
                getStorageBatch: keysHex => this.queryStorageBatch(keysHex),
            },
            hotkey
        );
    }

    /** state_queryStorageAt over many keys; missing keys come back as null. */
    private async queryStorageBatch(
        keysHex: string[],
        blockHash?: string
    ): Promise<Map<string, string | null>> {
        const result = (await this.call(
            'state_queryStorageAt',
            blockHash ? [keysHex, blockHash] : [keysHex]
        )) as Array<{
            changes: Array<[string, string | null]>;
        }>;
        const out = new Map<string, string | null>();
        for (const [key, value] of result?.[0]?.changes ?? []) out.set(key, value);
        return out;
    }

    /** The subnets the coldkey owns: one batched `SubnetOwner` probe over every netuid. */
    async getOwnedSubnetNetuids(coldkey: string): Promise<number[]> {
        const netuids = (
            await enumerateNetworkNetuids({
                getStorageKeysPaged: async (prefixHex, count, startKeyHex) =>
                    (await this.call('state_getKeysPaged', [
                        prefixHex,
                        count,
                        startKeyHex ?? null,
                    ])) as string[],
            })
        )
            .filter(netuid => netuid !== 0)
            .sort((a, b) => a - b);
        return fetchOwnedSubnets(
            { getStorageBatch: keys => this.queryStorageBatch(keys) },
            coldkey,
            netuids
        );
    }

    /** Read ownership and membership at one live block; never from the validators cache. */
    async canSetColdkeyIdentity(coldkey: string): Promise<boolean> {
        const { blockHash } = await this.getBlockInfo();
        return fetchColdkeyIdentityEligibility(
            {
                getStorageRaw: key => this.call('state_getStorage', [key, blockHash]),
                getStorageKeysPaged: (prefix, count, start) =>
                    this.call('state_getKeysPaged', [prefix, count, start ?? null, blockHash]),
                getStorageBatch: keys => this.queryStorageBatch(keys, blockHash),
            },
            coldkey
        );
    }

    /** A subnet's on-chain identity, or null when none is set. */
    async getSubnetIdentityV3(netuid: number): Promise<DecodedSubnetIdentity | null> {
        const raw: string | null = await this.call('state_getStorage', [
            subnetAdminKeys.subnetIdentitiesV3(netuid),
        ]);
        return raw ? decodeSubnetIdentityV3(raw) : null;
    }

    /** A coldkey's on-chain identity, or null when none is set. */
    async getColdkeyIdentityV2(coldkey: string): Promise<DecodedColdkeyIdentity | null> {
        const coldkeyBytes = decodeAddress(coldkey);
        const raw: string | null = await this.call('state_getStorage', [
            subnetAdminKeys.identitiesV2(coldkeyBytes),
        ]);
        return raw ? decodeChainIdentityV2(raw) : null;
    }

    /**
     * Get subnet info v2 using the runtime API
     * Returns a single SubnetInfo object for the specified netuid
     */
    async getSubnetsInfoV2(netuid: number): Promise<any | null> {
        try {
            const encodedNetuid = this.encodeU16(netuid);

            const resultHex = await this.call('state_call', [
                'SubnetInfoRuntimeApi_get_subnet_info_v2',
                encodedNetuid,
            ]);

            if (!resultHex) {
                console.warn('[SubtensorWS] No subnets info returned');
                return null;
            }

            return decodeSubnetInfoV2(resultHex);
        } catch (error) {
            logChainFailure('[SubtensorWS] Error fetching subnets info:', error);
            return null;
        }
    }

    /**
     * Fetch every subnet's dynamic metadata in one runtime API call.
     * V15 metadata supplies the live output type used to decode the SCALE result.
     */
    async getAllDynamicInfo(): Promise<SubnetMetadataSnapshot> {
        console.log(`[SubtensorWS] state_call ${SUBNET_METADATA_RUNTIME_METHOD}`);
        for (let attempt = 0; attempt < 2; attempt++) {
            const { generation, genesisHash, blockHash, runtimeBefore, identity } =
                await this.pinRuntimeRead();
            const [resolvedMetadataHex, resultHex] = await Promise.all([
                this.runtimeMetadata(identity, blockHash),
                this.call('state_call', [SUBNET_METADATA_RUNTIME_METHOD, '0x', blockHash]),
            ]);
            const runtimeAfter = await this.getRuntimeVersion(blockHash);
            if (
                !this.pinnedReadHolds(
                    generation,
                    genesisHash,
                    runtimeBefore.specVersion,
                    runtimeAfter.specVersion
                )
            ) {
                if (attempt === 0) continue;
                throw new Error('Subtensor runtime changed while loading V15 metadata');
            }
            if (typeof resolvedMetadataHex !== 'string' || !resolvedMetadataHex.startsWith('0x')) {
                throw new Error('Subtensor V15 metadata runtime API returned no data');
            }
            if (typeof resultHex !== 'string' || resultHex === '0x') {
                throw new Error('Subtensor bulk subnet metadata runtime API returned no data');
            }
            const decoded = decodeSubnetMetadataRuntimeResult(resolvedMetadataHex, resultHex);
            const runtimeAfterSave =
                generation === this.connectionGeneration && genesisHash === this.verifiedGenesisHash
                    ? await this.getRuntimeVersion()
                    : null;
            if (
                !this.pinnedReadHolds(
                    generation,
                    genesisHash,
                    runtimeBefore.specVersion,
                    runtimeAfterSave?.specVersion
                )
            ) {
                if (attempt === 0) continue;
                throw new Error('Subtensor runtime changed while loading V15 metadata');
            }
            return decoded;
        }
        throw new Error('Subtensor runtime changed while loading V15 metadata');
    }

    /**
     * One pinned runtime read: the connection as it is now, a block to pin every call to,
     * the runtime at that block, and the metadata identity those reads resolve under.
     */
    private async pinRuntimeRead(): Promise<{
        generation: number;
        genesisHash: string;
        blockHash: string;
        runtimeBefore: { specVersion: number; transactionVersion: number };
        identity: {
            genesisHash: string;
            specVersion: number;
            metadataVersion: 15;
            artifact: 'runtime-api-v15';
        };
    }> {
        await this.ensureConnected();
        const generation = this.connectionGeneration;
        const genesisHash = this.verifiedGenesisHash;
        if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
        const blockHash = await this.call('chain_getBlockHash', []);
        const runtimeBefore = await this.getRuntimeVersion(blockHash);
        return {
            generation,
            genesisHash,
            blockHash,
            runtimeBefore,
            identity: {
                genesisHash,
                specVersion: runtimeBefore.specVersion,
                metadataVersion: 15 as const,
                artifact: 'runtime-api-v15' as const,
            },
        };
    }

    /** Whether a pinned read is still of this connection, network and runtime. */
    private pinnedReadHolds(
        generation: number,
        genesisHash: string,
        specBefore: number,
        specAfter: number | undefined
    ): boolean {
        return (
            generation === this.connectionGeneration &&
            genesisHash === this.verifiedGenesisHash &&
            specAfter === specBefore
        );
    }

    /** Decode the minimal on-chain model needed by the direct swap picker. */
    async getSubnetTradeItems(): Promise<SubnetTradeItem[]> {
        for (let attempt = 0; attempt < 2; attempt++) {
            const { generation, genesisHash, blockHash, runtimeBefore, identity } =
                await this.pinRuntimeRead();
            const [resolvedMetadataHex, dynamicResultHex, pricesResultHex] = await Promise.all([
                this.runtimeMetadata(identity, blockHash),
                this.call('state_call', [SUBNET_METADATA_RUNTIME_METHOD, '0x', blockHash]),
                this.call('state_call', [SUBNET_PRICE_RUNTIME_METHOD, '0x', blockHash]),
            ]);
            const runtimeAfter = await this.getRuntimeVersion(blockHash);
            if (
                !this.pinnedReadHolds(
                    generation,
                    genesisHash,
                    runtimeBefore.specVersion,
                    runtimeAfter.specVersion
                )
            ) {
                if (attempt === 0) continue;
                throw new Error('Subtensor runtime changed while loading trade data');
            }
            if (
                typeof resolvedMetadataHex !== 'string' ||
                typeof dynamicResultHex !== 'string' ||
                typeof pricesResultHex !== 'string' ||
                dynamicResultHex === '0x' ||
                pricesResultHex === '0x'
            ) {
                throw new Error('Subtensor trade runtime API returned no data');
            }
            const decoded = decodeSubnetTradeRuntimeResults(
                resolvedMetadataHex,
                dynamicResultHex,
                pricesResultHex
            );
            const runtimeAfterSave =
                generation === this.connectionGeneration && genesisHash === this.verifiedGenesisHash
                    ? await this.getRuntimeVersion()
                    : null;
            if (
                !this.pinnedReadHolds(
                    generation,
                    genesisHash,
                    runtimeBefore.specVersion,
                    runtimeAfterSave?.specVersion
                )
            ) {
                if (attempt === 0) continue;
                throw new Error('Subtensor connection changed while loading trade data');
            }
            return decoded;
        }
        throw new Error('Subtensor runtime changed while loading trade data');
    }

    /**
     * Whether this runtime's metadata carries the named call. False on any failure:
     * a capability that cannot be proven must read as absent, never as present.
     */
    async hasChainCall(name: string): Promise<boolean> {
        try {
            return (await this.getCallIndices()).has(name);
        } catch {
            return false;
        }
    }

    /** Proves a custom endpoint against the metadata and runtime APIs the app uses. */
    async probeCustomRuntimeCapabilities(): Promise<CustomDirectCapabilities> {
        await this.ensureConnected();

        let callIndices = new Map<string, CallIndex>();
        let signingMetadata = false;
        try {
            callIndices = await this.getCallIndices();
            signingMetadata = true;
        } catch (error) {
            rethrowProbeTransportFailure(error);
            // The capability evaluator below fails closed with one stable compatibility error.
        }

        const hasCall = (name: string) => callIndices.has(name);
        const subtensorPallet = [...callIndices.keys()].some(name =>
            name.startsWith('SubtensorModule.')
        );
        const transferCall = hasCall('Balances.transfer_keep_alive');
        const stakeCalls = [
            'SubtensorModule.add_stake',
            'SubtensorModule.remove_stake',
            'SubtensorModule.add_stake_limit',
            'SubtensorModule.remove_stake_limit',
            'Utility.batch',
        ].every(hasCall);

        let subnetInfoRuntimeApi = false;
        try {
            await this.getAllDynamicInfo();
            subnetInfoRuntimeApi = true;
        } catch (error) {
            rethrowProbeTransportFailure(error);
            // A custom runtime without the current SubnetInfo API is not compatible.
        }

        let discoverRuntimeApis = false;
        try {
            const tradeItems = await this.getSubnetTradeItems();
            discoverRuntimeApis = Array.isArray(tradeItems);
        } catch (error) {
            rethrowProbeTransportFailure(error);
            // Discover is a required Custom surface and must prove its dynamic-info/price read.
        }

        let walletReadApis = false;
        try {
            await this.probeCustomWalletReadsStrict();
            walletReadApis = true;
        } catch (error) {
            rethrowProbeTransportFailure(error);
            // Fail closed instead of publishing believable zero balance or empty stake state.
        }

        let tradeRuntimeApis = false;
        if (stakeCalls && discoverRuntimeApis) {
            try {
                const encoded = this.encodeSwapParams(0, 0n);
                const [alphaForTao, taoForAlpha] = await Promise.all([
                    this.call('state_call', ['SwapRuntimeApi_sim_swap_alpha_for_tao', encoded]),
                    this.call('state_call', ['SwapRuntimeApi_sim_swap_tao_for_alpha', encoded]),
                ]);
                tradeRuntimeApis =
                    typeof alphaForTao === 'string' &&
                    alphaForTao !== '0x' &&
                    typeof taoForAlpha === 'string' &&
                    taoForAlpha !== '0x';
            } catch (error) {
                rethrowProbeTransportFailure(error);
                tradeRuntimeApis = false;
            }
        }

        // Optional for a custom node: without it the node is still usable, signing through a
        // proxy or a multisig is not.
        let proxyFilterRuntimeApi = false;
        try {
            const version = await this.call('state_getRuntimeVersion', []);
            proxyFilterRuntimeApi =
                Array.isArray(version?.apis) && runtimeHasProxyFilters(version.apis);
        } catch {
            // Optional surface: a failure here (transport included) must not outweigh the
            // required reads above — the node stays usable without proxy/multisig signing.
            proxyFilterRuntimeApi = false;
        }

        return deriveCustomDirectCapabilities({
            signingMetadata,
            subtensorPallet,
            subnetInfoRuntimeApi,
            discoverRuntimeApis,
            walletReadApis,
            transferCall,
            stakeCalls,
            tradeRuntimeApis,
            proxyFilterRuntimeApi,
        });
    }

    /**
     * Simulates a swap of alpha for tao
     * @param netuid Subnet ID
     * @param alphaRao Amount of alpha to swap, in rao
     * @returns Amount of tao received, in rao — exact: a u64, never a JS number
     */
    async simSwapAlphaForTao(netuid: number, alphaRao: bigint): Promise<bigint> {
        try {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
                await this.connect();
            }

            const encodedParams = this.encodeSwapParams(netuid, alphaRao);
            const resultHex = await this.call('state_call', [
                'SwapRuntimeApi_sim_swap_alpha_for_tao',
                encodedParams,
            ]);

            if (!resultHex) return 0n;

            const bytes = hexToU8a(resultHex);
            const decoded = this.registry.createType(
                '{"taoAmount": "u64", "alphaAmount": "u64", "taoFee": "u64", "alphaFee": "u64"}',
                bytes
            );
            return swapSimAmountRao(decoded, 'taoAmount');
        } catch (error) {
            logChainFailure('[SubtensorWS] Error simulating swap alpha for tao:', error);
            // Fail closed: a zero here would read as a real quote of nothing and let the
            // form offer a trade it has no simulation for.
            throw error;
        }
    }

    /**
     * Simulates a swap of tao for alpha
     * @param netuid Subnet ID
     * @param taoRao Amount of tao to swap, in rao
     * @returns Amount of alpha received, in rao — exact: a u64, never a JS number
     */
    /** The pool's fee on a TAO buy of this size, in rao: what a buy must clear above the minimum. */
    async simSwapTaoFeeRao(netuid: number, taoRao: bigint): Promise<bigint> {
        return this.simTaoForAlpha(netuid, taoRao, 'taoFee');
    }

    async simSwapTaoForAlpha(netuid: number, taoRao: bigint): Promise<bigint> {
        return this.simTaoForAlpha(netuid, taoRao, 'alphaAmount');
    }

    private async simTaoForAlpha(
        netuid: number,
        taoRao: bigint,
        field: 'alphaAmount' | 'taoFee'
    ): Promise<bigint> {
        try {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
                await this.connect();
            }

            const encodedParams = this.encodeSwapParams(netuid, taoRao);
            const resultHex = await this.call('state_call', [
                'SwapRuntimeApi_sim_swap_tao_for_alpha',
                encodedParams,
            ]);

            if (!resultHex) return 0n;

            const bytes = hexToU8a(resultHex);
            const decoded = this.registry.createType(
                '{"taoAmount": "u64", "alphaAmount": "u64", "taoFee": "u64", "alphaFee": "u64"}',
                bytes
            );
            return swapSimAmountRao(decoded, field);
        } catch (error) {
            logChainFailure('[SubtensorWS] Error simulating swap tao for alpha:', error);
            // Fail closed, as above.
            throw error;
        }
    }

    /**
     * Builds the stake call as a structured method object, not hex-encoded call data
     * @param params Staking parameters
     * @returns TransactionMethod object for a transaction payload
     */
    buildStakeMethod(params: {
        hotkey: string;
        netuid: number;
        amount: string;
        limitPrice?: string | number | null;
        allowPartial?: boolean;
    }): TransactionMethod {
        const hotkeyBytes = decodeAddress(params.hotkey);
        const hotkeyHex = u8aToHex(hotkeyBytes);

        // Convert limitPrice to integer string (handles numbers, strings, floats, scientific notation)
        const limitPrice = Math.floor(Number(params.limitPrice ?? 0)).toString();

        // For Root subnet (netuid 0): use add_stake
        if (params.netuid === 0) {
            return {
                callName: 'add_stake',
                args: {
                    hotkey: hotkeyHex,
                    netuid: params.netuid.toString(),
                    amount_staked: params.amount,
                },
                moduleName: 'SubtensorModule',
            };
        }

        // For other subnets: use add_stake_limit
        const method = {
            callName: 'add_stake_limit',
            args: {
                hotkey: hotkeyHex,
                netuid: params.netuid.toString(),
                amount_staked: params.amount,
                limit_price: limitPrice,
                allow_partial: params.allowPartial ?? false,
            },
            moduleName: 'SubtensorModule',
        };
        return method;
    }

    /**
     * Builds the unstake call as a structured method object, not hex-encoded call data
     * @param params Unstaking parameters
     * @returns TransactionMethod object for a transaction payload
     */
    buildUnstakeMethod(params: {
        hotkey: string;
        netuid: number;
        amount: string;
        limitPrice?: string | number | null;
        allowPartial?: boolean;
    }): TransactionMethod {
        const hotkeyBytes = decodeAddress(params.hotkey);
        const hotkeyHex = u8aToHex(hotkeyBytes);

        const limitPrice = Math.floor(Number(params.limitPrice ?? 0)).toString();

        // For Root subnet (netuid 0): use remove_stake
        if (params.netuid === 0) {
            return {
                callName: 'remove_stake',
                args: {
                    hotkey: hotkeyHex,
                    netuid: params.netuid.toString(),
                    amount_unstaked: params.amount,
                },
                moduleName: 'SubtensorModule',
            };
        }

        // For other subnets: use remove_stake_limit
        return {
            callName: 'remove_stake_limit',
            args: {
                hotkey: hotkeyHex,
                netuid: params.netuid.toString(),
                amount_unstaked: params.amount,
                limit_price: limitPrice,
                allow_partial: params.allowPartial ?? false,
            },
            moduleName: 'SubtensorModule',
        };
    }

    /**
     * Moves stake between two subnets on the same validator.
     * Carries a limit price, so this is the protected way to change subnet exposure.
     */
    buildSwapStakeLimitMethod(params: {
        hotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amount: string;
        limitPrice?: string | number | null;
        allowPartial?: boolean;
    }): TransactionMethod {
        return {
            callName: 'swap_stake_limit',
            args: {
                hotkey: u8aToHex(decodeAddress(params.hotkey)),
                origin_netuid: params.originNetuid.toString(),
                destination_netuid: params.destinationNetuid.toString(),
                alpha_amount: params.amount,
                limit_price: Math.floor(Number(params.limitPrice ?? 0)).toString(),
                allow_partial: params.allowPartial ?? false,
            },
            moduleName: 'SubtensorModule',
        };
    }

    /**
     * Moves stake to a different validator across subnets, guarded: `limit_price` is the
     * minimum destination-alpha per origin-alpha ratio (×1e9), the same guard
     * `swap_stake_limit` takes. Only runtimes carrying call 149 know it — probe with
     * `hasChainCall` before planning a trade on it.
     */
    buildMoveStakeLimitMethod(params: {
        originHotkey: string;
        destinationHotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amount: string;
        limitPrice?: string | number | null;
        allowPartial?: boolean;
    }): TransactionMethod {
        return {
            callName: 'move_stake_limit',
            args: {
                origin_hotkey: u8aToHex(decodeAddress(params.originHotkey)),
                destination_hotkey: u8aToHex(decodeAddress(params.destinationHotkey)),
                origin_netuid: params.originNetuid.toString(),
                destination_netuid: params.destinationNetuid.toString(),
                alpha_amount: params.amount,
                limit_price: Math.floor(Number(params.limitPrice ?? 0)).toString(),
                allow_partial: params.allowPartial ?? false,
            },
            moduleName: 'SubtensorModule',
        };
    }

    /**
     * Moves stake to a different validator, optionally across subnets.
     * The runtime offers no limit price here, so the caller must warn that the trade
     * executes with no price protection.
     */
    buildMoveStakeMethod(params: {
        originHotkey: string;
        destinationHotkey: string;
        originNetuid: number;
        destinationNetuid: number;
        amount: string;
    }): TransactionMethod {
        return {
            callName: 'move_stake',
            args: {
                origin_hotkey: u8aToHex(decodeAddress(params.originHotkey)),
                destination_hotkey: u8aToHex(decodeAddress(params.destinationHotkey)),
                origin_netuid: params.originNetuid.toString(),
                destination_netuid: params.destinationNetuid.toString(),
                alpha_amount: params.amount,
            },
            moduleName: 'SubtensorModule',
        };
    }

    /**
     * Exits a position completely. The chain reads the balance itself, so no amount is
     * sent and nothing is left behind — which an amount computed on the client cannot
     * guarantee. `limit_price` is an Option in the runtime: omit it for no guard.
     */
    buildRemoveStakeFullLimitMethod(params: {
        hotkey: string;
        netuid: number;
        limitPrice?: string | number | null;
    }): TransactionMethod {
        const limitPrice =
            params.limitPrice === null ||
            params.limitPrice === undefined ||
            params.limitPrice === ''
                ? undefined
                : Math.floor(Number(params.limitPrice)).toString();
        return {
            callName: 'remove_stake_full_limit',
            args: {
                hotkey: u8aToHex(decodeAddress(params.hotkey)),
                netuid: params.netuid.toString(),
                ...(limitPrice === undefined ? {} : { limit_price: limitPrice }),
            },
            moduleName: 'SubtensorModule',
        };
    }

    buildBatchAllMethod(calls: TransactionMethod[]): TransactionMethod {
        return {
            callName: 'batch_all',
            args: {
                calls,
            },
            moduleName: 'Utility',
        };
    }

    /**
     * Builds a Balances.transfer_keep_alive call method object.
     * Uses transfer_keep_alive (not transfer_allow_death) to prevent
     * accidentally reaping the sender's account.
     * @param params.dest SS58 destination address
     * @param params.amount Amount in RAO (1 TAO = 1e9 RAO) as bigint
     */
    buildTransferMethod(params: { dest: string; amount: bigint }): TransactionMethod {
        const destBytes = decodeAddress(params.dest);
        const destHex = u8aToHex(destBytes);
        return {
            moduleName: 'Balances',
            callName: 'transfer_keep_alive',
            args: { dest: destHex, value: params.amount.toString() },
        };
    }

    /**
     * Fetches runtime version from chain
     */
    async getRuntimeVersion(
        at?: string
    ): Promise<{ specVersion: number; transactionVersion: number; specName: string }> {
        const result = await this.call('state_getRuntimeVersion', at ? [at] : []);
        return {
            specName: result.specName,
            specVersion: result.specVersion,
            transactionVersion: result.transactionVersion,
        };
    }

    /**
     * Fetches current block hash and number
     */
    async getBlockInfo(): Promise<{ blockHash: string; blockNumber: number }> {
        // One read: the best header, its hash computed here. Never the hash and the
        // header of two reads at once — they may be two heads, and the era would be anchored
        // to a block whose number is not its own.
        const header = await this.call('chain_getHeader', []);
        const blockNumber = parseInt(header?.number, 16);
        if (!Number.isSafeInteger(blockNumber)) throw new Error('Could not read the block height');
        let blockHash: string;
        try {
            blockHash = this.registry.createType('Header', header).hash.toHex();
        } catch {
            // A header this build cannot hash: its own hash, asked by its number.
            const asked = await this.call('chain_getBlockHash', [header.number]);
            if (typeof asked !== 'string') throw new Error('Could not read the block hash');
            blockHash = asked;
        }
        return { blockHash, blockNumber };
    }

    /**
     * The call an open multisig operation holds, from the extrinsic its timepoint names
     * (`openingCallOf`): taken only when its bytes hash to `callHash`. Null when this node no
     * longer serves that block's body — another node (the historical one) may.
     */
    async readOpeningCall(
        timepoint: { readonly height: number; readonly index: number },
        callHash: string
    ): Promise<OpeningCall | null> {
        const { specVersion } = await this.readRuntime();
        await this.ensureMetadataLoaded(specVersion);
        const blockHash = await this.call('chain_getBlockHash', [this.toHex(timepoint.height)]);
        if (typeof blockHash !== 'string') return null;
        const block = await this.call('chain_getBlock', [blockHash]);
        const extrinsics: unknown[] | null = Array.isArray(block?.block?.extrinsics)
            ? block.block.extrinsics
            : null;
        const extrinsic = extrinsics?.[timepoint.index];
        if (typeof extrinsic !== 'string') return null;
        // Read with its block's own runtime: a block from before an upgrade misreads under the
        // live types. A node that has pruned the block's state cannot say which runtime it ran;
        // the live types are tried then, and a miss is left to the node that keeps history.
        const registry = await this.registryAtBlock(blockHash).catch(() => this.registry);
        try {
            const method = registry.createType('Extrinsic', extrinsic).method.toHex();
            return openingCallOf(callNodeOf(registry, method), callHash);
        } catch {
            // Bytes this runtime's types do not read: the hash gate would refuse them anyway.
            return { status: 'not-found' };
        }
    }

    /** The number of the block a hash names; null when the chain does not know the hash. */
    async getBlockNumberForHash(blockHash: string): Promise<number | null> {
        // The finalized head just pushed names its own number.
        const head = this.latestFinalized();
        if (head && head.hash.toLowerCase() === blockHash.toLowerCase()) return head.number;
        const read = async () => {
            const header = await this.call('chain_getHeader', [blockHash]);
            if (!header || typeof header.number !== 'string') return null;
            const number = parseInt(header.number, 16);
            return Number.isFinite(number) ? number : null;
        };
        // A block's number never changes: kept with what was read at that block.
        const genesis = this.getVerifiedGenesisHash();
        if (!genesis) return read();
        return this.blockReadsFor(genesis, blockHash).remember(
            'number',
            read,
            number => number !== null
        );
    }

    /**
     * Fetches account nonce
     */
    async getAccountNonce(address: string): Promise<number> {
        const result = await this.call('system_accountNextIndex', [address]);
        return result;
    }

    /**
     * Loads and validates chain metadata before making it available to signing or SCALE decoding.
     * The custom no-op definitions are registered only after metadata proves they are Null/Null.
     */
    private ensureMetadataLoaded(expectedSpecVersion?: number): Promise<RuntimeMetadataSnapshot> {
        return this.enqueueMetadataWork(() => this.ensureMetadataLoadedNow(expectedSpecVersion));
    }

    private enqueueMetadataWork<T>(work: () => Promise<T>): Promise<T> {
        const run = this.metadataLoadQueue.then(work);
        this.metadataLoadQueue = run.catch(() => undefined);
        return run;
    }

    /**
     * Starts preparing this network's signing metadata from disk the moment the app opens,
     * while the socket is still connecting: read, digest-checked and decoded into the staged
     * slot, never into the registry. Once per client; known networks only — a custom
     * endpoint's metadata lives in memory, and there is nothing on disk to prepare.
     */
    prewarmMetadata(): void {
        if (this.prewarmStarted) return;
        this.prewarmStarted = true;
        const genesisHash = this.expectedGenesisHash;
        if (this.retired || this.metadataPersistence !== 'persistent' || !genesisHash) return;
        void this.enqueueMetadataWork(async () => {
            if (this.cachedMetadata || this.stagedMetadata) return;
            const latest = await subtensorMetadataCache.loadLatest(genesisHash, 'signing-v14');
            if (!latest || this.cachedMetadata || this.stagedMetadata) return;
            const metadata = this.registry.createType('Metadata', latest.hex);
            if (metadata.version !== 14) return;
            const signedExtensions = validateSubtensorSignedExtensionMetadata(
                extractSubtensorSignedExtensionMetadata(metadata)
            );
            if (this.cachedMetadata || this.stagedMetadata) return;
            this.stagedMetadata = {
                genesisHash,
                snapshot: {
                    metadata,
                    metadataBytes: hexToU8a(latest.hex),
                    signedExtensions,
                    specVersion: latest.identity.specVersion,
                },
            };
        }).catch(() => undefined);
    }

    private async ensureMetadataLoadedNow(
        expectedSpecVersion?: number
    ): Promise<RuntimeMetadataSnapshot> {
        // A spec just read from the node, its metadata already loaded: nothing to ask again.
        if (
            expectedSpecVersion !== undefined &&
            this.cachedMetadata?.specVersion === expectedSpecVersion
        ) {
            return this.cachedMetadata;
        }
        for (let attempt = 0; attempt < 2; attempt++) {
            const runtimeBefore = await this.getRuntimeVersion();
            const specVersion = expectedSpecVersion ?? runtimeBefore.specVersion;
            if (runtimeBefore.specVersion !== specVersion) {
                if (attempt === 0) continue;
                throw new Error('Subtensor runtime changed while loading metadata');
            }
            if (this.cachedMetadata?.specVersion === specVersion) return this.cachedMetadata;
            // Another runtime than the last one loaded — whatever was dropped in between (a
            // reconnect clears the cache): the chain upgraded under this client.
            if (this.cachedMetadata || this.callIndicesCache) this.invalidateRuntimeCaches();
            this.noteRuntime(specVersion);

            const generation = this.runtimeCacheGeneration;
            const connectionGeneration = this.connectionGeneration;
            const genesisHash = this.verifiedGenesisHash;
            if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
            const identity = {
                genesisHash,
                specVersion,
                metadataVersion: 14 as const,
                artifact: 'signing-v14' as const,
            };
            // Staged metadata is used only for the very genesis this connection verified and
            // the specVersion the node just reported; anything else is dropped and loaded.
            const staged = this.stagedMetadata;
            this.stagedMetadata = null;
            let snapshot: RuntimeMetadataSnapshot;
            if (
                staged &&
                staged.genesisHash === genesisHash &&
                staged.snapshot.specVersion === specVersion
            ) {
                snapshot = staged.snapshot;
            } else {
                // The pinned block says what the bytes are: metadata read with no block
                // could come from an upgrade landing mid-load, and the shared load would
                // file the next runtime's bytes under this runtime's key.
                const pinHash: string = await this.call('chain_getBlockHash', []);
                const pinned = await this.getRuntimeVersion(pinHash);
                if (pinned.specVersion !== specVersion) {
                    if (attempt === 0) continue;
                    throw new Error('Subtensor runtime changed while loading metadata');
                }
                const resolvedMetadataHex = await this.runtimeMetadata(identity, pinHash);
                const metadata = this.registry.createType('Metadata', resolvedMetadataHex);
                if (metadata.version !== 14) {
                    throw new Error(
                        `Expected Subtensor signing metadata V14, received V${metadata.version}`
                    );
                }
                const signedExtensions = validateSubtensorSignedExtensionMetadata(
                    extractSubtensorSignedExtensionMetadata(metadata)
                );
                snapshot = {
                    metadata,
                    metadataBytes: hexToU8a(resolvedMetadataHex),
                    signedExtensions,
                    specVersion,
                };
            }
            const runtimeAfterMetadata = await this.getRuntimeVersion();
            if (
                runtimeAfterMetadata.specVersion !== specVersion ||
                generation !== this.runtimeCacheGeneration ||
                connectionGeneration !== this.connectionGeneration ||
                genesisHash !== this.verifiedGenesisHash
            ) {
                this.invalidateRuntimeCaches();
                if (attempt === 0) continue;
                throw new Error('Subtensor runtime changed while loading metadata');
            }

            this.registry.setMetadata(
                snapshot.metadata,
                snapshot.signedExtensions,
                SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
            );
            this.cachedMetadata = snapshot;
            this.cachedMetadataGenesisHash = genesisHash;
            return snapshot;
        }
        throw new Error('Subtensor runtime changed while loading metadata');
    }

    private getSystemEventsStorageKey(): string {
        const key = u8aConcat(xxhashAsU8a('System', 128), xxhashAsU8a('Events', 128));
        return u8aToHex(key);
    }

    private async getSubtensorPalletIndex(): Promise<number> {
        const idx = await this.getCallIndices();
        const stake =
            idx.get('SubtensorModule.add_stake_limit') ??
            idx.get('SubtensorModule.remove_stake_limit') ??
            idx.get('SubtensorModule.add_stake');
        if (!stake) {
            throw new Error('SubtensorModule pallet index is unavailable in verified metadata');
        }
        return stake.palletIndex;
    }

    /**
     * One extrinsic's events in its block, decoded by the verified metadata. Throws when
     * they cannot be read: the extrinsic is in the block, so "could not read" is a fact
     * about us — never evidence that it failed.
     */
    private async readExtrinsicEventRecords(
        blockHash: string,
        extrinsicIndex: number
    ): Promise<EventRecord[]> {
        // Read with the block's own runtime: a verdict from before an upgrade misreads under
        // the live types.
        const registry = await this.registryAtBlock(blockHash);
        const storageKey = this.getSystemEventsStorageKey();
        const eventsHex = await this.call('state_getStorage', [storageKey, blockHash]);
        if (!eventsHex) throw new Error('The block carries no events the node would return');
        const events = registry.createType('Vec<EventRecord>', eventsHex);
        const records: EventRecord[] = [];
        for (let i = 0; i < events.length; i++) {
            const record = events[i] as unknown as EventRecord;
            if (!record.phase.isApplyExtrinsic) continue;
            if (record.phase.asApplyExtrinsic.toNumber() !== extrinsicIndex) continue;
            records.push(record);
        }
        return records;
    }

    /** The types of runtimes before the live one, by network and spec: a runtime never changes. */
    private readonly pastRuntimeRegistries = new Map<string, Promise<TypeRegistry>>();
    private readonly pastStorageCodecs = new Map<string, Promise<SubtensorStorageCodec>>();
    /** Past runtimes' metadata: the shared loader's transient memory (see `runtimeMetadata`). */
    private readonly pastRuntimeMetadataLoads = new Map<string, Promise<string>>();

    /**
     * The types a block's own runtime reads it with: the loaded ones when it runs the live
     * runtime, else its runtime's metadata, read at that block — never the head's, which would
     * misread a block from before an upgrade.
     */
    private async registryAtBlock(blockHash: string): Promise<TypeRegistry> {
        const [{ specVersion }, loaded] = await Promise.all([
            this.runtimeAtBlock(blockHash),
            this.ensureMetadataLoaded(),
        ]);
        if (loaded.specVersion === specVersion) return this.registry;
        return this.pastRuntime(this.pastRuntimeRegistries, specVersion, blockHash, async hex => {
            const registry = new TypeRegistry();
            registry.setMetadata(
                registry.createType('Metadata', hex),
                undefined,
                SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
            );
            return registry;
        });
    }

    /**
     * The storage codec a block's own runtime reads its state with, as `registryAtBlock` gives
     * its types: the live one when it runs the live runtime, else built from its metadata.
     */
    private async storageCodecAtBlock(blockHash: string): Promise<SubtensorStorageCodec> {
        const [{ specVersion }, loaded] = await Promise.all([
            this.runtimeAtBlock(blockHash),
            this.ensureMetadataLoaded(),
        ]);
        if (loaded.specVersion === specVersion) return this.getStorageCodec(specVersion);
        return this.pastRuntime(this.pastStorageCodecs, specVersion, blockHash, async hex =>
            createSubtensorStorageCodec(hexToU8a(hex))
        );
    }

    /**
     * What a past runtime's metadata builds, kept per runtime: its metadata read once, at a block
     * that ran it, and shared by everything built from it.
     */
    private pastRuntime<T>(
        cache: Map<string, Promise<T>>,
        specVersion: number,
        blockHash: string,
        build: (metadataHex: string) => Promise<T>
    ): Promise<T> {
        const genesis = this.getVerifiedGenesisHash();
        if (!genesis) throw new Error('Subtensor chain identity is not verified');
        const key = `${genesis.toLowerCase()}:${specVersion}`;
        const known = cache.get(key);
        if (known) return known;
        const metadata = this.runtimeMetadata(
            {
                genesisHash: genesis.toLowerCase(),
                specVersion,
                metadataVersion: 14,
                artifact: 'signing-v14',
            },
            blockHash,
            { transient: true }
        );
        const built = metadata.then(build);
        built.catch(() => cache.delete(key));
        keepFew(cache, key, built);
        return built;
    }

    /**
     * One storage item's value at a block, decoded by that block's own runtime, as its events are
     * (`getBlockEvents`). Throws when the node no longer holds the block's state.
     */
    async readStorageAtBlock(
        blockHash: string,
        pallet: string,
        item: string,
        ...args: unknown[]
    ): Promise<unknown> {
        await this.ensureConnected();
        const codec = await this.storageCodecAtBlock(blockHash);
        const value = await this.call('state_getStorage', [
            codec.key(pallet, item, ...args),
            blockHash,
        ]);
        return codec.value(pallet, item, typeof value === 'string' ? value : null);
    }

    /** A call as the live runtime's types read it, each call it carries with its own bytes. */
    async callTreeOf(callHex: string): Promise<CallNode> {
        await this.ensureMetadataLoaded();
        return callNodeOf(this.registry, callHex);
    }

    /**
     * The call of one extrinsic in a block, read by that block's own runtime. Null when the node
     * returns no extrinsic at that index.
     */
    async extrinsicCallTreeAt(blockHash: string, extrinsicIndex: number): Promise<CallNode | null> {
        await this.ensureConnected();
        const block = await this.call('chain_getBlock', [blockHash]);
        const extrinsic = Array.isArray(block?.block?.extrinsics)
            ? block.block.extrinsics[extrinsicIndex]
            : undefined;
        if (typeof extrinsic !== 'string') return null;
        const registry = await this.registryAtBlock(blockHash);
        return callNodeOf(registry, registry.createType('Extrinsic', extrinsic).method.toHex());
    }

    /** The hash of the block at `height`, or null when the node does not know it. */
    async getBlockHashAt(height: number): Promise<string | null> {
        const hash = await this.call('chain_getBlockHash', [this.toHex(height)]);
        return typeof hash === 'string' && /^0x[0-9a-f]{64}$/i.test(hash) ? hash : null;
    }

    /**
     * Every extrinsic's events in a block, with the index of the extrinsic that emitted each:
     * what a capture looks through for an event no transaction of ours names. Throws when the
     * node will not return them.
     */
    async getBlockEvents(
        blockHash: string
    ): Promise<{ readonly extrinsicIndex: number; readonly event: ExtrinsicEvent }[]> {
        await this.ensureConnected();
        const registry = await this.registryAtBlock(blockHash);
        const eventsHex = await this.call('state_getStorage', [
            this.getSystemEventsStorageKey(),
            blockHash,
        ]);
        if (!eventsHex) throw new Error('The block carries no events the node would return');
        const events = registry.createType('Vec<EventRecord>', eventsHex);
        const out: { extrinsicIndex: number; event: ExtrinsicEvent }[] = [];
        for (let i = 0; i < events.length; i++) {
            const record = events[i] as unknown as EventRecord;
            if (!record.phase.isApplyExtrinsic) continue;
            out.push({
                extrinsicIndex: record.phase.asApplyExtrinsic.toNumber(),
                event: {
                    section: record.event.section.toString(),
                    method: record.event.method.toString(),
                    data: Array.from(record.event.data, field => field.toString()),
                },
            });
        }
        return out;
    }

    /** What an included extrinsic emitted, for reading its result (see `InclusionReceipt`). */
    async getExtrinsicEvents(receipt: InclusionReceipt): Promise<ExtrinsicEvent[]> {
        await this.ensureConnected();
        const records = await this.readExtrinsicEventRecords(
            receipt.blockHash,
            receipt.extrinsicIndex
        );
        return records.map(record => ({
            section: record.event.section.toString(),
            method: record.event.method.toString(),
            data: Array.from(record.event.data, field => field.toString()),
        }));
    }

    /**
     * How an included extrinsic dispatched. Throws when its events cannot be read or carry
     * no verdict: it landed, so its nonce is spent, and only the chain's own event may say
     * it failed — a read we could not finish says nothing at all.
     *
     * A routed signature's verdict is the call its route carried (`readRoutedDispatch`): its
     * wrappers succeed as an extrinsic while reporting that call in their own events. Read only
     * when the route's layers are given, so every other extrinsic keeps the verdict it has
     * always had.
     */
    private async getDispatchOutcomeForExtrinsic(
        blockHash: string,
        extrinsicIndex: number,
        route?: readonly RouteLayer[]
    ): Promise<ExtrinsicDispatchResult> {
        const records = await this.readExtrinsicEventRecords(blockHash, extrinsicIndex);
        const palletIndex = await this.getSubtensorPalletIndex();
        let routedEffect: RoutedEffect | undefined;
        if (route && records.some(record => this.isExtrinsicSuccess(record))) {
            const routed = readRoutedDispatch(records, route);
            if (!routed) {
                throw new Error(
                    'The block holds the transaction but not the events its route leaves'
                );
            }
            if (!routed.ran) {
                const { message, errorName } = formatDispatchErrorForUser(
                    routed.error,
                    palletIndex
                );
                return { status: 'included', dispatchSuccess: false, message, errorName };
            }
            routedEffect = routed.effect;
        }
        for (const record of records) {
            const section = record.event.section.toString();
            const method = record.event.method.toString();
            if (section === 'system' && method === 'ExtrinsicSuccess') {
                return routedEffect
                    ? { status: 'included', dispatchSuccess: true, routedEffect }
                    : { status: 'included', dispatchSuccess: true };
            }
            if (section === 'system' && method === 'ExtrinsicFailed') {
                const dispatchError = record.event.data[0] as unknown as DispatchError;
                const { message, errorName } = formatDispatchErrorForUser(
                    dispatchError,
                    palletIndex
                );
                return { status: 'included', dispatchSuccess: false, message, errorName };
            }
        }
        throw new Error('The block holds the transaction but no verdict for it');
    }

    private isExtrinsicSuccess(record: EventRecord): boolean {
        return (
            record.event.section.toString() === 'system' &&
            record.event.method.toString() === 'ExtrinsicSuccess'
        );
    }

    /**
     * Fetches and caches call indices from runtime metadata.
     * Looks up pallet and call indices by name to avoid hardcoded values.
     * Metadata failures are intentionally fail-closed.
     */
    private async getCallIndices(): Promise<Map<string, CallIndex>> {
        const { specVersion } = await this.getRuntimeVersion();
        if (this.callIndicesCache?.specVersion === specVersion) {
            return this.callIndicesCache.indices;
        }
        if (
            this.callIndicesCache ||
            (this.cachedMetadata && this.cachedMetadata.specVersion !== specVersion)
        ) {
            this.invalidateRuntimeCaches();
        }

        const { metadata } = await this.ensureMetadataLoaded(specVersion);
        const pallets = metadata.asLatest.pallets;
        const callIndices = new Map<string, CallIndex>();

        const subtensorPallet = pallets.find(p => p.name.toString() === 'SubtensorModule');
        if (!subtensorPallet || subtensorPallet.calls.isNone) {
            throw new Error('SubtensorModule pallet not found in metadata');
        }
        const palletIndex = subtensorPallet.index.toNumber();
        const callsTypeId = subtensorPallet.calls.unwrap().type.toNumber();
        const callType = metadata.asLatest.lookup.getSiType(callsTypeId);
        if (callType.def.isVariant) {
            callType.def.asVariant.variants.forEach(variant => {
                callIndices.set(`SubtensorModule.${variant.name.toString()}`, {
                    palletIndex,
                    callIndex: variant.index.toNumber(),
                });
            });
        }

        const balancesPallet = pallets.find(p => p.name.toString() === 'Balances');
        if (balancesPallet && balancesPallet.calls.isSome) {
            const balancesPalletIndex = balancesPallet.index.toNumber();
            const balancesCallsTypeId = balancesPallet.calls.unwrap().type.toNumber();
            const balancesCallType = metadata.asLatest.lookup.getSiType(balancesCallsTypeId);
            if (balancesCallType.def.isVariant) {
                balancesCallType.def.asVariant.variants.forEach(variant => {
                    callIndices.set(`Balances.${variant.name.toString()}`, {
                        palletIndex: balancesPalletIndex,
                        callIndex: variant.index.toNumber(),
                    });
                });
            }
        }

        const utilityPallet = pallets.find(p => p.name.toString() === 'Utility');
        if (utilityPallet && utilityPallet.calls.isSome) {
            const utilityPalletIndex = utilityPallet.index.toNumber();
            const utilityCallsTypeId = utilityPallet.calls.unwrap().type.toNumber();
            const utilityCallType = metadata.asLatest.lookup.getSiType(utilityCallsTypeId);
            if (utilityCallType.def.isVariant) {
                utilityCallType.def.asVariant.variants.forEach(variant => {
                    callIndices.set(`Utility.${variant.name.toString()}`, {
                        palletIndex: utilityPalletIndex,
                        callIndex: variant.index.toNumber(),
                    });
                });
            }
        }

        this.callIndicesCache = { indices: callIndices, specVersion };
        console.log(
            '[SubtensorWS] Call indices (length: ' +
                callIndices.size +
                `) cached successfully for specVersion ${specVersion}`
        );
        return callIndices;
    }

    /**
     * Encodes a method call as hex call data.
     * Format: [pallet_index, call_index, ...SCALE_encoded_args].
     * Indices, argument order and argument types all come from runtime metadata,
     * so any call the runtime exposes is encodable, nested batch calls included.
     */
    async encodeCallAsHex(method: TransactionMethod, specVersion?: number): Promise<string> {
        const encoder = await this.getCallEncoder(specVersion);
        return u8aToHex(encoder.encodeCall(method));
    }

    /**
     * Builds (and caches per runtime specVersion) the metadata-driven call encoder: of
     * `verified`, a spec just read from the node (the payload builder's runtime before), else of
     * the runtime the node runs now, asked of it — never a hint. Metadata failures are
     * fail-closed.
     */
    private async getCallEncoder(verified?: number): Promise<SubtensorCallEncoder> {
        const specVersion = verified ?? (await this.getRuntimeVersion()).specVersion;
        if (this.callEncoderCache?.specVersion === specVersion) {
            return this.callEncoderCache.encoder;
        }
        const snapshot = await this.ensureMetadataLoaded(specVersion);
        const encoder = createSubtensorCallEncoder(snapshot.metadataBytes);
        this.callEncoderCache = { encoder, specVersion };
        return encoder;
    }

    /**
     * Reads call data someone else built — a site asking to sign — against this chain's own
     * metadata, never metadata the site supplies.
     */
    async decodeCallHex(callData: string, specVersion?: number): Promise<CallDecodeResult> {
        return (await this.callDecoderFor(specVersion)).decodeCall(callData);
    }

    /** The same call read by type, for rules that reason about it (a site's call). */
    async readCallHex(callData: string, specVersion?: number): Promise<CallReadResult> {
        return (await this.callDecoderFor(specVersion)).readCall(callData);
    }

    /**
     * A decoder for reading a call: of `specVersion` when the caller has just verified it (a
     * site's payload spec, a pinned reader's), else of the runtime the node runs now, asked of
     * it — never a hint: the site sheet signs a site's bytes as they are, and the call read on
     * screen is its only guard. The route codec's decoder serves when it is of that
     * runtime, so the same metadata is not read into a second one.
     */
    private async callDecoderFor(verified?: number) {
        const specVersion = verified ?? (await this.getRuntimeVersion()).specVersion;
        const route = this.routeCodecCache;
        if (
            route?.specVersion === specVersion &&
            route.genesisHash === this.getVerifiedGenesisHash()?.toLowerCase()
        ) {
            return route.decoder;
        }
        if (this.callDecoderCache?.specVersion !== specVersion) {
            const snapshot = await this.ensureMetadataLoaded(specVersion);
            this.callDecoderCache = {
                decoder: createSubtensorCallDecoder(snapshot.metadataBytes),
                specVersion,
            };
        }
        return this.callDecoderCache.decoder;
    }

    /**
     * Holds a transaction someone else built to the live chain: this chain's genesis, the
     * runtime it runs now, a checkpoint block that is canonical and where the era says it is,
     * and a mortality window that has not run out. Throws with words a person can act on.
     *
     * The same checkpoint rules as `assertLedgerPayloadCurrent`, without its device state.
     */
    async checkExternalPayloadCurrent(
        payload: TransactionPayload
    ): Promise<ExternalPayloadStanding> {
        await this.ensureConnected();
        const genesis = this.verifiedGenesisHash;
        if (!genesis || payload.genesisHash.toLowerCase() !== genesis.toLowerCase()) {
            throw new Error('This transaction is for a different network.');
        }
        const era = this.registry.createType('ExtrinsicEra', payload.era);
        if (!era.isMortalEra) throw new Error('Transactions that never expire are not signed.');
        const reviewedBlock = Number(BigInt(payload.blockNumber));
        const birth = era.asMortalEra.birth(reviewedBlock);
        const death = era.asMortalEra.death(reviewedBlock);
        const [anchor, canonicalHash, runtime, head] = await Promise.all([
            this.getBlockNumberForHash(payload.blockHash),
            this.call('chain_getBlockHash', [this.toHex(birth)]),
            this.getRuntimeVersion(),
            this.getBlockInfo(),
        ]);
        if (
            anchor !== birth ||
            typeof canonicalHash !== 'string' ||
            canonicalHash.toLowerCase() !== payload.blockHash.toLowerCase()
        ) {
            throw new Error('The transaction is anchored to a block this chain does not have.');
        }
        if (
            runtime.specName !== 'node-subtensor' ||
            runtime.specVersion !== Number(BigInt(payload.specVersion)) ||
            runtime.transactionVersion !== Number(BigInt(payload.transactionVersion))
        ) {
            throw new Error('The chain runtime changed. Ask the site for a fresh transaction.');
        }
        if (head.blockNumber < reviewedBlock || head.blockNumber >= death) {
            throw new Error('The transaction expired. Ask the site for a fresh one.');
        }
        return { currentBlock: head.blockNumber, deathBlock: death };
    }

    /**
     * @deprecated Use encodeCallAsHex instead
     */
    async encodeStakeCallAsHex(method: TransactionMethod): Promise<string> {
        return this.encodeCallAsHex(method);
    }

    /**
     * Returns the 2-byte SCALE-encoded mortal extrinsic era for Substrate,
     * anchored to the given block number.
     *
     * Uses a 64-block validity window and returns a 0x-prefixed hex string
     * suitable for external signers.
     *
     * @param blockNumber Current chain block number used to anchor the era
     * @returns 0x-prefixed hex string containing the SCALE-encoded mortal era
     */
    private calculateMortalEra(blockNumber: number, period: number = 64): string {
        const phase = blockNumber % period;
        const quantizeFactor = Math.max(period >> 12, 1);
        const quantizedPhase = Math.floor(phase / quantizeFactor) * quantizeFactor;
        const periodEncoded = Math.min(15, Math.max(1, Math.ceil(Math.log2(period)) - 1));
        const encoded = periodEncoded | ((quantizedPhase / quantizeFactor) << 4);
        const byte1 = encoded & 0xff;
        const byte2 = (encoded >> 8) & 0xff;
        const era = u8aToHex(new Uint8Array([byte1, byte2]));
        return era;
    }

    /**
     * Builds a complete transaction payload for signing
     *
     * Key format (standard SignerPayloadJSON):
     * - method: Hex-encoded SCALE call data
     * - era: Hex-encoded mortal era
     * - All numeric values as decimal strings (not hex)
     * - withSignedTransaction: true for full signed extrinsic return
     *
     * @param signerAddress The address that will sign the transaction
     * @param method The transaction method object (will be encoded as hex)
     * @returns TransactionPayload in the standard SignerPayloadJSON form
     */
    /**
     * Converts a number to a hex string with 0x prefix
     */
    private toHex(value: number): string {
        return '0x' + value.toString(16);
    }

    private async buildValidatedTransactionPayload(
        signerAddress: string,
        method: TransactionMethod,
        eraPeriod: number,
        /**
         * Explicit nonce, for callers that sign two extrinsics from one account in the same
         * moment. Reading `system_accountNextIndex` twice would hand both the same number,
         * and the second would be rejected as a replay.
         */
        nonceOverride?: number,
        profile: TransactionSigningProfile = 'standard'
    ): Promise<TransactionPayload> {
        await this.ensureConnected();
        const verifiedGenesisHash = this.verifiedGenesisHash;
        const connectionGeneration = this.connectionGeneration;
        if (!verifiedGenesisHash) {
            throw new Error('Subtensor chain identity is not verified');
        }
        // The runtime read from the node; its metadata (validated before anything else is read,
        // and asked nothing more once loaded) and the call's encoding are that runtime's; the
        // block and the nonce beside the encoding; a second read after all of them holds the node
        // to it: three round trips. Never a hint: these two reads are what a signature
        // rests on.
        const runtimeBefore = await this.getRuntimeVersion();
        const metadataSnapshot = await this.ensureMetadataLoaded(runtimeBefore.specVersion);
        const [blockInfo, fetchedNonce, methodHex] = await Promise.all([
            this.getBlockInfo(),
            nonceOverride === undefined
                ? this.getAccountNonce(signerAddress)
                : Promise.resolve(nonceOverride),
            this.encodeCallAsHex(method, runtimeBefore.specVersion),
        ]);
        const nonce = fetchedNonce;
        const runtimeAfter = await this.getRuntimeVersion();

        if (
            runtimeAfter.specVersion !== runtimeBefore.specVersion ||
            runtimeAfter.transactionVersion !== runtimeBefore.transactionVersion ||
            connectionGeneration !== this.connectionGeneration ||
            verifiedGenesisHash !== this.verifiedGenesisHash
        ) {
            this.invalidateRuntimeCaches();
            throw new Error(
                `Subtensor runtime changed while building transaction payload: expected specVersion ${runtimeBefore.specVersion}/transactionVersion ${runtimeBefore.transactionVersion}, received specVersion ${runtimeAfter.specVersion}/transactionVersion ${runtimeAfter.transactionVersion}`
            );
        }

        const payload: TransactionPayload = {
            address: signerAddress,
            blockHash: blockInfo.blockHash,
            blockNumber: this.toHex(blockInfo.blockNumber),
            era: this.calculateMortalEra(blockInfo.blockNumber, eraPeriod),
            genesisHash: verifiedGenesisHash,
            method: methodHex,
            nonce: this.toHex(nonce),
            specVersion: this.toHex(runtimeBefore.specVersion),
            tip: '0x0',
            transactionVersion: this.toHex(runtimeBefore.transactionVersion),
            signedExtensions: [...metadataSnapshot.signedExtensions],
            version: 4,
            withSignedTransaction: true,
        };
        if (profile === 'ledger') return (await this.prepareLedgerTransaction(payload)).payload;
        if (profile !== 'standard') throw new Error('Unsupported signing profile');
        return payload;
    }

    /** Reusable after device/encryption/hold, and after submit's connection await.
     * Callers must also retain their account/network operation and captured client generation.
     * Accepts a standard candidate during preparation as well as the reviewed mode1 payload;
     * this assertion never authorizes signing or changes the payload.
     */
    async assertLedgerPayloadCurrent(
        payload: TransactionPayload,
        options: LedgerOperationOptions = {},
        /** Whose payload it is: the app's own review, or a site's bytes as sent. */
        kind: 'own' | 'site' = 'own'
    ): Promise<void> {
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'freshness:start');
        validateLedgerPayload(payload, kind);
        const connection = this.connectionGeneration;
        const generation = this.runtimeCacheGeneration;
        const genesis = this.verifiedGenesisHash;
        const assertCurrent = () => {
            if (options.signal?.aborted || options.isCurrent?.() === false)
                throw new Error('Ledger preparation cancelled');
            if (
                this.retired ||
                !genesis ||
                genesis !== this.verifiedGenesisHash ||
                payload.genesisHash.toLowerCase() !== genesis.toLowerCase() ||
                connection !== this.connectionGeneration ||
                generation !== this.runtimeCacheGeneration
            )
                throw new Error(
                    'Ledger connection or metadata changed. Review a fresh transaction.'
                );
        };
        assertCurrent();
        const era = this.registry.createType('ExtrinsicEra', payload.era);
        const birth = era.asMortalEra.birth(Number(BigInt(payload.blockNumber)));
        const [anchor, canonicalHash] = await waitForLedgerRequest(
            Promise.all([
                this.getBlockNumberForHash(payload.blockHash),
                this.call('chain_getBlockHash', [this.toHex(birth)]),
            ]),
            options.signal
        );
        assertCurrent();
        if (anchor !== birth)
            throw new Error('Ledger mortality checkpoint does not match the reviewed era');
        if (
            typeof canonicalHash !== 'string' ||
            canonicalHash.toLowerCase() !== payload.blockHash.toLowerCase()
        )
            throw new Error('Ledger mortality checkpoint is no longer canonical');
        // Historical checkpoint reads can stall while the live chain advances.
        // Sample runtime/head only after that wait, not at its beginning.
        const [current, head] = await waitForLedgerRequest(
            Promise.all([this.getRuntimeVersion(), this.getBlockInfo()]),
            options.signal
        );
        assertCurrent();
        if (
            current.specVersion !== Number(BigInt(payload.specVersion)) ||
            current.transactionVersion !== Number(BigInt(payload.transactionVersion)) ||
            current.specName !== 'node-subtensor'
        )
            throw new Error('Ledger runtime changed. Review a fresh transaction.');
        assertLedgerEraCurrent(payload, head.blockNumber);
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'freshness:done');
    }

    /**
     * A site's mode0 payload rebuilt as mode1 for the device, with the app's metadata
     * digest and proof. Its call, nonce, era and tip are preserved; the site receives the
     * whole signed transaction and must request it with withSignedTransaction.
     */
    async prepareLedgerSiteTransaction(
        input: TransactionPayload,
        options: LedgerOperationOptions = {}
    ): Promise<LedgerPreparedTransaction> {
        return this.prepareLedgerTransaction(input, options, 'site');
    }

    /** Retains every reviewed field. No fresh nonce, method or era is substituted. */
    async prepareLedgerTransaction(
        input: TransactionPayload,
        options: LedgerOperationOptions = {},
        /** Whose payload it is: the app's own review (mode1), or a site's as sent. */
        kind: 'own' | 'site' = 'own'
    ): Promise<LedgerPreparedTransaction> {
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'prepare:start');
        const wait = <T>(work: Promise<T>) => waitForLedgerRequest(work, options.signal);
        const payload = { ...input, signedExtensions: [...input.signedExtensions] };
        validateLedgerPayload(payload, kind);
        const assertOperation = () => {
            if (options.signal?.aborted || options.isCurrent?.() === false)
                throw new Error('Ledger preparation cancelled');
        };
        assertOperation();
        await wait(this.ensureConnected());
        const genesis = this.verifiedGenesisHash;
        const connection = this.connectionGeneration;
        if (!genesis || payload.genesisHash.toLowerCase() !== genesis.toLowerCase())
            throw new Error('Ledger payload genesis does not match the verified chain');
        const assertConnection = () => {
            assertOperation();
            if (
                this.retired ||
                connection !== this.connectionGeneration ||
                genesis !== this.verifiedGenesisHash
            )
                throw new Error('Ledger connection changed. Review a fresh transaction.');
        };
        // One head read pins both answers: the runtime the payload must still match,
        // and the block the metadata artifact is read at. The payload's own era-birth
        // checkpoint can predate an upgrade, and its runtime would be the wrong one.
        const headHash: string = await wait(this.call('chain_getBlockHash', []));
        const runtime = await wait(this.getRuntimeVersion(headHash));
        assertConnection();
        if (
            runtime.specVersion !== Number(BigInt(payload.specVersion)) ||
            runtime.transactionVersion !== Number(BigInt(payload.transactionVersion))
        )
            throw new Error('Ledger runtime changed. Review a fresh transaction.');
        await wait(this.ensureMetadataLoaded(runtime.specVersion));
        assertConnection();
        const generation = this.runtimeCacheGeneration;
        const assertScope = () => {
            assertConnection();
            if (generation !== this.runtimeCacheGeneration)
                throw new Error('Ledger metadata generation changed');
        };
        const assertFresh = async () => {
            assertScope();
            await this.assertLedgerPayloadCurrent(payload, options, kind);
            assertScope();
        };
        const identity = {
            genesisHash: genesis,
            specVersion: runtime.specVersion,
            metadataVersion: 15 as const,
            artifact: 'runtime-api-v15' as const,
        };
        // Reuse validated artifact reads. Compiled metadata is retained only after the
        // final live checkpoint; proof and signing authority stay request-local.
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'metadata:read-start');
        const envelope = await wait(this.runtimeMetadata(identity, headHash));
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'metadata:read-done');
        assertScope();
        // Exact metadata and verified client identity bound reuse; no authority survives a reset.
        const key = JSON.stringify([
            genesis,
            connection,
            generation,
            runtime.specName,
            runtime.specVersion,
            runtime.transactionVersion,
        ]);
        const cachedMetadata = this.ledgerMetadata;
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log(
                '[LedgerTiming]',
                Date.now(),
                'metadata:compile-start',
                cachedMetadata?.key === key && cachedMetadata.envelope === envelope
            );
        const compiled =
            cachedMetadata?.key === key && cachedMetadata.envelope === envelope
                ? cachedMetadata.compiled
                : createLedgerMetadata(decodeLedgerMetadataEnvelope(envelope), runtime);
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'metadata:compile-done');
        const prepared = (
            kind === 'site' ? createLedgerSitePreparedTransaction : createLedgerPreparedTransaction
        )(payload, compiled, {
            assertCurrent: assertScope,
            revalidate: assertFresh,
        });
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'proof:done');
        await assertFresh();
        // Cancellation can run between the awaited checkpoint and this continuation.
        assertScope();
        this.ledgerMetadata = { key, envelope, compiled };
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'prepare:done');
        return prepared;
    }

    async buildTransactionPayload(
        signerAddress: string,
        method: TransactionMethod,
        profile: TransactionSigningProfile = 'standard',
        /** A shorter era for a signature another app sends (a site's); the app's own by default. */
        eraPeriod: number = STANDARD_ERA_PERIOD
    ): Promise<TransactionPayload> {
        return this.buildValidatedTransactionPayload(
            signerAddress,
            method,
            eraPeriod,
            undefined,
            profile
        );
    }

    /**
     * The bytes a signed extrinsic will occupy, with a zeroed signature standing in.
     *
     * Substrate prices by length, and the length of a signature does not depend on what it
     * signs — so this is the real size of the transaction, not an approximation of it.
     */
    private buildProbeExtrinsic(
        signerAddress: string,
        payload: TransactionPayload,
        profile: TransactionSigningProfile = 'standard'
    ): Uint8Array {
        // MetadataHash is additional-signed data, absent from the extrinsic sent to
        // query_info. Only mode=1 and the ed25519 discriminant affect its fee bytes.
        // This placeholder never escapes the private, unsigned fee probe.
        const probe =
            profile === 'ledger'
                ? { ...payload, mode: 1 as const, metadataHash: '0x' + '00'.repeat(32) }
                : payload;
        const signingData = buildSubtensorSigningData(probe);
        return assembleSubtensorExtrinsic(
            signingData,
            decodeAddress(signerAddress),
            new Uint8Array(64),
            probe.mode === 1 ? 0 : 1
        );
    }

    /**
     * The exact network fee for a call, read from the chain.
     *
     * Substrate prices an extrinsic from its length and weight. A fixed-width argument's
     * value changes neither, so one estimate holds for every amount of such a call; a compact
     * argument's encoding grows with its value (a fee a rao or two higher at its boundaries),
     * so callers price the largest amount they offer. A batch's length and weight grow with
     * its entries: callers estimate the batch they intend to send.
     *
     * The signature is 64 zero bytes: `payment_queryInfo` never verifies it, it only needs
     * an extrinsic of the right shape and length. That makes this work for external
     * wallets too, where no key is available.
     *
     * Returns null when the runtime does not expose the API, or when the answer came back on
     * another connection, network or runtime than the probe was built for, so the UI can say
     * the fee is unknown rather than present a guess as a fee.
     */
    async estimateFeeRao(
        signerAddress: string,
        method: TransactionMethod,
        profile: TransactionSigningProfile = 'standard'
    ): Promise<bigint | null> {
        try {
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'fee:start', profile);
            if (profile !== 'standard' && profile !== 'ledger')
                throw new Error('Unsupported signing profile');
            // One probe: an extrinsic of the exact shape and length, never a payload
            // anyone signs — a Ledger's is priced as a standard one is (measured equal).
            const probe = await this.buildFeeProbePayload(
                signerAddress,
                method,
                STANDARD_ERA_PERIOD
            );
            const extrinsic = this.buildProbeExtrinsic(signerAddress, probe.payload, profile);
            const lengthArgument = new Uint8Array(4);
            new DataView(lengthArgument.buffer).setUint32(0, extrinsic.length, true);

            // Priced at the very block whose runtime encoded the call: the answer is that
            // runtime's, whatever the head runs by the time it comes back.
            const resultHex = await this.call('state_call', [
                'TransactionPaymentApi_query_info',
                u8aToHex(u8aConcat(extrinsic, lengthArgument)),
                probe.blockHash,
            ]);
            // Answered for the network and runtime it was built for, or not shown at all.
            if (!this.probeStillCurrent(probe)) return null;
            if (typeof resultHex !== 'string' || resultHex === '0x') return null;

            const info = this.registry.createType(
                '{"weight": {"refTime": "Compact<u64>", "proofSize": "Compact<u64>"}, "class": "u8", "partialFee": "u128"}',
                hexToU8a(resultHex)
            );
            const partialFee = (info as unknown as { partialFee: { toBigInt(): bigint } })
                .partialFee;
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'fee:done', profile);
            return partialFee.toBigInt();
        } catch (error) {
            logChainFailure('[SubtensorWS] Fee estimation failed:', error);
            return null;
        }
    }

    /**
     * The payload a fee probe is built from, for pricing only, on one finalized block
     * (the pushed head, else the node's): that block's runtime (by hash, immutable), its metadata
     * and codec, the account's next nonce as a signature would take it (its compact length is in
     * the fee), a mortal era of `eraPeriod` from that block (an immortal one is a byte shorter
     * and 1 rao cheaper; which block it names changes neither) and the genesis for its block.
     * The probe is priced at that block. Never signed.
     */
    private async buildFeeProbePayload(
        signerAddress: string,
        method: TransactionMethod,
        eraPeriod: number
    ): Promise<{
        readonly payload: TransactionPayload;
        readonly specVersion: number;
        readonly blockHash: string;
        readonly genesisHash: string;
        readonly generation: number;
    }> {
        await this.ensureConnected();
        const genesisHash = this.verifiedGenesisHash;
        const generation = this.connectionGeneration;
        if (!genesisHash) throw new Error('Subtensor chain identity is not verified');
        const nonceRead = this.getAccountNonce(signerAddress);
        nonceRead.catch(() => undefined);
        let at = this.latestFinalized()?.hash ?? (await this.getFinalizedBlockHash());
        let [runtime, live] = await Promise.all([this.runtimeAtBlock(at), this.readRuntime()]);
        if (runtime.specVersion !== live.specVersion) {
            // Just after an upgrade the finalized block still runs the old runtime: priced at the
            // head, which runs the live one.
            at = await this.getHeadBlockHash();
            runtime = await this.runtimeAtBlock(at);
        }
        const [blockNumber, nonce, metadata, codec] = await Promise.all([
            this.getBlockNumberForHash(at),
            nonceRead,
            this.metadataFor(genesisHash, runtime.specVersion),
            this.getRouteCodec(runtime.specVersion),
        ]);
        if (blockNumber === null) throw new Error('Could not read the block height');
        return {
            specVersion: runtime.specVersion,
            blockHash: at,
            genesisHash,
            generation,
            payload: {
                address: signerAddress,
                blockHash: genesisHash,
                blockNumber: this.toHex(blockNumber),
                era: this.calculateMortalEra(blockNumber, eraPeriod),
                genesisHash,
                method: codec.encodeHex(method),
                nonce: this.toHex(nonce),
                specVersion: this.toHex(runtime.specVersion),
                tip: '0x0',
                transactionVersion: this.toHex(runtime.transactionVersion),
                signedExtensions: [...metadata.signedExtensions],
                version: 4,
                withSignedTransaction: true,
            },
        };
    }

    /** A probe's answer counts only on the connection, network and runtime it was built for. */
    private probeStillCurrent(probe: {
        readonly specVersion: number;
        readonly genesisHash: string;
        readonly generation: number;
    }): boolean {
        if (probe.generation !== this.connectionGeneration) return false;
        if (probe.genesisHash !== this.verifiedGenesisHash) return false;
        const runtime = this.runtimeHint();
        return runtime === null || runtime.specVersion === probe.specVersion;
    }

    /** This network's metadata for `specVersion`: the one held, else loaded. */
    private async metadataFor(
        genesisHash: string,
        specVersion: number
    ): Promise<RuntimeMetadataSnapshot> {
        if (
            this.cachedMetadata?.specVersion === specVersion &&
            this.cachedMetadataGenesisHash?.toLowerCase() === genesisHash.toLowerCase()
        ) {
            return this.cachedMetadata;
        }
        return this.ensureMetadataLoaded(specVersion);
    }

    /**
     * Reads `MevShield::NextKey` from chain storage and returns the
     * raw 1184-byte ML-KEM-768 public key.
     * RPC `state_getStorage` may return inner `BoundedVec` only (compact + bytes); if a
     * leading `0x01` (`Option::Some`) is present, it is stripped before decoding.
     */
    async getMevShieldNextKey(): Promise<Uint8Array> {
        return this.readShieldKey('NextKey');
    }

    /** Reads a published encapsulation key: unwraps the storage value and checks its size. */
    private async readShieldKey(item: 'NextKey' | 'PendingKey'): Promise<Uint8Array> {
        const storageKey = u8aToHex(
            u8aConcat(xxhashAsU8a('MevShield', 128), xxhashAsU8a(item, 128))
        );

        const storageValue: string | null = await this.call('state_getStorage', [storageKey]);
        if (!storageValue) {
            throw new Error(`MEV Shield ${item} not available in storage.`);
        }

        const raw = hexToU8a(storageValue);
        if (raw.length === 0) {
            throw new Error(`MEV Shield ${item} is None.`);
        }

        // Trie value vs Codec::toU8a(): `state_getStorage` returns the raw trie bytes.
        // For Option<BoundedVec<u8>>, nodes often store only the inner BoundedVec (compact
        // length + bytes) without a leading 0x01. Polkadot.js re-adds 0x01 in toU8a().
        // Accept both: optional leading Option byte, then SCALE compact + 1184-byte ML-KEM pk.
        const MLKEM768_PK_SIZE = 1184;
        let body = raw;
        if (raw[0] === 0x00) {
            throw new Error(`MEV Shield ${item} is None.`);
        }
        if (raw[0] === 0x01) {
            body = raw.slice(1);
        }

        let pk: Uint8Array;
        try {
            const [, inner] = compactStripLength(body);
            pk = inner;
        } catch {
            throw new Error(`MEV Shield ${item}: invalid SCALE length prefix.`);
        }

        if (pk.length !== MLKEM768_PK_SIZE) {
            throw new Error(
                `Invalid ML-KEM-768 public key size: ${pk.length}. Expected ${MLKEM768_PK_SIZE}.`
            );
        }
        return pk;
    }

    /**
     * The inner transaction of a shielded submission: the trade itself, signed but never
     * broadcast. It only ever reaches the chain as ciphertext inside the wrapper, so the
     * block author decrypts and includes it beside the wrapper in the same block.
     *
     * Era 16 is deliberately longer than the wrapper's 8: the wrapper has to die first, or
     * a stale inner could be replayed by an author after the wrapper it belonged to expired.
     */
    async buildShieldInnerPayload(
        signerAddress: string,
        method: TransactionMethod,
        nonce: number,
        profile: TransactionSigningProfile = 'standard'
    ): Promise<TransactionPayload> {
        return this.buildValidatedTransactionPayload(
            signerAddress,
            method,
            SHIELD_INNER_ERA_PERIOD,
            nonce,
            profile
        );
    }

    /**
     * The `MevShield.submit_encrypted` wrapper that carries the ciphertext.
     *
     * Era 8 is not a preference: the runtime rejects a `submit_encrypted` signed with an
     * immortal era or a period above `MAX_SHIELD_ERA_PERIOD` (8) at pool submission, so
     * anything longer never reaches a block.
     */
    async buildShieldWrapperPayload(
        signerAddress: string,
        method: TransactionMethod,
        nonce?: number,
        profile: TransactionSigningProfile = 'standard'
    ): Promise<TransactionPayload> {
        return this.buildValidatedTransactionPayload(
            signerAddress,
            method,
            SHIELD_WRAPPER_ERA_PERIOD,
            nonce,
            profile
        );
    }

    /**
     * What the ciphertext wrapper will cost, before any ciphertext exists.
     *
     * Nothing here is guessed. The pallet states its own wire overhead — key hash 16 +
     * KEM length 2 + KEM ciphertext 1088 + nonce 24 — and ML-KEM-768's ciphertext is a
     * fixed size, so the wrapper's length follows exactly from the inner extrinsic's:
     * overhead + inner + the AEAD tag. A dummy of that size prices the real thing, which
     * matters because a batched inner can be far larger than any fixed guess.
     */
    async estimateShieldWrapperFeeRao(
        signerAddress: string,
        innerMethod: TransactionMethod,
        profile: TransactionSigningProfile = 'standard',
        innerSigner: { address: string; profile?: TransactionSigningProfile } = {
            address: signerAddress,
            profile,
        }
    ): Promise<bigint | null> {
        try {
            // The inner's length from the same probe as every fee: never a signing payload.
            const inner = await this.buildFeeProbePayload(
                innerSigner.address,
                innerMethod,
                SHIELD_INNER_ERA_PERIOD
            );
            const innerLength = this.buildProbeExtrinsic(
                innerSigner.address,
                inner.payload,
                innerSigner.profile ?? 'standard'
            ).length;
            const ciphertext = u8aToHex(
                new Uint8Array(SHIELD_WIRE_OVERHEAD_BYTES + innerLength + AEAD_TAG_BYTES)
            );
            return await this.estimateFeeRao(
                signerAddress,
                this.buildShieldWrapperMethod(ciphertext),
                profile
            );
        } catch (error) {
            logChainFailure('[SubtensorWS] Shield wrapper fee estimation failed:', error);
            return null;
        }
    }

    /**
     * Wraps a ciphertext in `MevShield.submit_encrypted`.
     *
     * Built like any other call: the encoder derives its shape from chain metadata, so no
     * hand-written layout is involved and a runtime that lacks the pallet fails loudly here
     * rather than producing bytes nobody can decode.
     */
    buildShieldWrapperMethod(ciphertextHex: string): TransactionMethod {
        return {
            callName: 'submit_encrypted',
            args: { ciphertext: ciphertextHex },
            moduleName: 'MevShield',
        };
    }

    /** blake2-256 of a signed extrinsic — the identity a block is searched by. */
    hashExtrinsic(signedExtrinsic: string): string {
        return blake2AsHex(hexToU8a(signedExtrinsic), 256);
    }

    async getBlockNumber(): Promise<number> {
        return (await this.getBlockInfo()).blockNumber;
    }

    /**
     * The key of the **next** block's author, and the block it stops being usable at.
     *
     * The chain publishes two usable keys. `NextKey` belongs to the author two blocks
     * ahead and buys a slow path time to think — the relay route uses it, because the
     * relay's own hop pushes the wrapper a block later anyway. This one belongs to the
     * very next block, and is what a client that encrypts, signs and submits in
     * milliseconds must use: the wrapper's first possible block is then exactly the one
     * whose author can open it, leaving no block in which it can be picked up unopened.
     */
    async getMevShieldPendingKey(): Promise<Uint8Array> {
        return this.readShieldKey('PendingKey');
    }

    async getMevShieldPendingKeyExpiry(): Promise<number | null> {
        return this.readShieldKeyExpiry('PendingKeyExpiresAt');
    }

    async getMevShieldNextKeyExpiry(): Promise<number | null> {
        return this.readShieldKeyExpiry('NextKeyExpiresAt');
    }

    /** Both expiries are the same little-endian block number in the same shape. */
    private async readShieldKeyExpiry(
        item: 'PendingKeyExpiresAt' | 'NextKeyExpiresAt'
    ): Promise<number | null> {
        const storageKey = u8aToHex(
            u8aConcat(xxhashAsU8a('MevShield', 128), xxhashAsU8a(item, 128))
        );
        const value: string | null = await this.call('state_getStorage', [storageKey]);
        if (!value || value === '0x') return null;
        const bytes = hexToU8a(value);
        if (bytes.length < 4) return null;
        // BlockNumber is a little-endian u32 in this runtime.
        return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
    }

    async buildMevRelayTransactionPayload(
        signerAddress: string,
        method: TransactionMethod,
        profile: TransactionSigningProfile = 'standard'
    ): Promise<TransactionPayload> {
        return this.buildValidatedTransactionPayload(signerAddress, method, 32, undefined, profile);
    }

    /**
     * Submits a signed extrinsic to the chain with retry logic.
     * Handles connection loss when app is backgrounded (e.g., during wallet approval).
     *
     * @param signedExtrinsicHex The signed extrinsic hex from the signer
     * @returns Transaction hash
     */
    async submitSignedExtrinsic(
        signedExtrinsicHex: string,
        guard?: TransactionPublicationGuard
    ): Promise<string> {
        // Compute from these frozen signed bytes before any possible handoff.
        const knownHash = guard
            ? this.hashExtrinsic(
                  signedExtrinsicHex.startsWith('0x')
                      ? signedExtrinsicHex
                      : `0x${signedExtrinsicHex}`
              )
            : undefined;
        let handedOff = false;
        const publication = guard && {
            ...guard,
            onHandedOff: () => {
                guard.onHandedOff?.();
                handedOff = true;
            },
        };
        const maxRetries = guard ? 0 : 2;
        let lastError: Error | null = null;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                // Reconnect if needed (handles backgrounding)
                if (attempt > 0 || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
                    this.disconnect();
                    await this.connect({ reportConnectAllFailed: false });
                }

                const extrinsic = signedExtrinsicHex.startsWith('0x')
                    ? signedExtrinsicHex
                    : `0x${signedExtrinsicHex}`;

                const txHash = await (guard
                    ? this.sendRpc(
                          this.ws!,
                          'author_submitExtrinsic',
                          [extrinsic],
                          RPC_TIMEOUT_MS,
                          publication
                      )
                    : this.call('author_submitExtrinsic', [extrinsic]));
                if (
                    knownHash &&
                    (typeof txHash !== 'string' ||
                        !/^0x[0-9a-fA-F]{64}$/.test(txHash) ||
                        txHash.toLowerCase() !== knownHash.toLowerCase())
                )
                    throw new ExtrinsicSubmissionUncertainError(knownHash);
                console.log('[SubtensorWS] Transaction submitted:', txHash);

                return knownHash ?? txHash;
            } catch (error) {
                if (
                    handedOff &&
                    knownHash &&
                    (!(error instanceof RpcResponseError) || error.code === 1013)
                ) {
                    throw new ExtrinsicSubmissionUncertainError(knownHash);
                }
                lastError = error as Error;
                const isConnectionError =
                    lastError.message.includes('connection') ||
                    lastError.message.includes('WebSocket');

                if (isConnectionError && attempt < maxRetries) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    continue;
                }

                throw lastError!;
            }
        }

        throw lastError ?? new Error('Failed to submit transaction after retries');
    }

    /**
     * Polls new blocks until the extrinsic appears (Blake2-256 hash match), then reads
     * System events to determine ExtrinsicSuccess vs ExtrinsicFailed (dispatch result).
     */
    async waitForExtrinsicOutcome(
        extrinsicHash: string,
        options?: {
            timeoutMs?: number;
            pollIntervalMs?: number;
            fromBlockNumber?: number;
            /** A routed signature's layers: its verdict is the call it carried. */
            route?: readonly RouteLayer[];
        }
    ): Promise<ExtrinsicOutcome> {
        await this.ensureConnected();
        const timeoutMs = options?.timeoutMs ?? 120_000;
        const pollIntervalMs = options?.pollIntervalMs ?? 3000;
        const target = this.normalizeExtrinsicHashForCompare(extrinsicHash);
        const deadline = Date.now() + timeoutMs;

        // Scanning from the current head only works while the app stayed open. Resuming a
        // transaction after a restart has to start from the block it was submitted at,
        // otherwise it is already behind the scan and can never be found.
        const startBlock = options?.fromBlockNumber ?? (await this.getBlockInfo()).blockNumber;
        let scannedUpTo = startBlock - 1;

        while (Date.now() < deadline) {
            const { blockNumber: headBlock } = await this.getBlockInfo();

            let found: { bn: number; blockHash: string; extIndex: number } | null = null;
            await walkHeights(
                scannedUpTo + 1,
                headBlock,
                bn => this.readBlockExtrinsics(bn),
                (bn, read) => {
                    if (!read) return 'go';
                    const extIndex = (read.exts ?? []).findIndex(
                        extHex =>
                            typeof extHex === 'string' &&
                            blake2AsHex(hexToU8a(extHex), 256).toLowerCase() === target
                    );
                    if (extIndex === -1) return 'go';
                    found = { bn, blockHash: read.blockHash, extIndex };
                    return 'stop';
                }
            );
            if (found) {
                const { bn, blockHash, extIndex } = found;
                const dispatched = await this.getDispatchOutcomeForExtrinsic(
                    blockHash,
                    extIndex,
                    options?.route
                );
                return { ...dispatched, blockNumber: bn, blockHash, extrinsicIndex: extIndex };
            }

            scannedUpTo = headBlock;
            await new Promise<void>(resolve => setTimeout(resolve, pollIntervalMs));
        }
        return { status: 'unknown' };
    }

    /**
     * Looks through a settled range of blocks once, and says which of three things is true.
     *
     * `waitForExtrinsicOutcome` answers "timeout" both when an extrinsic is not there and
     * when the deadline simply ran out — including when iOS suspended the app mid-scan.
     * Treating those as the same thing is how "nothing was charged" gets said about a
     * transaction that was charged for, so absence is only ever claimed here, and only once
     * the chain has moved past the last block the extrinsic could have been in.
     */
    async findExtrinsicInRange(
        extrinsicHash: string,
        fromBlockNumber: number,
        toBlockNumber: number,
        /** A routed signature's layers: its verdict is the call it carried. */
        route?: readonly RouteLayer[]
    ): Promise<ExtrinsicOutcome> {
        if (
            !Number.isSafeInteger(fromBlockNumber) ||
            !Number.isSafeInteger(toBlockNumber) ||
            fromBlockNumber < 0 ||
            toBlockNumber < fromBlockNumber
        )
            return { status: 'unknown' };
        await this.ensureConnected();
        const target = this.normalizeExtrinsicHashForCompare(extrinsicHash);
        const { blockNumber: head } = await this.getBlockInfo();
        if (!Number.isSafeInteger(head) || head < 0) return { status: 'unknown' };
        const last = Math.min(toBlockNumber, head);

        // "Absent" is a verdict — bookings are released and retries invited on it — so it
        // may only be built over a walk with no holes. A block the node would not hand
        // over is a hole, and a walk with holes can honestly say "unknown" and no more.
        let gapped = false;
        let found: { bn: number; blockHash: string; extIndex: number } | null = null;
        await walkHeights(
            fromBlockNumber,
            last,
            bn => this.readBlockExtrinsics(bn),
            (bn, read) => {
                if (!read || read.exts === null) {
                    gapped = true;
                    return 'go';
                }
                for (let extIndex = 0; extIndex < read.exts.length; extIndex++) {
                    const extHex = read.exts[extIndex];
                    if (typeof extHex !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(extHex)) {
                        gapped = true;
                        continue;
                    }
                    if (blake2AsHex(hexToU8a(extHex), 256).toLowerCase() === target) {
                        found = { bn, blockHash: read.blockHash, extIndex };
                        return 'stop';
                    }
                }
                return 'go';
            }
        );
        if (found) {
            const { bn, blockHash, extIndex } = found;
            const dispatched = await this.getDispatchOutcomeForExtrinsic(
                blockHash,
                extIndex,
                route
            );
            return { ...dispatched, blockNumber: bn, blockHash, extrinsicIndex: extIndex };
        }

        // Only past the end of the range, over a hole-free walk, is absence a fact.
        return head >= toBlockNumber && !gapped ? { status: 'absent' } : { status: 'unknown' };
    }

    /**
     * One block's extrinsics by height, for the walks above: null when the node names no block
     * there; `exts` null when it would not hand the block over.
     */
    private async readBlockExtrinsics(
        height: number
    ): Promise<{ blockHash: string; exts: unknown[] | null } | null> {
        const blockHash = await this.call('chain_getBlockHash', [this.toHex(height)]);
        if (!blockHash) return null;
        const block = await this.call('chain_getBlock', [blockHash]);
        return {
            blockHash,
            exts: Array.isArray(block?.block?.extrinsics) ? block.block.extrinsics : null,
        };
    }

    private normalizeExtrinsicHashForCompare(hash: string): string {
        const s = hash.trim();
        const with0x = s.startsWith('0x') || s.startsWith('0X') ? s : `0x${s}`;
        return with0x.toLowerCase();
    }

    /**
     * Check if connected
     */
    isConnected(): boolean {
        return this.ws?.readyState === WebSocket.OPEN && this.verifiedGenesisHash !== null;
    }

    /**
     * Disconnect from WebSocket
     */
    disconnect() {
        this.lifecycleEpoch += 1;
        this.connectionAttempt += 1;
        const connectingSocket = this.connectingSocket;
        this.connectingSocket = null;
        if (connectingSocket && connectingSocket !== this.ws) connectingSocket.close();
        const ws = this.ws;
        if (ws) {
            this.ws = null;
            this.verifiedGenesisHash = null;
            this.connectionGeneration += 1;
            ws.close();
            this.notifyConnectionChange(false);
        }
        // A deliberate letting-go is not a lost socket: reads are not re-asked (their
        // class says so), but a submit in flight is carved out all the same — its bytes
        // may have reached the node before the pipe closed.
        this.rejectPendingsWithSubmitCarveOut(
            () => new ChainConnectionError('Client disconnected')
        );
        this.verifiedGenesisHash = null;
        this.invalidateRuntimeCaches();
        this.blockReads.clear();
        this.forgetSubscriptions();
    }

    /** Permanently prevents an owner-replaced client from reconnecting. */
    retire() {
        if (this.retired) return;
        this.retired = true;
        this.disconnect();
    }
}
