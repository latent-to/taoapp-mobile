let mockBoundaryState: any;

jest.mock('../subtensor-client-owner', () => ({
    getActiveSubtensorClientBoundaryState: () => mockBoundaryState,
}));
jest.mock('@walletconnect/sign-client', () => ({
    __esModule: true,
    default: { init: jest.fn() },
}));
jest.mock('@/src/config/env', () => ({
    ENV: { WALLETCONNECT_PROJECT_ID: 'test-project-id' },
}));
jest.mock('@/src/config/api.config', () => ({
    API_CONFIG: {
        BASE_URL: 'https://api.example.test',
        MCP_SERVER_URL: 'https://mcp.example.test',
        TIMEOUT: 1000,
        API_KEY: '',
        MAX_RETRIES: 0,
        RETRY_DELAY: 0,
    },
    validateApiConfig: jest.fn(),
    getEndpointUrl: (path: string) => path,
}));
jest.mock('../auth-storage', () => ({
    getAuthToken: jest.fn(async () => null),
    clearAuthToken: jest.fn(async () => undefined),
}));

import SignClient from '@walletconnect/sign-client';
import { getSignClient, resetSignClientForTests } from '@/src/lib/walletconnect/sign-client';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { apiClient } from '../api-client';
import { streamChatMessage } from '../mcp-client';
import { fetchCurrentTaoMetricsStrict, sendMCPMessage } from '../tao-api-service';
import { submitViaRelay } from '../relay-client';
import {
    executeActiveNetworkCapability,
    effectiveNetworkPreference,
    NetworkCapabilityUnavailableError,
} from '../network-boundaries';
import {
    getActiveNotificationPresentation,
    isNotificationResponseUnprocessed,
    navigateFromActiveNotification,
} from '../push-network-boundaries';

const setNetwork = (networkId: 'finney' | 'testnet') => {
    const profile = TAO_NETWORK_PROFILES[networkId];
    mockBoundaryState = {
        networkId,
        profile,
        generation: networkId === 'finney' ? 1 : 2,
        verifiedGenesisHash: profile.expectedGenesisHash,
    };
};

