/** One rule names an account on this phone: its row's name, else its short address. */
import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { accountLabelOf, accountNameOf } from '../account-label';

const KEY = new Uint8Array(32).fill(7);
const OTHER = new Uint8Array(32).fill(9);
const rows = [{ address: encodeAddress(KEY, 42), label: 'Savings' }];

describe('what an account is called here', () => {
    it('its row’s name, whether asked by address, by another prefix or by public key', () => {
        const labelOf = accountLabelOf(rows);
        expect(labelOf(encodeAddress(KEY, 42))).toBe('Savings');
        expect(labelOf(encodeAddress(KEY, 0))).toBe('Savings');
        expect(labelOf(u8aToHex(KEY))).toBe('Savings');
    });

    it('else its short ss58 address — a public key is never shortened as hex', () => {
        const labelOf = accountLabelOf(rows);
        const address = encodeAddress(OTHER, 42);
        expect(labelOf(address)).toBe(`${address.slice(0, 6)}…${address.slice(-4)}`);
        expect(labelOf(u8aToHex(OTHER))).toBe(labelOf(address));
        expect(accountNameOf(rows)(address)).toBeNull();
    });

    it('text that is no account is only shortened, never a throw (a half-typed recipient)', () => {
        const labelOf = accountLabelOf(rows);
        expect(labelOf('0x')).toBe('0x');
        expect(labelOf('0x123456')).toBe('0x123456');
        expect(() => labelOf('0x742d35Cc6634C0532925a3b844Bc454e4438f44e')).not.toThrow();
    });
});
