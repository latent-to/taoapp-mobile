/**
 * The Savant token's blast radius: it rides only /api/beta/mcp/* requests, a 401
 * condemns only the very token that was on the failed MCP request, and a sign-in
 * answered for the wrong address never lands in the slot.
 */
jest.mock('../subtensor-client-owner', () => ({
    getActiveSubtensorClientBoundaryState: () => ({
        networkId: 'finney',
        profile: jest.requireActual('@/src/config/tao-network').TAO_NETWORK_PROFILES.finney,
        generation: 1,
        verifiedGenesisHash: jest.requireActual('@/src/config/tao-network').TAO_NETWORK_PROFILES
            .finney.expectedGenesisHash,
    }),
}));
jest.mock('@/src/config/env', () => ({
    ENV: { WALLETCONNECT_PROJECT_ID: 'test-project-id' },
}));
jest.mock('@/src/config/api.config', () => ({
    API_CONFIG: {
        BASE_URL: 'https://api.example.test',
        MCP_SERVER_URL: 'https://mcp.example.test',
        TIMEOUT: 1000,
        API_KEY: 'k',
        MAX_RETRIES: 0,
        RETRY_DELAY: 0,
    },
    validateApiConfig: jest.fn(),
    getEndpointUrl: (path: string) => path,
}));
jest.mock('../auth-storage', () => ({
    getAuthToken: jest.fn(async () => null),
    clearAuthToken: jest.fn(async () => undefined),
    storeAuthToken: jest.fn(async () => undefined),
    getAuthTokenForAddress: jest.fn(async () => null),
    getAddressFromToken: jest.fn(() => null),
    isTokenExpired: jest.fn(() => false),
}));

(globalThis as { __DEV__?: boolean }).__DEV__ = false;
import type { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { apiClient, withRetry } from '../api-client';

/** Only what may pass by itself is asked again; a refusal or a closed network answers at once. */
describe('withRetry', () => {
    const failing = (error: unknown) => {
        const fn = jest.fn(async () => {
            throw error;
        });
        return fn;
    };

    it.each([
        ['no answer', { code: 'NETWORK_ERROR', message: 'x' }],
        ['a server error', { status: 502, message: 'x' }],
        ['a rate limit', { status: 429, message: 'x' }],
    ])('asks again after %s', async (_name, error) => {
        const fn = failing(error);
        await expect(withRetry(fn, 1, 0)).rejects.toBe(error);
        expect(fn).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['a refusal', { status: 404, message: 'x' }],
        ['a network that does not offer it', new Error('Unavailable on Testnet')],
        ['an unexpected failure', { code: 'UNKNOWN_ERROR', message: 'x' }],
        ['a timeout, whose window is already spent', { code: 'TIMEOUT', message: 'x' }],
    ])('answers at once after %s', async (_name, error) => {
        const fn = failing(error);
        await expect(withRetry(fn, 1, 0)).rejects.toBe(error);
        expect(fn).toHaveBeenCalledTimes(1);
    });
});

/** No answer comes in two kinds: a dropped request may be asked again, a spent window not. */
describe('a request with no answer', () => {
    const noAnswer = (code?: string) =>
        async function adapter(config: InternalAxiosRequestConfig): Promise<never> {
            const error = new Error('no answer') as AxiosError;
            error.isAxiosError = true;
            error.config = config;
            error.request = {};
            if (code) error.code = code;
            throw error;
        };

    it('is a timeout when its window ran out, and a network error otherwise', async () => {
        await expect(
            apiClient.get('/api/beta/subnet_screener', { adapter: noAnswer('ECONNABORTED') })
        ).rejects.toMatchObject({ code: 'TIMEOUT' });
        await expect(
            apiClient.get('/api/beta/subnet_screener', { adapter: noAnswer() })
        ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    });
});
