type Scope = { generation: number; genesisHash: string; backendIdentity: string };

let mockScope: Scope;
let mockFetchValidatorIdentities: jest.Mock;

jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ ...mockScope }),
    isNetworkCacheScopeActive: (scope: Scope) =>
        scope.generation === mockScope.generation &&
        scope.genesisHash === mockScope.genesisHash &&
        scope.backendIdentity === mockScope.backendIdentity,
    networkCacheKey: (scope: Scope, ...parts: Array<string | number>) =>
        [scope.genesisHash, scope.backendIdentity, ...parts].join(':'),
    genesisCacheKey: (scope: Scope, ...parts: Array<string | number>) =>
        [scope.genesisHash, ...parts].join(':'),
    // The identity feed reaches the disk cache, which registers itself for custom
    // sessions; without these the module graph would not even load here.
    registerCustomSessionCache: () => undefined,
    deleteCustomSessionEntries: () => undefined,
}));

jest.mock('@/src/lib/tao-api-service', () => ({
    fetchValidatorIdentities: () => mockFetchValidatorIdentities(),
}));

let mockBackend: boolean | null = true;
const mockChainIdentities = jest.fn();
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClientBoundaryState: () => ({
        profile:
            mockBackend === null ? undefined : { capabilities: { backendAnalytics: mockBackend } },
    }),
    getActiveSubtensorClient: () => ({
        ensureConnected: async () => undefined,
        getValidatorIdentitiesFromChain: (hotkeys: string[]) => mockChainIdentities(hotkeys),
    }),
}));

describe('the identity directory, through its feed', () => {
    beforeEach(() => {
        jest.resetModules();
        mockScope = { generation: 1, genesisHash: '0xfinney', backendIdentity: 'api-finney' };
        mockBackend = true;
        mockChainIdentities.mockReset();
        mockFetchValidatorIdentities = jest.fn(async () => [
            { hotkey: '5a', name: 'Taostats', image: 'https://example.com/a.png' },
        ]);
    });

    function loader() {
        return {
            ...(require('@/src/lib/validators-data') as typeof import('@/src/lib/validators-data')),
            ...(require('@/src/backendless/identities') as typeof import('@/src/backendless/identities')),
        };
    }

    it('reads names out of the directory', async () => {
        const { loadValidatorIdentityNames } = loader();
        await expect(loadValidatorIdentityNames(['5a'])).resolves.toEqual(
            new Map([['5a', 'Taostats']])
        );
    });

    it('keeps the logo the directory carries', async () => {
        const { loadValidatorIdentities } = loader();
        await expect(loadValidatorIdentities()).resolves.toEqual([
            { hotkey: '5a', name: 'Taostats', image: 'https://example.com/a.png' },
        ]);
    });

    it('asks the backend once, however many callers want the directory', async () => {
        const { loadValidatorIdentities, loadValidatorIdentityNames } = loader();
        await Promise.all([
            loadValidatorIdentities(),
            loadValidatorIdentityNames(['5a']),
            loadValidatorIdentities(),
        ]);
        await loadValidatorIdentityNames(['5a']);
        expect(mockFetchValidatorIdentities).toHaveBeenCalledTimes(1);
    });

    it('does not keep a failure: the next caller asks again', async () => {
        mockFetchValidatorIdentities.mockRejectedValueOnce(new Error('offline'));
        const { loadValidatorIdentityNames } = loader();

        await expect(loadValidatorIdentityNames(['5a'])).resolves.toEqual(new Map());

        await expect(loadValidatorIdentityNames(['5a'])).resolves.toEqual(
            new Map([['5a', 'Taostats']])
        );
        expect(mockFetchValidatorIdentities).toHaveBeenCalledTimes(2);
    });

    it('does not carry names from one network to another', async () => {
        const { loadValidatorIdentityNames } = loader();
        await loadValidatorIdentityNames(['5a']);

        mockScope = { generation: 2, genesisHash: '0xtestnet', backendIdentity: 'api-testnet' };
        mockFetchValidatorIdentities.mockResolvedValue([{ hotkey: '5b', name: 'Other' }]);
        await expect(loadValidatorIdentityNames(['5a'])).resolves.toEqual(
            new Map([['5b', 'Other']])
        );
    });

    it('without a backend reads only the hotkeys asked for, from the chain', async () => {
        mockBackend = false;
        mockChainIdentities.mockResolvedValue([{ hotkey: '5c', name: 'Chain name', image: '' }]);
        const { loadValidatorIdentityNames } = loader();
        await expect(loadValidatorIdentityNames(['5c', '5c'])).resolves.toEqual(
            new Map([['5c', 'Chain name']])
        );
        expect(mockChainIdentities).toHaveBeenCalledWith(['5c']);
        expect(mockFetchValidatorIdentities).not.toHaveBeenCalled();
        await expect(loadValidatorIdentityNames([])).resolves.toEqual(new Map());
        expect(mockChainIdentities).toHaveBeenCalledTimes(1);
    });

    it('reads nothing before the network is known: every row keeps its hotkey', async () => {
        mockBackend = null;
        const { loadValidatorIdentityNames } = loader();
        await expect(loadValidatorIdentityNames(['5a'])).resolves.toEqual(new Map());
        expect(mockFetchValidatorIdentities).not.toHaveBeenCalled();
        expect(mockChainIdentities).not.toHaveBeenCalled();
    });
});
