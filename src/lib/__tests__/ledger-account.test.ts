import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    isValidLedgerAccountDescriptor,
    ledgerDeviceFields,
    ledgerModelFromName,
} from '@/src/lib/ledger-account';

const key = new Uint8Array(32).fill(3);
const address = encodeAddress(key, 42);
const descriptor = {
    version: 1,
    protocol: 'generic',
    app: 'Polkadot',
    cryptoType: 'ed25519',
    ss58Prefix: 42,
    publicKey: u8aToHex(key),
    derivationPath: "m/44'/354'/0'/0'/0'",
    accountIndex: 0,
    addressOffset: 0,
};

describe('a Ledger descriptor', () => {
    it('accepts every device field, the model name among them', () => {
        expect(
            isValidLedgerAccountDescriptor(
                {
                    ...descriptor,
                    deviceId: 'd1',
                    deviceModel: 'nanoX',
                    deviceModelName: 'Ledger Nano X',
                    deviceName: 'Nano X 1A2B',
                },
                address
            )
        ).toBe(true);
    });

    it('still rejects a blank device field and any field it does not declare', () => {
        expect(
            isValidLedgerAccountDescriptor({ ...descriptor, deviceModelName: ' ' }, address)
        ).toBe(false);
        expect(isValidLedgerAccountDescriptor({ ...descriptor, secret: 'x' }, address)).toBe(false);
    });
});

describe('ledgerDeviceFields', () => {
    it('records a device without its blank names', () => {
        expect(
            ledgerDeviceFields({ id: 'd1', name: ' ', model: 'stax', modelName: 'Ledger Stax' })
        ).toEqual({ deviceId: 'd1', deviceModel: 'stax', deviceModelName: 'Ledger Stax' });
        expect(ledgerDeviceFields({ id: 'd2', name: 'Flex 9C', model: 'flex' })).toEqual({
            deviceId: 'd2',
            deviceModel: 'flex',
            deviceName: 'Flex 9C',
        });
    });
});

describe('ledgerModelFromName', () => {
    it.each([
        ['Nano X', 'nanoX', true],
        ['Ledger Nano X', 'nanoX', true],
        ['Nano S Plus', 'nanoSP', false],
        ['Ledger Nano S+', 'nanoSP', false],
        ['Nano S', 'nanoS', false],
        ['Ledger Stax', 'stax', true],
        ['Ledger Flex', 'flex', true],
    ])('reads %s as %s', (name, model, bluetooth) => {
        expect(ledgerModelFromName(name)).toMatchObject({ model, bluetooth });
    });

    it.each([undefined, '', 'Ledger Device', 'Something else'])('knows no model in %p', name => {
        expect(ledgerModelFromName(name)).toBeNull();
    });
});
