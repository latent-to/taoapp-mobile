import {
    resolveWalletPageStatus,
    shouldShowWalletHeaderBalance,
    type WalletPageStatus,
    type WalletSnapshotSourceInput,
} from '../wallet/page-status';

const walletSource = (
    overrides: Partial<WalletSnapshotSourceInput> = {}
): WalletSnapshotSourceInput => ({
    walletHydrated: true,
    hasActiveWallet: true,
    hasVisibleCurrentSnapshot: false,
    liveReadFailed: false,
    ...overrides,
});

describe('resolveWalletPageStatus', () => {
    it('loads until wallet hydration settles', () => {
        expect(
            resolveWalletPageStatus(
                walletSource({
                    walletHydrated: false,
                    hasActiveWallet: false,
                    liveReadFailed: true,
                })
            )
        ).toEqual({ kind: 'loading' });
    });

    it('is ready after hydration when no active wallet is selected', () => {
        expect(
            resolveWalletPageStatus(
                walletSource({
                    hasActiveWallet: false,
                    liveReadFailed: true,
                })
            )
        ).toEqual({ kind: 'ready' });
    });

    it('loads while waiting for the first owner-qualified snapshot', () => {
        expect(resolveWalletPageStatus(walletSource())).toEqual({ kind: 'loading' });
    });

    it('fails only when the current live read failed and no snapshot is visible', () => {
        expect(resolveWalletPageStatus(walletSource({ liveReadFailed: true }))).toEqual({
            kind: 'failed',
            retry: 'portfolio',
        });
    });

    it('stays ready with restored/live snapshot data even if live refresh fails', () => {
        expect(
            resolveWalletPageStatus(
                walletSource({ hasVisibleCurrentSnapshot: true, liveReadFailed: true })
            )
        ).toEqual({ kind: 'ready' });
    });
});

describe('shouldShowWalletHeaderBalance', () => {
    const ready: WalletPageStatus = { kind: 'ready' };
    const loading: WalletPageStatus = { kind: 'loading' };

    it('requires readiness, active wallet, and owner-qualified visible snapshot', () => {
        expect(
            shouldShowWalletHeaderBalance({
                pageStatus: ready,
                hasActiveWallet: true,
                hasVisibleCurrentSnapshot: true,
            })
        ).toBe(true);
        expect(
            shouldShowWalletHeaderBalance({
                pageStatus: ready,
                hasActiveWallet: false,
                hasVisibleCurrentSnapshot: true,
            })
        ).toBe(false);
        expect(
            shouldShowWalletHeaderBalance({
                pageStatus: ready,
                hasActiveWallet: true,
                hasVisibleCurrentSnapshot: false,
            })
        ).toBe(false);
        expect(
            shouldShowWalletHeaderBalance({
                pageStatus: loading,
                hasActiveWallet: true,
                hasVisibleCurrentSnapshot: true,
            })
        ).toBe(false);
    });
});
