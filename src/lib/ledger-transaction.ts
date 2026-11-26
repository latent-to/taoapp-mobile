import { TypeRegistry } from '@polkadot/types';
import { hexToU8a, u8aToHex, compactFromU8a, compactToU8a, u8aEq } from '@polkadot/util';
import { blake2AsU8a, decodeAddress } from '@polkadot/util-crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { merkleizeMetadata, proof as proofCodec } from '@polkadot-api/merkleize-metadata';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import type { TransactionPayload } from '@/src/types/wallet';
import {
    assembleSubtensorExtrinsic,
    buildSubtensorSigningData,
    extractSubtensorSignedExtensionMetadata,
} from './subtensor-signed-extensions';

/** Cancels the caller wait without pretending to abort an already-issued read-only RPC. */
export function waitForLedgerRequest<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return work;
    return new Promise<T>((resolve, reject) => {
        const abort = () => {
            signal.removeEventListener('abort', abort);
            reject(new Error('Ledger preparation cancelled'));
        };
        signal.addEventListener('abort', abort, { once: true });
        work.then(
            value => {
                signal.removeEventListener('abort', abort);
                resolve(value);
            },
            error => {
                signal.removeEventListener('abort', abort);
                reject(error);
            }
        );
        if (signal.aborted) abort();
    });
}

export interface LedgerRuntime {
    specVersion: number;
    transactionVersion: number;
    specName: string;
}

/** Request-local only. Never put metadata, proof or this capability in storage/WC requests. */
export interface LedgerPreparedTransaction {
    readonly payload: TransactionPayload;
    readonly metadataHex: string;
    readonly blobHex: string;
    readonly proofHex: string;
    readonly runtime: Readonly<LedgerRuntime>;
}
interface LedgerPreparationOwner {
    /** Synchronous ownership only: this must never perform network reads. */
    assertCurrent(): void;
    /** Explicit live-chain checkpoint; never a cached authorization. */
    revalidate(): Promise<void>;
}
const owners = new WeakMap<LedgerPreparedTransaction, LedgerPreparationOwner>();

/** Exact Option<OpaqueMetadata>: no magic scanning, noncanonical compact or trailing data. */
export function decodeLedgerMetadataEnvelope(hex: string): Uint8Array {
    if (!/^0x(?:[0-9a-fA-F]{2})+$/.test(hex)) throw new Error('Invalid metadata envelope');
    const bytes = hexToU8a(hex);
    if (bytes[0] !== 1 || bytes.length < 2) throw new Error('Metadata V15 is unavailable');
    const mode = bytes[1] & 3;
    const width = [1, 2, 4][mode];
    if (!width || bytes.length < width + 1) throw new Error('Invalid metadata length');
    let encoded = 0;
    for (let i = 0; i < width; i++) encoded += bytes[i + 1] * 2 ** (8 * i);
    const length = Math.floor(encoded / 4);
    if (
        !u8aEq(compactToU8a(length), bytes.subarray(1, width + 1)) ||
        bytes.length !== 1 + width + length
    )
        throw new Error('Invalid metadata length');
    const raw = bytes.slice(1 + width);
    if (u8aToHex(raw.subarray(0, 5)) !== '0x6d6574610f') throw new Error('Expected metadata V15');
    return raw;
}

export function assertLedgerBlobLength(blob: Uint8Array): void {
    if (blob.length > 65535)
        throw new Error('Ledger transaction exceeds the 65535-byte device limit');
}

