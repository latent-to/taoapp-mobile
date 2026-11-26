/**
 * A message signed on a Ledger: what the Polkadot app is sent and what its answer means. The SDK
 * has no raw signing, so these are the exchanges the extension's library (`@zondax/ledger-substrate`,
 * `signRawEd25519`) makes, sent over the phone's own session. Pure: the transport is the caller's.
 */
import { u8aConcat, u8aEq, u8aToHex, u8aWrapBytes } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { LedgerOperationError } from '@/src/types/ledger';

const CLA = 0xf9;
const INS_SIGN_RAW = 0x03;
const SCHEME_ED25519 = 0x00;
const P1_INIT = 0x00;
const P1_ADD = 0x01;
const P1_LAST = 0x02;
const CHUNK_BYTES = 250;
const PATH_ELEMENTS = 5;
const HARDENED = 0x80000000;
const MAX_MESSAGE_BYTES = 0xffff;
const SIGNATURE_WITH_TYPE_BYTES = 65;
const ED25519_TYPE = 0x00;
const OK = '9000';
/** The device's "no": the Polkadot app's 6986, and the general codes the app's errors share. */
const REJECTED = new Set(['6986', '6985', '5501']);

export interface SignRawApdu {
    readonly cla: number;
    readonly ins: number;
    readonly p1: number;
    readonly p2: number;
    readonly data: Uint8Array;
}

function encodedPath(path: string): Uint8Array {
    const parts = path.replace(/^m\//, '').split('/');
    if (parts.length !== PATH_ELEMENTS) throw new LedgerOperationError('device-error');
    const out = new Uint8Array(PATH_ELEMENTS * 4);
    const view = new DataView(out.buffer);
    parts.forEach((part, index) => {
        const hardened = part.endsWith("'");
        const number = Number(hardened ? part.slice(0, -1) : part);
        if (!Number.isInteger(number) || number < 0 || number >= HARDENED) {
            throw new LedgerOperationError('device-error');
        }
        view.setUint32(index * 4, hardened ? number + HARDENED : number, true);
    });
    return out;
}

/** The exchanges in order: the path and the length, then the message in chunks. */
export function signRawApdus(path: string, message: Uint8Array): readonly SignRawApdu[] {
    if (message.length === 0 || message.length > MAX_MESSAGE_BYTES) {
        throw new LedgerOperationError('device-error');
    }
    const length = new Uint8Array(2);
    new DataView(length.buffer).setUint16(0, message.length, true);
    const apdu = (p1: number, data: Uint8Array): SignRawApdu => ({
        cla: CLA,
        ins: INS_SIGN_RAW,
        p1,
        p2: SCHEME_ED25519,
        data,
    });
    const apdus = [apdu(P1_INIT, u8aConcat(encodedPath(path), length))];
    for (let start = 0; start < message.length; start += CHUNK_BYTES) {
        const end = start + CHUNK_BYTES;
        apdus.push(apdu(end >= message.length ? P1_LAST : P1_ADD, message.slice(start, end)));
    }
    return apdus;
}

/** A status word as the device sent it, in lower-case hex. */
export function statusWordOf(status: Uint8Array): string {
    return u8aToHex(status, undefined, false);
}

/** What one exchange's status means. The answer to the last holds the signature. */
export function assertSignRawStatus(status: string): void {
    if (status === OK) return;
    throw new LedgerOperationError(REJECTED.has(status) ? 'rejected' : 'device-error');
}

/** What the device signs and a verifier checks: the message inside `<Bytes>`, once. */
export function ledgerMessageBytes(message: Uint8Array): Uint8Array {
    return u8aWrapBytes(message);
}

/**
 * The answer as a site takes it: 64 bytes, without the app's leading type byte, and only when it
 * is this account's signature of these bytes.
 */
export function verifiedMessageSignature(
    answer: Uint8Array,
    message: Uint8Array,
    publicKey: Uint8Array,
    address: string
): string {
    if (
        answer.length !== SIGNATURE_WITH_TYPE_BYTES ||
        answer[0] !== ED25519_TYPE ||
        !u8aEq(decodeAddress(address), publicKey)
    ) {
        throw new LedgerOperationError('device-error');
    }
    const raw = answer.subarray(1);
    if (!ed25519.verify(raw, message, publicKey, { zip215: false })) {
        throw new LedgerOperationError('device-error');
    }
    return u8aToHex(raw);
}
