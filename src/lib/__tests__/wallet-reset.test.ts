import {
    createWalletReset,
    isWalletResetConfirmed,
    WalletResetError,
    type WalletResetDependencies,
} from '../wallet-reset';

function dependencies(
    overrides: Partial<jest.Mocked<WalletResetDependencies>> = {}
): jest.Mocked<WalletResetDependencies> {
    return {
        getWallets: jest.fn().mockResolvedValue([
            { id: 'local-1', source: 'created', address: '5Local' },
            { id: 'ledger-1', source: 'ledger', address: '5Ledger' },
            { id: 'watch-1', source: 'viewonly', address: '5Watch' },
        ]),
        deleteTrackedInAppWalletSecrets: jest.fn().mockResolvedValue(undefined),
        endWalletConnectSessions: jest.fn().mockResolvedValue(undefined),
        clearAuthToken: jest.fn().mockResolvedValue(undefined),
        clearAppLockPreference: jest.fn().mockResolvedValue(undefined),
        clearAppLockPinData: jest.fn().mockResolvedValue(undefined),
        resetAppIcon: jest.fn().mockResolvedValue(undefined),
        stageAppReset: jest.fn().mockResolvedValue(undefined),
        reloadApp: jest.fn().mockResolvedValue(undefined),
        logCleanupFailure: jest.fn(),
        ...overrides,
    } as jest.Mocked<WalletResetDependencies>;
}

describe('wallet factory reset', () => {
    it('requires the exact destructive confirmation phrase', () => {
        expect(isWalletResetConfirmed('DELETE')).toBe(true);
        expect(isWalletResetConfirmed(' DELETE ')).toBe(true);
        expect(isWalletResetConfirmed('delete')).toBe(false);
        expect(isWalletResetConfirmed('DELETE ALL')).toBe(false);
    });

    it('clears external sessions, tracked secrets, app data, and restarts into onboarding', async () => {
        const deps = dependencies();
        const clearWatchPrivateData = jest.fn().mockResolvedValue(undefined);

        await createWalletReset(deps)({ clearWatchPrivateData });

        expect(clearWatchPrivateData).toHaveBeenCalledTimes(1);
        expect(deps.endWalletConnectSessions).toHaveBeenCalledTimes(1);
        expect(deps.deleteTrackedInAppWalletSecrets).toHaveBeenCalledTimes(1);
        expect(deps.deleteTrackedInAppWalletSecrets).toHaveBeenCalledWith(['local-1']);
        expect(deps.clearAuthToken).toHaveBeenCalledTimes(1);
        expect(deps.clearAppLockPreference).toHaveBeenCalledTimes(1);
        expect(deps.clearAppLockPinData).toHaveBeenCalledTimes(1);
        expect(deps.resetAppIcon).toHaveBeenCalledTimes(1);
        expect(deps.stageAppReset).toHaveBeenCalledTimes(1);
        expect(deps.reloadApp).toHaveBeenCalledTimes(1);
        expect(deps.logCleanupFailure).not.toHaveBeenCalled();

        expect(deps.stageAppReset.mock.invocationCallOrder[0]).toBeGreaterThan(
            deps.deleteTrackedInAppWalletSecrets.mock.invocationCallOrder[0]
        );
        expect(deps.reloadApp.mock.invocationCallOrder[0]).toBeGreaterThan(
            deps.stageAppReset.mock.invocationCallOrder[0]
        );
    });

    it('finishes the reset even when the icon cannot be restored', async () => {
        const deps = dependencies({
            resetAppIcon: jest.fn().mockRejectedValue(new Error('icon gone')),
        });

        await createWalletReset(deps)({
            clearWatchPrivateData: jest.fn().mockResolvedValue(undefined),
        });

        expect(deps.stageAppReset).toHaveBeenCalledTimes(1);
        expect(deps.reloadApp).toHaveBeenCalledTimes(1);
        expect(deps.logCleanupFailure).toHaveBeenCalledWith('app icon', expect.any(Error));
    });

    it('restores the icon only once the journal is staged', async () => {
        // The secure barrier already deleted the lock flag; a kill during the
        // icon's system alert must land on a launch that still finalizes the
        // wipe — so the journal goes first, the icon after, the reload last.
        const deps = dependencies();

        await createWalletReset(deps)({
            clearWatchPrivateData: jest.fn().mockResolvedValue(undefined),
        });

        expect(deps.resetAppIcon.mock.invocationCallOrder[0]).toBeGreaterThan(
            deps.stageAppReset.mock.invocationCallOrder[0]
        );
        expect(deps.reloadApp.mock.invocationCallOrder[0]).toBeGreaterThan(
            deps.resetAppIcon.mock.invocationCallOrder[0]
        );
    });

    it('does not clear app storage when any protected deletion fails', async () => {
        const deps = dependencies({
            deleteTrackedInAppWalletSecrets: jest
                .fn()
                .mockRejectedValue(new Error('keychain unavailable')),
        });

        await expect(
            createWalletReset(deps)({
                clearWatchPrivateData: jest.fn().mockResolvedValue(undefined),
            })
        ).rejects.toEqual(new WalletResetError('secure-data'));

        expect(deps.clearAuthToken).toHaveBeenCalledTimes(1);
        expect(deps.clearAppLockPreference).toHaveBeenCalledTimes(1);
        expect(deps.stageAppReset).not.toHaveBeenCalled();
        expect(deps.reloadApp).not.toHaveBeenCalled();
    });

    it('treats remote session and Watch cleanup as best-effort after recording the failure', async () => {
        const deps = dependencies({
            endWalletConnectSessions: jest
                .fn()
                .mockRejectedValue(new Error('remote wallet unavailable')),
        });

        await createWalletReset(deps)({
            clearWatchPrivateData: jest.fn().mockRejectedValue(new Error('watch unavailable')),
        });

        expect(deps.logCleanupFailure).toHaveBeenCalledWith(
            'Apple Watch privacy',
            expect.any(Error)
        );
        expect(deps.logCleanupFailure).toHaveBeenCalledWith(
            'WalletConnect sessions',
            expect.any(Error)
        );
        expect(deps.stageAppReset).toHaveBeenCalledTimes(1);
        expect(deps.reloadApp).toHaveBeenCalledTimes(1);
    });

    it('does not let an external cleanup hang block a local reset', async () => {
        jest.useFakeTimers();
        try {
            const deps = dependencies();
            const reset = createWalletReset(deps)({
                clearWatchPrivateData: jest.fn(() => new Promise<void>(() => {})),
            });

            await jest.advanceTimersByTimeAsync(3_000);
            await reset;

            expect(deps.logCleanupFailure).toHaveBeenCalledWith(
                'Apple Watch privacy',
                expect.any(Error)
            );
            expect(deps.stageAppReset).toHaveBeenCalledTimes(1);
            expect(deps.reloadApp).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([
        ['reset-staging', 'stageAppReset'],
        ['reload', 'reloadApp'],
    ] as const)('reports the exact committed failure stage: %s', async (stage, method) => {
        const deps = dependencies({
            [method]: jest.fn().mockRejectedValue(new Error(`${stage} failed`)),
        });

        await expect(
            createWalletReset(deps)({
                clearWatchPrivateData: jest.fn().mockResolvedValue(undefined),
            })
        ).rejects.toEqual(new WalletResetError(stage));
    });
});