/** Validate exact scalar encodings before a forgiving generic hex/SCALE utility sees them. */
export function validateLedgerPayload(
    payload: TransactionPayload,
    /**
     * Whose payload this is: the app's own review ('own', `withSignedTransaction` required —
     * mode1 is forced later), or a site's request ('site'): the disabled mode the sites'
     * contract takes (`dapp-protocol`) — and `withSignedTransaction`, because the device signs
     * only its own metadata digest (mode1), so the answer is the rebuilt transaction.
     */
    kind: 'own' | 'site' = 'own'
): void {
    for (const key of ['genesisHash', 'blockHash'] as const)
        if (!/^0x[0-9a-fA-F]{64}$/.test(payload[key])) throw new Error(`Invalid ${key}`);
    for (const key of [
        'specVersion',
        'transactionVersion',
        'nonce',
        'blockNumber',
        'tip',
    ] as const) {
        const value = payload[key];
        if (!/^0x[0-9a-fA-F]+$/.test(value)) throw new Error(`Invalid ${key}`);
        const max = key === 'tip' ? (1n << 64n) - 1n : (1n << 32n) - 1n;
        if (BigInt(value) > max) throw new Error(`Invalid ${key}`);
    }
    if (
        payload.version !== 4 ||
        payload.withSignedTransaction !== true ||
        (kind === 'site' && (payload.mode !== 0 || (payload.metadataHash ?? null) !== null)) ||
        !/^0x(?:[0-9a-fA-F]{2}){2,}$/.test(payload.method)
    )
        throw new Error('Invalid Ledger payload');
    if (decodeAddress(payload.address).length !== 32) throw new Error('Invalid Ledger account');
    // Ledger operations are always mortal. Use the same SCALE codec as the runtime.
    if (!/^0x[0-9a-fA-F]{4}$/.test(payload.era)) throw new Error('Expected mortal era');
    const era = new TypeRegistry().createType('ExtrinsicEra', payload.era);
    if (!era.isMortalEra || era.toHex().toLowerCase() !== payload.era.toLowerCase())
        throw new Error('Invalid mortal era');
    buildSubtensorSigningData(payload);
}

/** Bound to the original birth, not a new period calculated from the later head. */
export function assertLedgerEraCurrent(payload: TransactionPayload, currentBlock: number): void {
    const era = new TypeRegistry().createType('ExtrinsicEra', payload.era);
    const reviewedBlock = Number(BigInt(payload.blockNumber));
    if (
        !Number.isSafeInteger(currentBlock) ||
        currentBlock < reviewedBlock ||
        !era.isMortalEra ||
        currentBlock >= era.asMortalEra.death(reviewedBlock)
    )
        throw new Error('Ledger transaction era expired or changed. Review a fresh transaction.');
}

/** Validated metadata and codecs only; never retains a request or signing authority. */
export function createLedgerMetadata(metadataBytes: Uint8Array, sourceRuntime: LedgerRuntime) {
    const runtime = Object.freeze({ ...sourceRuntime });
    if (runtime.specName !== 'node-subtensor') throw new Error('Unsupported Ledger runtime');
    const metadataHex = u8aToHex(metadataBytes);
    const parsed = new TypeRegistry().createType('Metadata', metadataBytes);
    extractSubtensorSignedExtensionMetadata(parsed, 15);
    if (!u8aEq(parsed.toU8a(), metadataBytes)) throw new Error('Invalid metadata encoding');
    const unified = unifyMetadata(decAnyMetadata(metadataBytes));
    const builder = getDynamicBuilder(getLookupFn(unified));
    const version = unified.pallets
        .find(p => p.name === 'System')
        ?.constants.find(c => c.name === 'Version');
    if (!version) throw new Error('Runtime version constant is missing');
    const info = builder.buildDefinition(version.type).dec(version.value);
    if (
        info.spec_name !== runtime.specName ||
        info.spec_version !== runtime.specVersion ||
        info.transaction_version !== runtime.transactionVersion ||
        builder.ss58Prefix !== 42
    )
        throw new Error('Metadata runtime identity does not match the verified runtime');
    const merkle = merkleizeMetadata(metadataBytes, {
        decimals: 9,
        tokenSymbol: 'TAO',
        base58Prefix: 42,
        specName: runtime.specName,
        specVersion: runtime.specVersion,
    });
    const metadataHash = u8aToHex(merkle.digest());
    if (!('call' in unified.extrinsic)) throw new Error('Metadata V15 call type is missing');
    const callCodec = builder.buildDefinition(unified.extrinsic.call);

    return Object.freeze({
        metadataHex,
        runtime,
        metadataHash,
        validateCall(methodBytes: Uint8Array) {
            if (!u8aEq(callCodec.enc(callCodec.dec(methodBytes)), methodBytes))
                throw new Error('Noncanonical or trailing Ledger call data');
        },
        getProof(blob: Uint8Array) {
            const proof = merkle.getProofForExtrinsicPayload(blob);
            if (!u8aEq(proofCodec.enc(proofCodec.dec(proof)), proof))
                throw new Error('Invalid metadata proof');
            return proof;
        },
    });
}
/**
 * One preparation for both origins: the payload validated for whose it is, pinned to the
 * loaded runtime, rewritten to mode1 with this metadata's digest, and bound to its owner.
 * Only the app's own payload may arrive already in mode1, and then only with this digest.
 */
