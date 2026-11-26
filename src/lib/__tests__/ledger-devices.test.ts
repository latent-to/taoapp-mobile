import { groupLedgerDevices, UNKNOWN_LEDGER_DEVICE } from '@/src/lib/ledger-devices';
import type { LedgerAccountDescriptor, StoredWallet } from '@/src/types/wallet';

const account = (
    id: string,
    device: Partial<LedgerAccountDescriptor> | null,
    source: StoredWallet['source'] = 'ledger'
): StoredWallet =>
    ({
        id,
        label: id,
        source,
        address: `5${id}`,
        createdAt: '2026-10-07',
        ...(device ? { ledger: device } : {}),
    }) as StoredWallet;

describe('groupLedgerDevices', () => {
    it('puts each Ledger account under the device it last connected through', () => {
        const groups = groupLedgerDevices([
            account('a', { deviceId: 'd1', deviceModelName: 'Ledger Nano X', deviceName: 'X 1A' }),
            account('local', null, 'created'),
            account('b', { deviceId: 'd2', deviceModelName: 'Ledger Stax' }),
            account('c', { deviceId: 'd1' }),
        ]);
        expect(groups.map(group => [group.id, group.accounts.map(a => a.id)])).toEqual([
            ['d1', ['a', 'c']],
            ['d2', ['b']],
        ]);
        expect(groups[0].label).toBe('Ledger Nano X (X 1A)');
        expect(groups[1].label).toBe('Ledger Stax');
    });

    it('names a device by the account that knows its model, whichever comes first', () => {
        const [group] = groupLedgerDevices([
            account('old', { deviceId: 'd1', deviceName: 'X 1A' }),
            account('new', {
                deviceId: 'd1',
                deviceModelName: 'Ledger Nano X',
                deviceName: 'X 1A',
            }),
        ]);
        expect(group.label).toBe('Ledger Nano X (X 1A)');
    });

    it('keeps accounts that name no device together, last', () => {
        const groups = groupLedgerDevices([
            account('legacy', {}),
            account('a', { deviceId: 'd1' }),
            account('bare', null),
        ]);
        expect(groups.map(group => [group.id, group.label, group.accounts.map(a => a.id)])).toEqual(
            [
                ['d1', 'Ledger', ['a']],
                [null, UNKNOWN_LEDGER_DEVICE, ['bare', 'legacy']],
            ]
        );
    });

    it('gathers accounts that have not connected yet by the model they name', () => {
        const groups = groupLedgerDevices([
            account('x1', { deviceModelName: 'Ledger Nano X' }),
            account('flex', { deviceModelName: 'Ledger Flex' }),
            account('x2', { deviceModel: 'nanoX', deviceModelName: 'Ledger Nano X' }),
            account('legacy', {}),
        ]);
        expect(groups.map(group => [group.id, group.label, group.accounts.map(a => a.id)])).toEqual(
            [
                [null, 'Ledger Nano X · not linked yet', ['x1', 'x2']],
                [null, 'Ledger Flex · not linked yet', ['flex']],
                [null, UNKNOWN_LEDGER_DEVICE, ['legacy']],
            ]
        );
    });

    it('lists nothing without a Ledger account', () => {
        expect(groupLedgerDevices([account('local', null, 'created')])).toEqual([]);
    });

    it('sorts every device and unlinked group without changing device order or model choice', () => {
        const wallets = [
            account('zeta', {
                deviceId: 'd2',
                deviceModelName: 'Ledger Nano X',
                deviceName: 'First',
            }),
            account('Wallet 10', { deviceId: 'd1' }),
            account('alpha', {
                deviceId: 'd2',
                deviceModelName: 'Ledger Stax',
                deviceName: 'Later',
            }),
            account('Wallet 2', { deviceId: 'd1' }),
            { ...account('tie-z', { deviceId: 'd1' }), label: 'wallet 2' },
            { ...account('tie-a', { deviceId: 'd1' }), label: 'WALLET 2' },
            account('unlinked Z', { deviceModelName: 'Ledger Flex' }),
            account('unlinked A', { deviceModelName: 'Ledger Flex' }),
            account('bare Z', null),
            account('bare A', null),
            account('local', null, 'created'),
        ];
        const before = wallets.map(wallet => ({ ...wallet }));
        const groups = groupLedgerDevices(Object.freeze(wallets));
        expect(groups.map(group => group.id)).toEqual(['d2', 'd1', null, null]);
        expect(groups[0].label).toBe('Ledger Nano X (First)');
        expect(groups.map(group => group.accounts.map(wallet => wallet.id))).toEqual([
            ['alpha', 'zeta'],
            ['tie-a', 'tie-z', 'Wallet 2', 'Wallet 10'],
            ['unlinked A', 'unlinked Z'],
            ['bare A', 'bare Z'],
        ]);
        expect(wallets).toEqual(before);
    });
});
