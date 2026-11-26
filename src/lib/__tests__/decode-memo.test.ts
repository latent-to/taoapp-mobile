/**
 * An address is decoded once, and a multisig's definition judged once per record: every
 * lookup of an account asks again, and on the phone each answer is a hash in plain JS. The
 * answers are the decoder's and the judge's own.
 */
import { u8aToHex } from '@polkadot/util';
import { accountKeyOf, isSameAccount } from '../address-format';
import { publicKeyOf } from '../proxy-relations';
import { signerDescriptorOf } from '../signer-descriptor';
import type { StoredWallet } from '@/src/types/wallet';

jest.mock('@polkadot/util-crypto', () => {
    const actual = jest.requireActual('@polkadot/util-crypto');
    return { ...actual, decodeAddress: jest.fn(actual.decodeAddress) };
});
jest.mock('../wallet-recovery', () => {
    const actual = jest.requireActual('../wallet-recovery');
    return { ...actual, deriveMultisigAddress: jest.fn(actual.deriveMultisigAddress) };
});

const { decodeAddress } = jest.requireMock('@polkadot/util-crypto') as {
    decodeAddress: jest.Mock;
};
const { deriveMultisigAddress } = jest.requireMock('../wallet-recovery') as {
    deriveMultisigAddress: jest.Mock;
};
const actualDecode = jest.requireActual('@polkadot/util-crypto').decodeAddress as (
    address: string
) => Uint8Array;

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ALICE_HEX = '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';
// Alice under the generic prefix 0.
const ALICE_PREFIX_0 = '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const CAROL = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';

beforeEach(() => {
    decodeAddress.mockClear();
    deriveMultisigAddress.mockClear();
});

describe('accountKeyOf', () => {
    it('gives the decoder’s key, however the address is written', () => {
        expect(accountKeyOf(ALICE)).toBe(u8aToHex(actualDecode(ALICE)));
        expect(accountKeyOf(ALICE_PREFIX_0)).toBe(ALICE_HEX);
        expect(accountKeyOf(ALICE_HEX)).toBe(ALICE_HEX);
        expect(accountKeyOf('not-an-address')).toBeNull();
        expect(accountKeyOf('')).toBeNull();
    });

    it('decodes each string once, an address that is none included', () => {
        accountKeyOf(BOB);
        accountKeyOf(BOB);
        isSameAccount(BOB, BOB);
        publicKeyOf(BOB);
        expect(decodeAddress.mock.calls.filter(([value]) => value === BOB)).toHaveLength(1);
        accountKeyOf('still-not-an-address');
        accountKeyOf('still-not-an-address');
        expect(
            decodeAddress.mock.calls.filter(([value]) => value === 'still-not-an-address')
        ).toHaveLength(1);
    });

    it('leaves publicKeyOf throwing the decoder’s own error for no address', () => {
        expect(() => publicKeyOf('')).toThrow('Invalid empty address passed');
        expect(() => publicKeyOf('')).toThrow('Invalid empty address passed');
    });
});

describe('a multisig definition is judged once per record', () => {
    const address = jest
        .requireActual('../wallet-recovery')
        .deriveMultisigAddress([ALICE, BOB, CAROL], 2) as string;
    const row = (signatories: string[]): Pick<StoredWallet, 'source' | 'address' | 'signer'> => ({
        source: 'viewonly',
        address,
        signer: { v: 1, kind: 'multisig', threshold: 2, signatories },
    });

    it('keeps the verdict of a record it has judged', () => {
        const stored = row([ALICE, BOB, CAROL]);
        expect(signerDescriptorOf(stored)?.kind).toBe('multisig');
        expect(signerDescriptorOf(stored)?.kind).toBe('multisig');
        expect(deriveMultisigAddress).toHaveBeenCalledTimes(1);
    });

    it('judges a replaced record anew, and keeps a refusal too', () => {
        const wrong = row([ALICE, BOB]);
        expect(signerDescriptorOf(wrong)).toBeNull();
        expect(signerDescriptorOf(wrong)).toBeNull();
        expect(deriveMultisigAddress).toHaveBeenCalledTimes(1);
        // A new definition is a new record: its verdict is its own.
        expect(
            signerDescriptorOf({ ...wrong, signer: row([ALICE, BOB, CAROL]).signer })?.kind
        ).toBe('multisig');
        expect(deriveMultisigAddress).toHaveBeenCalledTimes(2);
    });
});