function prepareLedgerPayload(
    payload: TransactionPayload,
    metadata: ReturnType<typeof createLedgerMetadata>,
    owner: LedgerPreparationOwner,
    origin: 'own' | 'site'
): LedgerPreparedTransaction {
    const { metadataHex, runtime, metadataHash } = metadata;
    validateLedgerPayload(payload, origin === 'site' ? 'site' : undefined);
    if (
        runtime.specName !== 'node-subtensor' ||
        Number(BigInt(payload.specVersion)) !== runtime.specVersion ||
        Number(BigInt(payload.transactionVersion)) !== runtime.transactionVersion
    )
        throw new Error('Ledger runtime does not match the reviewed payload');
    if (
        origin === 'own' &&
        payload.mode === 1 &&
        payload.metadataHash?.toLowerCase() !== metadataHash
    )
        throw new Error('Ledger metadata digest changed. Review a fresh transaction.');
    const signedPayload = {
        ...payload,
        signedExtensions: [...payload.signedExtensions],
        mode: 1 as const,
        metadataHash,
    };
    const blob = buildSubtensorSigningData(signedPayload).signingPayload;
    assertLedgerBlobLength(blob);
    const methodBytes = hexToU8a(signedPayload.method);
    metadata.validateCall(methodBytes);
    const proof = metadata.getProof(blob);
    Object.freeze(signedPayload.signedExtensions);
    Object.freeze(signedPayload);
    const prepared = Object.freeze({
        payload: signedPayload,
        metadataHex,
        blobHex: u8aToHex(blob),
        proofHex: u8aToHex(proof),
        runtime: Object.freeze({ ...runtime }),
    });
    owners.set(prepared, owner);
    return prepared;
}

/** Bind each payload to fresh request ownership, including when metadata is reused. */
export function createLedgerPreparedTransaction(
    payload: TransactionPayload,
    metadata: ReturnType<typeof createLedgerMetadata>,
    owner: LedgerPreparationOwner
): LedgerPreparedTransaction {
    return prepareLedgerPayload(payload, metadata, owner, 'own');
}

/**
 * A site's payload prepared for the device (revised 2026-10-23): the device signs only a
 * payload carrying its own metadata digest (mode1 — a mode0 payload is refused on the device,
 * 6984), so the site's call, nonce, era and tip are kept and the metadata mode is rewritten,
 * exactly as the extension signs them. The site gets the rebuilt transaction back
 * (`withSignedTransaction`, required by the validation above); its own bytes are never signed.
 */
export function createLedgerSitePreparedTransaction(
    payload: TransactionPayload,
    metadata: ReturnType<typeof createLedgerMetadata>,
    owner: LedgerPreparationOwner
): LedgerPreparedTransaction {
    return prepareLedgerPayload(payload, metadata, owner, 'site');
}