describe('network execution boundaries', () => {
    const originalFetch = global.fetch;
    const originalXhr = global.XMLHttpRequest;

    beforeEach(() => {
        (global as any).__DEV__ = false;
        // The client is shared app-wide; each test starts from a cold one.
        resetSignClientForTests();
    });

    afterEach(() => {
        global.fetch = originalFetch;
        global.XMLHttpRequest = originalXhr;
        jest.clearAllMocks();
    });

    it('blocks Testnet before Axios transport and allows Finney', async () => {
        const adapter = jest.fn(async config => ({
            data: { ok: true },
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
        }));
        setNetwork('testnet');
        await expect(apiClient.get('/boundary', { adapter })).rejects.toBeInstanceOf(
            NetworkCapabilityUnavailableError
        );
        expect(adapter).not.toHaveBeenCalled();

        setNetwork('finney');
        await expect(apiClient.get('/boundary', { adapter })).resolves.toMatchObject({
            status: 200,
        });
        expect(adapter).toHaveBeenCalledTimes(1);
    });

    it('lets the TAO price through on Testnet while the backend stays blocked', async () => {
        const adapter = jest.fn(async config => ({
            data: { ok: true },
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
        }));
        setNetwork('testnet');

        await expect(
            apiClient.get('/api/beta/current', { adapter, networkCapability: 'taoUsd' })
        ).resolves.toMatchObject({ status: 200 });
        await expect(
            apiClient.get('/api/beta/subnet_screener', { adapter })
        ).rejects.toBeInstanceOf(NetworkCapabilityUnavailableError);
        expect(adapter).toHaveBeenCalledTimes(1);
        // The app's own price read asks for exactly that capability, not the backend's: it goes
        // through on Testnet.
        const answer = jest.fn(async (config: any) => ({
            data: { price: 400, percent_change_24h: 1.5, timestamp: '2026-11-06T00:00:00Z' },
            status: 200,
            statusText: 'OK',
            headers: {},
            config,
        }));
        const transport = apiClient.defaults.adapter;
        apiClient.defaults.adapter = answer;
        try {
            await expect(fetchCurrentTaoMetricsStrict()).resolves.toMatchObject({ price: 400 });
        } finally {
            apiClient.defaults.adapter = transport;
        }
        expect(answer).toHaveBeenCalledWith(
            expect.objectContaining({ url: '/api/beta/current', networkCapability: 'taoUsd' })
        );
    });

    it('blocks both MCP boundaries before XHR or fetch', async () => {
        const xhr = jest.fn();
        const fetchSpy = jest.fn();
        global.XMLHttpRequest = xhr as any;
        global.fetch = fetchSpy as any;
        setNetwork('testnet');

        await expect(streamChatMessage({} as any, jest.fn())).rejects.toBeInstanceOf(
            NetworkCapabilityUnavailableError
        );
        await expect(sendMCPMessage({} as any)).rejects.toBeInstanceOf(
            NetworkCapabilityUnavailableError
        );
        expect(xhr).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('has no relay to reach on Testnet', () => {
        // The relay is described by the profile, so a network without one cannot be asked:
        // there is no endpoint to pass. Encryption itself works on every chain; only the
        // relay is ours to deploy.
        expect(TAO_NETWORK_PROFILES.testnet.relay).toBeNull();
    });

    it('reaches only the relay its own profile names', async () => {
        const fetchSpy = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, submission_id: 's', block_hash: '0x1' }),
        });
        global.fetch = fetchSpy as any;
        const relay = TAO_NETWORK_PROFILES.finney.relay!;

        await submitViaRelay({ author: 'a', ciphertext: '0x' }, relay);

        expect(fetchSpy).toHaveBeenCalledWith(relay.url, expect.anything());
    });

    it('blocks push before its native entry point while TAO-USD runs everywhere', () => {
        const pushOperation = jest.fn();
        const taoUsdOperation = jest.fn();
        setNetwork('testnet');

        expect(() => executeActiveNetworkCapability('push', pushOperation)).toThrow(
            NetworkCapabilityUnavailableError
        );
        expect(pushOperation).not.toHaveBeenCalled();
        // The USD price is chain-independent; Testnet fetches it like Finney.
        executeActiveNetworkCapability('taoUsd', taoUsdOperation);
        expect(taoUsdOperation).toHaveBeenCalledTimes(1);

        setNetwork('finney');
        executeActiveNetworkCapability('push', pushOperation);
        executeActiveNetworkCapability('taoUsd', taoUsdOperation);
        expect(pushOperation).toHaveBeenCalledTimes(1);
        expect(taoUsdOperation).toHaveBeenCalledTimes(2);
    });

    it('single-flights concurrent cold WalletConnect initialization', async () => {
        let resolveInit!: (client: any) => void;
        const client = { session: { getAll: () => [] } };
        (SignClient.init as jest.Mock).mockReturnValueOnce(
            new Promise(resolve => {
                resolveInit = resolve;
            })
        );

        const first = getSignClient();
        const second = getSignClient();
        await Promise.resolve();
        expect(SignClient.init).toHaveBeenCalledTimes(1);

        resolveInit(client);
        await expect(first).resolves.toBe(client);
        await expect(second).resolves.toBe(client);
        await expect(getSignClient()).resolves.toBe(client);
        expect(SignClient.init).toHaveBeenCalledTimes(1);
    });

    it('clears a rejected WalletConnect init so a later cold retry can succeed', async () => {
        const client = { session: { getAll: () => [] } };
        (SignClient.init as jest.Mock)
            .mockRejectedValueOnce(new Error('relay unavailable'))
            .mockResolvedValueOnce(client);

        await expect(getSignClient()).rejects.toThrow('relay unavailable');
        await expect(getSignClient()).resolves.toBe(client);
        expect(SignClient.init).toHaveBeenCalledTimes(2);
    });

    it('keeps requested preferences intact while deriving unavailable Testnet behavior', () => {
        const requestedPush = true;
        expect(
            effectiveNetworkPreference(
                TAO_NETWORK_PROFILES.testnet.capabilities,
                'push',
                requestedPush
            )
        ).toBe(false);
        expect(requestedPush).toBe(true);
        expect(
            effectiveNetworkPreference(
                TAO_NETWORK_PROFILES.finney.capabilities,
                'push',
                requestedPush
            )
        ).toBe(true);
        // The USD preference passes through on both networks: Testnet prices in USD too.
        expect(
            effectiveNetworkPreference(TAO_NETWORK_PROFILES.testnet.capabilities, 'taoUsd', true)
        ).toBe(true);
    });

    it('drops deferred Finney notification navigation after switching to Testnet', async () => {
        setNetwork('finney');
        let resolveSubnets!: (value: any[]) => void;
        const navigate = jest.fn();
        const navigation = navigateFromActiveNotification(
            { screen: 'SubnetDetail', netuid: 7 },
            {
                fetchSubnets: () =>
                    new Promise(resolve => {
                        resolveSubnets = resolve;
                    }),
                isNavigationReady: () => true,
                navigate,
            }
        );
        await Promise.resolve();
        setNetwork('testnet');
        resolveSubnets([{ netuid: 7, subnet_name: 'Finney subnet' }]);

        await expect(navigation).resolves.toBe(false);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('makes an installed Finney notification handler suppress presentation on Testnet', async () => {
        const installedHandler = async () => getActiveNotificationPresentation();
        setNetwork('finney');
        await expect(installedHandler()).resolves.toMatchObject({
            shouldShowAlert: true,
            shouldPlaySound: true,
            shouldSetBadge: true,
            shouldShowBanner: true,
            shouldShowList: true,
        });

        setNetwork('testnet');
        await expect(installedHandler()).resolves.toMatchObject({
            shouldShowAlert: false,
            shouldPlaySound: false,
            shouldSetBadge: false,
            shouldShowBanner: false,
            shouldShowList: false,
        });
    });

    it('dedupes a processed cold-start response when Finney push is re-enabled', () => {
        expect(isNotificationResponseUnprocessed(null, 'cold-start-1')).toBe(true);
        expect(isNotificationResponseUnprocessed('cold-start-1', 'cold-start-1')).toBe(false);
        expect(isNotificationResponseUnprocessed('cold-start-1', 'new-response')).toBe(true);
    });
});
