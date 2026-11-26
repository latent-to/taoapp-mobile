/**
 * A wallet backup carried over a series of QR codes, the way the browser extension shows it.
 *
 * One frame reads `tawbqr:1:<sha256>:<index>/<total>:<byteLength>:<chunk>`: the SHA-256 and the
 * byte length of the whole UTF-8 message, which part this is, and that part's bytes in standard
 * base64. Frames arrive in any order and any number of times — the extension loops them until the
 * phone has every one. The message is whole once every index is in and its bytes hash to the
 * announced SHA-256; opening it (password, accounts) is the backup's job, not this one's.
 *
 * The format is shared with the extension byte for byte; both sides test against the same
 * fixture, produced by an independent oracle.
 */

import { sha256 } from '@noble/hashes/sha256';
import { u8aToHex, u8aToString } from '@polkadot/util';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';

const FRAME_PATTERN =
    /^tawbqr:1:([0-9a-f]{64}):([1-9][0-9]{0,8})\/([1-9][0-9]{0,8}):([1-9][0-9]{0,8}):([A-Za-z0-9+/]+={0,2})$/;

/**
 * Not limits on backups — the series has no size budget — but sanity ceilings: a frame announcing
 * more than this is garbage, and the collector must not hold memory or loop over parts on its word.
 * The extension's encoder refuses a series past the same ceilings, so it never shows one the phone
 * would drop.
 */
export const QR_TRANSFER_MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
export const QR_TRANSFER_MAX_FRAMES = 16_384;
/** The confirmation code of a single-account transfer: digits only, shown in groups. */
export const TRANSFER_CODE_DIGITS = 16;
export const TRANSFER_CODE_GROUP = 4;

export interface QrTransferFrame {
    sha256: string;
    index: number;
    total: number;
    byteLength: number;
    chunk: Uint8Array;
}

/** The frame a scanned string carries, or null when it is not one. */
export function parseQrTransferFrame(text: string): QrTransferFrame | null {
    const match = FRAME_PATTERN.exec(text);
    if (!match) return null;
    const [, hash, indexText, totalText, lengthText, chunkText] = match;
    const index = Number(indexText);
    const total = Number(totalText);
    const byteLength = Number(lengthText);
    if (
        index > total ||
        total > byteLength ||
        total > QR_TRANSFER_MAX_FRAMES ||
        byteLength > QR_TRANSFER_MAX_MESSAGE_BYTES
    ) {
        return null;
    }
    if (chunkText.length % 4 !== 0) return null;
    let chunk: Uint8Array;
    try {
        chunk = base64Decode(chunkText);
    } catch {
        return null;
    }
    // Canonical only: one chunk has one spelling, so a repeated frame is recognisably the same.
    if (base64Encode(chunk) !== chunkText) return null;
    if (chunk.length === 0 || chunk.length > byteLength) return null;
    return { sha256: hash, index, total, byteLength, chunk };
}

export type QrTransferFailure =
    /** Two frames of one transfer disagree: a part arrived twice with different bytes, or the
     *  parts add up to more than the announced length. */
    | 'conflict'
    /** Every part arrived, but together they are not the message the frames announced. */
    | 'corrupt';

export type QrTransferPush =
    | { kind: 'invalid' }
    /** A frame of another transfer — the extension started over; restarting picks it up. */
    | { kind: 'foreign' }
    | { kind: 'duplicate' }
    | { kind: 'added' }
    | { kind: 'complete'; message: string }
    | { kind: 'failed'; reason: QrTransferFailure }
    /** The collector already finished; nothing more is taken until `reset`. */
    | { kind: 'closed' };

interface TransferIdentity {
    sha256: string;
    total: number;
    byteLength: number;
}

/**
 * Collects one transfer. The first valid frame fixes which transfer that is; frames of any other
 * are reported, never mixed in. It finishes exactly once — complete or failed — and then takes
 * nothing until it is reset.
 */
export class QrTransferCollector {
    private transfer: TransferIdentity | null = null;
    private chunks = new Map<number, Uint8Array>();
    private receivedBytes = 0;
    private finished = false;

    /** Parts collected so far, and how many the transfer has (0 before its first frame). */
    get received(): number {
        return this.chunks.size;
    }

    get total(): number {
        return this.transfer?.total ?? 0;
    }

    push(text: string): QrTransferPush {
        if (this.finished) return { kind: 'closed' };
        const frame = parseQrTransferFrame(text);
        if (!frame) return { kind: 'invalid' };

        if (!this.transfer) {
            this.transfer = {
                sha256: frame.sha256,
                total: frame.total,
                byteLength: frame.byteLength,
            };
        } else if (frame.sha256 !== this.transfer.sha256) {
            return { kind: 'foreign' };
        } else if (
            frame.total !== this.transfer.total ||
            frame.byteLength !== this.transfer.byteLength
        ) {
            return this.fail('conflict');
        }

        const known = this.chunks.get(frame.index);
        if (known) {
            return u8aToHex(known) === u8aToHex(frame.chunk)
                ? { kind: 'duplicate' }
                : this.fail('conflict');
        }
        if (this.receivedBytes + frame.chunk.length > this.transfer.byteLength) {
            return this.fail('conflict');
        }
        this.chunks.set(frame.index, frame.chunk);
        this.receivedBytes += frame.chunk.length;

        if (this.chunks.size < this.transfer.total) return { kind: 'added' };
        return this.assemble(this.transfer);
    }

    reset(): void {
        this.transfer = null;
        this.chunks = new Map();
        this.receivedBytes = 0;
        this.finished = false;
    }

    private assemble(transfer: TransferIdentity): QrTransferPush {
        if (this.receivedBytes !== transfer.byteLength) return this.fail('corrupt');
        const bytes = new Uint8Array(transfer.byteLength);
        let offset = 0;
        for (let index = 1; index <= transfer.total; index += 1) {
            const chunk = this.chunks.get(index) as Uint8Array;
            bytes.set(chunk, offset);
            offset += chunk.length;
        }
        if (u8aToHex(sha256(bytes), -1, false) !== transfer.sha256) return this.fail('corrupt');
        this.finished = true;
        return { kind: 'complete', message: u8aToString(bytes) };
    }

    private fail(reason: QrTransferFailure): QrTransferPush {
        this.finished = true;
        return { kind: 'failed', reason };
    }
}
