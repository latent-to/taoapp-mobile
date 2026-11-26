/**
 * The classic signature a site is answered with after a Ledger signs its bytes: read
 * back out of the assembled extrinsic and verified against the very bytes the payload signs —
 * never trusted by offset alone.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { u8aToHex } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import { ledgerSigningPreimage, ledgerSiteSignatureOf } from '../ledger-transaction';
import {
    assembleSubtensorExtrinsic,
    buildSubtensorSigningData,
    SUBTENSOR_SIGNED_EXTENSIONS,
} from '../subtensor-signed-extensions';
import type { TransactionPayload } from '@/src/types/wallet';

const secret = new Uint8Array(32).fill(7);
const publicKey = ed25519.getPublicKey(secret);
const payload: TransactionPayload = {
    address: encodeAddress(publicKey, 42),
    genesisHash: `0x${'22'.repeat(32)}`,
    blockHash: `0x${'33'.repeat(32)}`,
    blockNumber: '0x40',
    era: '0x0500',
    nonce: '0x0',
    tip: '0x0',
    specVersion: '0x1',
    transactionVersion: '0x1',
    signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
    version: 4,
    withSignedTransaction: false,
    mode: 0,
    metadataHash: null,
    method: '0x0000',
};

const signedExtrinsic = (signed: TransactionPayload, key = secret) => {
    const data = buildSubtensorSigningData(signed);
    const raw = ed25519.sign(ledgerSigningPreimage(data.signingPayload), key);
    return { raw, extrinsic: u8aToHex(assembleSubtensorExtrinsic(data, publicKey, raw, 0)) };
};

describe('ledgerSiteSignatureOf', () => {
    it('reads the signature out of the extrinsic, verified against the payload’s bytes', () => {
        const { raw, extrinsic } = signedExtrinsic(payload);
        expect(ledgerSiteSignatureOf(payload, extrinsic)).toBe(
            u8aToHex(new Uint8Array([0, ...raw]))
        );
    });

    it('refuses a signature over other bytes, and an extrinsic naming another signer', () => {
        // Signed over a different nonce: not the site's bytes.
        const { extrinsic } = signedExtrinsic({ ...payload, nonce: '0x1' });
        expect(() => ledgerSiteSignatureOf(payload, extrinsic)).toThrow(
            'does not cover the signed transaction’s bytes'
        );
        const other = encodeAddress(new Uint8Array(32).fill(9), 42);
        expect(() =>
            ledgerSiteSignatureOf(
                { ...payload, address: other },
                signedExtrinsic(payload).extrinsic
            )
        ).toThrow('another signer');
    });
});
