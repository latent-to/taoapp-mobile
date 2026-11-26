/**
 * A kept definition becomes a row only on a route proven on the chain now: the listing asks
 * `proveFullControl` through the active client with what it was given, and a read that fails
 * proves nothing — the account stays a definition until the next session.
 */
const mockClient = {
    getProxyFilterTable: async () => ({ types: [] }),
    getFinalizedBlockHash: async () => '0xhead',
    pinnedStateReader: async () => ({}),
};
const mockList = jest.fn(async (_input: any) => []);
const mockProve = jest.fn();

jest.mock('@/src/contexts/AppLockContext', () => ({ useAppLock: jest.fn() }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: jest.fn() }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: jest.fn() }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: '0xg' }),
    isNetworkCacheScopeVerified: () => true,
    writeRefusalOf: () => null,
}));
jest.mock('@/src/lib/definition-rows', () => ({
    listDefinitionRows: (input: unknown) => mockList(input),
    proveFullControl: (...args: unknown[]) => mockProve(...args),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadScopedRecoveryPackage: async () => ({}),
}));
jest.mock('@/src/lib/wallet-store', () => ({ getWallets: async () => [] }));
jest.mock('@/src/lib/proxy-relations', () => ({
    publicKeyOf: (a: string) => a,
    readProxies: jest.fn(),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockClient,
}));

const { listDefinitionRowsHere } =
    require('@/src/hooks/useDefinitionRows') as typeof import('@/src/hooks/useDefinitionRows');

async function provesRoute() {
    await listDefinitionRowsHere();
    return mockList.mock.calls[0][0].chain.provesRoute as (
        target: string,
        rows: readonly unknown[],
        options?: { throughProxies?: boolean }
    ) => Promise<boolean>;
}

beforeEach(() => {
    mockList.mockClear();
    mockProve.mockReset();
});

describe('the route proof a kept definition becomes a row on', () => {
    it('asks the chain through the active client, with the target, rows and options given', async () => {
        mockProve.mockResolvedValue(true);
        const proves = await provesRoute();
        const rows = [{ id: 'k' }];
        await expect(proves('5Pure', rows, { throughProxies: true })).resolves.toBe(true);
        expect(mockProve.mock.calls).toEqual([
            [mockClient, '5Pure', rows, { throughProxies: true }],
        ]);
        mockProve.mockResolvedValue(false);
        await expect(proves('5Pure', rows)).resolves.toBe(false);
    });

    it('proves nothing when the read fails', async () => {
        mockProve.mockRejectedValue(new Error('node gone'));
        const proves = await provesRoute();
        await expect(proves('5Pure', [])).resolves.toBe(false);
    });
});
