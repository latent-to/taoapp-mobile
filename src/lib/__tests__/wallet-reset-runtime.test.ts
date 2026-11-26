/**
 * The factory reset the app actually runs: every WalletConnect session the SDK holds is ended
 * before the secure data goes, from Settings and from the lock screen alike. How the sessions are
 * ended is dapp-wallet-service.test.ts's; here the reset must ask for it. Driven through the real
 * runtime and the real reset; the stores it empties are the doubles.
 */
const mockOrder: string[] = [];
const mockDisconnectAll = jest.fn(async () => {
    mockOrder.push('walletconnect');
});
const mockDeleteSecrets = jest.fn(async (_ids: string[]) => {
    mockOrder.push('secrets');
});
const mockReload = jest.fn(async (_reason: string) => undefined);

jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({
    disconnectAllSessionsForReset: () => mockDisconnectAll(),
}));
jest.mock('@/src/lib/in-app-wallet', () => ({
    deleteTrackedWalletSecretsForReset: (ids: string[]) => mockDeleteSecrets(ids),
}));
jest.mock('@/src/lib/wallet-store', () => ({
    getWallets: async () => [{ id: 'w1', source: 'created', address: '5Address' }],
}));
jest.mock('@/src/lib/auth-storage', () => ({ clearAuthToken: async () => undefined }));
jest.mock('@/src/lib/app-lock-preference', () => ({
    appLockPreferenceRepository: { reset: async () => ({ ok: true }) },
    deleteAppLockSubSettings: async () => undefined,
}));
jest.mock('@/src/lib/app-lock-pin', () => ({
    appLockPinRepository: {
        deleteRecord: async () => ({ ok: true }),
        deleteAttempts: async () => ({ ok: true }),
    },
}));
jest.mock('@/src/lib/app-lock-biometric', () => ({
    appLockBiometricTokenClient: { remove: async () => ({ ok: true }) },
}));
jest.mock('@/src/lib/app-icon', () => ({ appIconSwitch: () => null }));
jest.mock('@/src/lib/wallet-reset-pending', () => ({
    stagePendingWalletReset: async () => undefined,
}));
jest.mock('expo', () => ({ reloadAppAsync: (reason: string) => mockReload(reason) }));

const { resetWalletData, resetWalletDataFromLockScreen } =
    require('../wallet-reset-runtime') as typeof import('../wallet-reset-runtime');

beforeEach(() => {
    mockOrder.length = 0;
    mockDisconnectAll.mockClear();
    mockDeleteSecrets.mockClear();
    mockReload.mockClear();
});

describe('the factory reset the app runs', () => {
    it('ends every WalletConnect session before the secure data goes', async () => {
        await resetWalletData({ clearWatchPrivateData: async () => undefined });
        expect(mockDisconnectAll).toHaveBeenCalledTimes(1);
        expect(mockDeleteSecrets).toHaveBeenCalledWith(['w1']);
        expect(mockOrder).toEqual(['walletconnect', 'secrets']);
        expect(mockReload).toHaveBeenCalledTimes(1);
    });

    it('ends them on the reset from the lock screen too', async () => {
        await resetWalletDataFromLockScreen();
        expect(mockDisconnectAll).toHaveBeenCalledTimes(1);
    });
});
