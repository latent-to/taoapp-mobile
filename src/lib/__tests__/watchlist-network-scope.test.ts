type MockScope = {
    generation: number;
    genesisHash: string;
    backendIdentity: string;
    customSessionId: string | null;
    persistence: 'persistent' | 'memory-only';
};

let mockActiveScope: MockScope = {
    generation: 1,
    genesisHash: 'finney',
    backendIdentity: 'api',
    customSessionId: null,
    persistence: 'persistent',
};

jest.mock('../network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ ...mockActiveScope }),
    genesisCacheKey: (scope: MockScope, ...parts: Array<string | number>) =>
        (scope.customSessionId
            ? ['custom', scope.customSessionId, scope.genesisHash, scope.generation, ...parts]
            : [scope.genesisHash, ...parts]
        ).join(':'),
    isNetworkCacheScopeActive: (scope: typeof mockActiveScope) =>
        scope.generation === mockActiveScope.generation &&
        scope.genesisHash === mockActiveScope.genesisHash &&
        scope.customSessionId === mockActiveScope.customSessionId,
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(), setItem: jest.fn() },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    disposeCustomWatchlistSession,
    loadSubnetWatchlist,
    toggleSubnetWatchlist,
} from '../watchlist';

describe('watchlist network operation scope', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockActiveScope = {
            generation: 1,
            genesisHash: 'finney',
            backendIdentity: 'api',
            customSessionId: null,
            persistence: 'persistent',
        };
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('does not write a Finney read into Testnet after a deferred scope switch', async () => {
        let resolveRead!: (value: string | null) => void;
        (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(
            () =>
                new Promise<string | null>(resolve => {
                    resolveRead = resolve;
                })
        );
        mockActiveScope = {
            generation: 1,
            genesisHash: 'finney',
            backendIdentity: 'api',
            customSessionId: null,
            persistence: 'persistent',
        };
        const operation = toggleSubnetWatchlist(2);
        await Promise.resolve();
        await Promise.resolve();
        mockActiveScope = {
            generation: 2,
            genesisHash: 'testnet',
            backendIdentity: 'none',
            customSessionId: null,
            persistence: 'persistent',
        };
        resolveRead('[1]');

        await expect(operation).resolves.toMatchObject({ ok: false, netuids: [1] });
        expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    });

    it('captures scope before waiting behind an already queued write', async () => {
        let resolveFirstRead!: (value: string | null) => void;
        (AsyncStorage.getItem as jest.Mock)
            .mockImplementationOnce(
                () =>
                    new Promise<string | null>(resolve => {
                        resolveFirstRead = resolve;
                    })
            )
            .mockResolvedValueOnce('[]');

        const first = toggleSubnetWatchlist(1);
        const queued = toggleSubnetWatchlist(2);
        await Promise.resolve();
        await Promise.resolve();
        mockActiveScope = {
            generation: 2,
            genesisHash: 'testnet',
            backendIdentity: 'none',
            customSessionId: null,
            persistence: 'persistent',
        };
        resolveFirstRead('[]');

        await expect(first).resolves.toMatchObject({ ok: false });
        await expect(queued).resolves.toMatchObject({ ok: false });
        expect(AsyncStorage.getItem).toHaveBeenNthCalledWith(2, 'finney:subnet_watchlist:v1');
        expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    });

    it('reads the network that was active when the read was asked for', async () => {
        let resolveToggleRead!: (value: string | null) => void;
        (AsyncStorage.getItem as jest.Mock)
            .mockImplementationOnce(
                () =>
                    new Promise<string | null>(resolve => {
                        resolveToggleRead = resolve;
                    })
            )
            .mockResolvedValueOnce('[4]');

        const toggle = toggleSubnetWatchlist(1);
        const read = loadSubnetWatchlist();
        await Promise.resolve();
        mockActiveScope = {
            generation: 2,
            genesisHash: 'testnet',
            backendIdentity: 'none',
            customSessionId: null,
            persistence: 'persistent',
        };
        resolveToggleRead('[]');

        await toggle;
        await expect(read).resolves.toEqual([4]);
        expect(AsyncStorage.getItem).toHaveBeenNthCalledWith(2, 'finney:subnet_watchlist:v1');
    });

    it('keeps Custom watchlists in the generation-scoped memory store', async () => {
        mockActiveScope = {
            generation: 7,
            genesisHash: 'known-finney-genesis',
            backendIdentity: 'none',
            customSessionId: 'session-a',
            persistence: 'memory-only',
        };

        await expect(toggleSubnetWatchlist(9)).resolves.toMatchObject({
            ok: true,
            netuids: [9],
        });

        expect(AsyncStorage.getItem).not.toHaveBeenCalled();
        expect(AsyncStorage.setItem).not.toHaveBeenCalled();

        disposeCustomWatchlistSession('session-a');

        await expect(loadSubnetWatchlist()).resolves.toEqual([]);
    });
});
