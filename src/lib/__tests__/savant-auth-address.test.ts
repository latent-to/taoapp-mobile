/**
 * Savant is signed in per address: a token issued to one account must neither open the
 * gates nor ride under another account's requests, and no late continuation of the old
 * account's work may fire network side effects once the chat was rekeyed.
 *
 * The hosts and the chat are drawn where they live: the chat's remount and forgetting on
 * an account switch in savant-navigation.test.ts, a turn's address and token in
 * savant-chat-recovery.test.ts, the history list's owner in savant-history-accessibility,
 * and where the token travels in savant-token-scope.test.ts.
 */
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
    getAuthTokenForAddress: jest.fn(),
    clearAuthToken: jest.fn(async () => undefined),
    storeAuthToken: jest.fn(async () => undefined),
    isTokenExpired: jest.fn(() => false),
    getAddressFromToken: jest.fn(() => null),
    getTokenExpiry: jest.fn(() => null),
}));

jest.mock('../api-client', () => ({
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    del: jest.fn(),
}));

import { isAuthenticatedForAddress } from '../auth-service';

describe('the token belongs to one address', () => {
    const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const B = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

    it('is signed in only when the token address and the active address agree', () => {
        expect(isAuthenticatedForAddress({ authenticated: true, address: A }, A)).toBe(true);
        expect(isAuthenticatedForAddress({ authenticated: true, address: A }, B)).toBe(false);
        expect(isAuthenticatedForAddress({ authenticated: true, address: null }, A)).toBe(false);
        expect(isAuthenticatedForAddress({ authenticated: true, address: A }, null)).toBe(false);
        expect(isAuthenticatedForAddress({ authenticated: false, address: A }, A)).toBe(false);
    });
});

it('binds every MCP operation to its own address and blocks transport without its token', async () => {
    const api = require('../api-client');
    const service = require('../tao-api-service');
    const auth = require('../auth-storage');
    const operations = [
        () => service.fetchMCPSessions('account-a'),
        () => service.fetchMCPSessionMessages({ session_id: 'saved', address: 'account-a' }),
        () => service.createMCPSession({ wallet_address: 'account-a', user_query: 'Question' }),
        () =>
            service.saveMCPSessionMessage({
                session_id: 'saved',
                wallet_address: 'account-a',
                content: 'Answer',
                role: 'assistant',
            }),
        () => service.deleteMCPSession({ session_id: 'saved', address: 'account-a' }),
        () => service.createShareLink({ session_id: 'saved', address: 'account-a' }),
        () => service.submitFeedback({ walletAddress: 'account-a', feedback: 'helpful' }),
    ];
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        for (const operation of operations) {
            for (const token of ['owned-token', null]) {
                jest.clearAllMocks();
                auth.getAuthTokenForAddress.mockResolvedValue(token);
                for (const method of [api.get, api.post, api.put, api.del])
                    method.mockResolvedValue({ sessions: [], message: 'saved' });
                if (token) await operation();
                else await operation().catch(() => undefined); // Feedback returns failure instead.
                expect(auth.getAuthTokenForAddress).toHaveBeenCalledWith('account-a');
                const calls = [api.get, api.post, api.put, api.del].flatMap(
                    method => method.mock.calls
                );
                expect(calls).toHaveLength(token ? 1 : 0);
                if (token)
                    expect(calls[0][2]).toEqual({
                        headers: { Authorization: 'Bearer owned-token' },
                    });
            }
        }
    } finally {
        error.mockRestore();
    }
});
