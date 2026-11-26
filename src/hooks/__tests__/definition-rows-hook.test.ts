/**
 * Rows for kept definitions are listed once per network session, only while the app is
 * unlocked and on a verified network; a listing that fails is tried again.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
        useState: (initial: unknown) => mockHarness.useState(initial),
    };
});
let mockLock: { status: string; session?: string } = { status: 'disabled' };
jest.mock('@/src/contexts/AppLockContext', () => ({ useAppLock: () => ({ state: mockLock }) }));
let mockGeneration = 1;
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
const mockReload = jest.fn(async () => undefined);
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ isHydrated: true, reloadWallets: mockReload }),
}));
let mockScope = {
    genesisHash: '0xg',
    backendIdentity: 'none',
    customSessionId: null as string | null,
};
let mockVerified = true;
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
    isNetworkCacheScopeActive: () => true,
    isNetworkCacheScopeVerified: () => mockVerified,
    writeRefusalOf: () => null,
    registerSessionKeyedCaches: () => undefined,
}));
const mockList = jest.fn();
jest.mock('@/src/lib/definition-rows', () => ({
    listDefinitionRows: (...args: unknown[]) => mockList(...args),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadRecoveryPackage: async () => ({}),
    loadScopedRecoveryPackage: async () => ({}),
}));
jest.mock('@/src/lib/wallet-store', () => ({ getWallets: async () => [] }));
jest.mock('@/src/lib/proxy-relations', () => ({
    publicKeyOf: (a: string) => a,
    readProxies: jest.fn(),
}));
let mockConnect: () => Promise<void> = async () => undefined;
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        getProxyFilterTable: async () => ({ types: [{ name: 'Any', index: 0 }] }),
        ensureConnected: () => mockConnect(),
    }),
}));

const { useDefinitionRows } =
    require('@/src/hooks/useDefinitionRows') as typeof import('@/src/hooks/useDefinitionRows');

describe('listing rows for kept definitions', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockLock = { status: 'disabled' };
        mockVerified = true;
        mockConnect = async () => undefined;
        mockList.mockReset();
        mockList.mockResolvedValue([]);
        mockReload.mockClear();
    });
    afterEach(() => mockHarness.unmount());

    it('lists once per network session, and reloads the rows only when it wrote one', async () => {
        mockScope = { genesisHash: '0xa', backendIdentity: 'none', customSessionId: null };
        mockList.mockResolvedValue([{ id: 'row' }]);
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        expect(mockList).toHaveBeenCalledTimes(1);
        expect(mockList.mock.calls[0][0]).toMatchObject({ genesis: '0xa' });
        expect(mockReload).toHaveBeenCalledTimes(1);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        expect(mockList).toHaveBeenCalledTimes(1);
        // Another session lists again.
        mockScope = { genesisHash: '0xa', backendIdentity: 'none', customSessionId: 'custom-2' };
        mockGeneration += 1;
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        expect(mockList).toHaveBeenCalledTimes(2);
    });

    it('waits for the unlock and a verified network', async () => {
        mockScope = { genesisHash: '0xb', backendIdentity: 'none', customSessionId: null };
        mockLock = { status: 'enabled', session: 'locked' };
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockLock = { status: 'enabled', session: 'unlocked' };
        mockVerified = false;
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        expect(mockList).not.toHaveBeenCalled();
    });

    it('lists once a cold start verifies its network, with no new generation', async () => {
        mockScope = { genesisHash: '0xd', backendIdentity: 'none', customSessionId: null };
        mockVerified = false;
        let answer!: () => void;
        mockConnect = () =>
            new Promise<void>(resolve => {
                answer = resolve;
            });
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        expect(mockList).not.toHaveBeenCalled();
        mockVerified = true;
        answer();
        await mockHarness.flush();
        expect(mockList).toHaveBeenCalledTimes(1);
        expect(mockList.mock.calls[0][0]).toMatchObject({ genesis: '0xd' });
    });

    it('does not list when the node answers but the network is still not verified', async () => {
        mockScope = { genesisHash: '0xe', backendIdentity: 'none', customSessionId: null };
        mockVerified = false;
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        await mockHarness.flush();
        expect(mockList).not.toHaveBeenCalled();
    });

    it('tries a failed listing again next time', async () => {
        mockScope = { genesisHash: '0xc', backendIdentity: 'none', customSessionId: null };
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockList.mockRejectedValueOnce(new Error('node gone'));
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDefinitionRows());
        await mockHarness.flush();
        expect(mockList).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });
});