/**
 * The signature a site is answered with, read back out of the assembled extrinsic and
 * verified against the very bytes the prepared payload signs — never trusted by offset alone.
 * `payload` is the PREPARED payload (mode1): the signature covers the rebuilt transaction the
 * site submits, not the site's own bytes. The multisignature (its scheme byte and the 64
 * bytes) as `signPayload` returns it.
 */
export function ledgerSiteSignatureOf(payload: TransactionPayload, extrinsicHex: string): string {
    const framed = hexToU8a(extrinsicHex);
    const [offset, length] = compactFromU8a(framed);
    const body = framed.subarray(offset);
    if (body.length !== Number(length) || body[0] !== 0x84 || body[1] !== 0)
        throw new Error('Not a signed Ledger extrinsic');
    const publicKey = body.subarray(2, 34);
    if (!u8aEq(decodeAddress(payload.address), publicKey))
        throw new Error('The extrinsic names another signer');
    const signature = body.subarray(34, 99);
    if (signature.length !== 65 || signature[0] !== 0)
        throw new Error('Invalid Ledger signature shape');
    const blob = buildSubtensorSigningData(payload).signingPayload;
    if (
        !ed25519.verify(signature.subarray(1), ledgerSigningPreimage(blob), publicKey, {
            zip215: false,
        })
    )
        throw new Error('The signature does not cover the signed transaction’s bytes');
    return u8aToHex(signature);
}

/**
 * Pure binding and captured scope assertion, safe at every device boundary.
 *
 * `metadataRewritten` names the one legal divergence: a site's mode0 payload prepared
 * as mode1 with the app's own digest — exactly that pair, nothing else.
 */
export function assertLedgerPreparedTransaction(
    prepared: LedgerPreparedTransaction,
    payload: TransactionPayload,
    metadataRewritten = false
): void {
    const owner = owners.get(prepared);
    if (!owner) throw new Error('Ledger preparation is not owned by this request');
    const expected = prepared.payload;
    for (const key of Object.keys(expected) as (keyof TransactionPayload)[]) {
        if (metadataRewritten && (key === 'mode' || key === 'metadataHash')) {
            const legal =
                expected.mode === 1 &&
                typeof expected.metadataHash === 'string' &&
                payload.mode === 0 &&
                (payload.metadataHash ?? null) === null;
            if (!legal) throw new Error('Ledger payload changed after preparation');
            continue;
        }
        if (JSON.stringify(expected[key]) !== JSON.stringify(payload[key]))
            throw new Error('Ledger payload changed after preparation');
    }
    owner.assertCurrent();
}

/** A deliberate live-chain checkpoint after an asynchronous readiness or review wait. */
export async function revalidateLedgerPreparedTransaction(
    prepared: LedgerPreparedTransaction
): Promise<void> {
    assertLedgerPreparedTransaction(prepared, prepared.payload);
    await owners.get(prepared)!.revalidate();
    assertLedgerPreparedTransaction(prepared, prepared.payload);
}

export function ledgerSigningPreimage(blob: Uint8Array): Uint8Array {
    assertLedgerBlobLength(blob);
    return blob.length > 256 ? blake2AsU8a(blob, 256) : blob;
}

export function verifyAndAssembleLedgerTransaction(
    prepared: LedgerPreparedTransaction,
    publicKey: Uint8Array,
    signature: Uint8Array
): string {
    if (!owners.has(prepared)) throw new Error('Ledger preparation is not owned by this request');
    if (
        signature.length !== 65 ||
        signature[0] !== 0 ||
        publicKey.length !== 32 ||
        !u8aEq(decodeAddress(prepared.payload.address), publicKey)
    )
        throw new Error('Invalid Ledger signature identity');
    const raw = signature.subarray(1);
    if (
        !ed25519.verify(raw, ledgerSigningPreimage(hexToU8a(prepared.blobHex)), publicKey, {
            zip215: false,
        })
    )
        throw new Error('Invalid Ledger signature');
    return u8aToHex(
        assembleSubtensorExtrinsic(buildSubtensorSigningData(prepared.payload), publicKey, raw, 0)
    );
}
