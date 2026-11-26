import { walletSetupNeedsPinGate } from '../wallet-setup-gate';

describe('the wallet-setup PIN gate', () => {
    it('gates every secret-bearing flow while the lock is not committed', () => {
        for (const route of [
            'CreateIntro',
            'ImportIntro',
            'RestoreBackup',
            'TransferFromExtension',
        ] as const) {
            expect(walletSetupNeedsPinGate(route, 'disabled')).toBe(true);
            expect(walletSetupNeedsPinGate(route, 'hydrating')).toBe(true);
            expect(walletSetupNeedsPinGate(route, 'storage-error')).toBe(true);
            expect(walletSetupNeedsPinGate(route, 'enabled')).toBe(false);
        }
    });

    it('never gates flows that put no secret on the device', () => {
        for (const route of ['ConnectLedger', 'WatchAccount', 'WalletSuccess'] as const) {
            expect(walletSetupNeedsPinGate(route, 'disabled')).toBe(false);
        }
    });
});
