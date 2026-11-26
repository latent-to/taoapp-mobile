import { u8aToHex, stringToU8a } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { LedgerOperationError } from '@/src/types/ledger';
import {
    assertSignRawStatus,
    ledgerMessageBytes,
    signRawApdus,
    statusWordOf,
    verifiedMessageSignature,
} from '../ledger-sign-raw';

const hex = (bytes: Uint8Array) => u8aToHex(bytes, undefined, false);

describe('signRawApdus', () => {
    // Recorded from `@zondax/ledger-substrate` `signRawEd25519`, the library the extension signs
    // with, its transport listening.
    it('sends a short message as the extension does', () => {
        const apdus = signRawApdus("m/44'/354'/0'/0'/0'", stringToU8a('<Bytes>hello</Bytes>'));
        expect(apdus.map(apdu => [apdu.cla, apdu.ins, apdu.p1, apdu.p2, hex(apdu.data)])).toEqual([
            [249, 3, 0, 0, '2c000080620100800000008000000080000000801400'],
            [249, 3, 2, 0, '3c42797465733e68656c6c6f3c2f42797465733e'],
        ]);
    });

    it('cuts a long message as the extension does', () => {
        const apdus = signRawApdus("m/44'/354'/2'/0'/5'", new Uint8Array(501).fill(0xab));
        expect(apdus.map(apdu => [apdu.p1, apdu.data.length])).toEqual([
            [0, 22],
            [1, 250],
            [1, 250],
            [2, 1],
        ]);
        expect(hex(apdus[0].data)).toBe('2c00008062010080020000800000008005000080f501');
    });

    it('ends on the last chunk when the message fills it exactly', () => {
        const apdus = signRawApdus("44'/354'/0'/0'/0'", new Uint8Array(500));
        expect(apdus.map(apdu => [apdu.p1, apdu.data.length])).toEqual([
            [0, 22],
            [1, 250],
            [2, 250],
        ]);
    });

    it.each([
        ['no message', "44'/354'/0'/0'/0'", new Uint8Array(0)],
        ['a message its length field cannot hold', "44'/354'/0'/0'/0'", new Uint8Array(0x10000)],
        ['a short path', "44'/354'/0'", new Uint8Array(1)],
        ['a path that does not read', "44'/354'/a'/0'/0'", new Uint8Array(1)],
    ])('refuses %s', (_name, path, message) => {
        expect(() => signRawApdus(path, message)).toThrow(LedgerOperationError);
    });
});

describe('assertSignRawStatus', () => {
    it('passes success', () => {
        expect(() => assertSignRawStatus('9000')).not.toThrow();
    });

    it.each(['6986', '6985', '5501'])('reads %s as the person declining', status => {
        expect(() => assertSignRawStatus(status)).toThrow(
            expect.objectContaining({ code: 'rejected' })
        );
    });

    it('reads any other word as a device error', () => {
        expect(() => assertSignRawStatus('6984')).toThrow(
            expect.objectContaining({ code: 'device-error' })
        );
    });

    it('reads the status word from its bytes', () => {
        expect(statusWordOf(new Uint8Array([0x69, 0x86]))).toBe('6986');
    });
});

describe('verifiedMessageSignature', () => {
    const secret = new Uint8Array(32).fill(7);
    const publicKey = ed25519.getPublicKey(secret);
    const address = encodeAddress(publicKey, 42);
    const message = ledgerMessageBytes(stringToU8a('sign in'));
    const signature = ed25519.sign(message, secret);
    const answer = new Uint8Array(65);
    answer.set(signature, 1);

    it('gives 64 bytes without the type byte', () => {
        expect(verifiedMessageSignature(answer, message, publicKey, address)).toBe(
            u8aToHex(signature)
        );
    });

    it('wraps the message once', () => {
        expect(ledgerMessageBytes(message)).toEqual(message);
    });

    it.each([
        ['a wrong length', answer.subarray(1)],
        ['another type byte', Uint8Array.from([1, ...signature])],
        ['a signature of something else', Uint8Array.from([0, ...signature.map(b => b ^ 1)])],
    ])('refuses %s', (_name, bad) => {
        expect(() => verifiedMessageSignature(bad, message, publicKey, address)).toThrow(
            LedgerOperationError
        );
    });

    it('refuses a key that is not the account’s', () => {
        const other = encodeAddress(new Uint8Array(32).fill(9), 42);
        expect(() => verifiedMessageSignature(answer, message, publicKey, other)).toThrow(
            LedgerOperationError
        );
    });
});
