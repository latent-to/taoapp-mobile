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

import type { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { apiClient } from '../api-client';
import {
    clearAuthToken,
    getAuthToken,
    getAddressFromToken,
    getAuthTokenForAddress,
    storeAuthToken,
} from '../auth-storage';
import { authenticate, verifySignature } from '../auth-service';
import { createMCPSession, fetchMCPSessions } from '../tao-api-service';

const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const okAdapter = (capture: (config: InternalAxiosRequestConfig) => void) =>
    async function adapter(config: InternalAxiosRequestConfig) {
        capture(config);
        return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };

beforeEach(() => {
    (global as any).__DEV__ = false;
});

describe('where the token travels', () => {
    beforeEach(() => jest.clearAllMocks());

    it('an ordinary request carries the API key and no Authorization at all', async () => {
        let seen: InternalAxiosRequestConfig | undefined;
        await apiClient.get('/api/beta/subnet_screener', {
            adapter: okAdapter(config => {
                seen = config;
            }),
        });
        expect(seen?.headers?.['X-API-Key']).toBe('k');
        expect(seen?.headers?.['Authorization']).toBeUndefined();
        // The interceptor never even asks for the token any more.
        expect(getAuthToken).not.toHaveBeenCalled();
    });

    it('an MCP call attaches the address-bound token itself, or refuses to go', async () => {
        (getAuthTokenForAddress as jest.Mock).mockResolvedValueOnce('tok-A');
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as never);
        await createMCPSession({ wallet_address: A, user_query: 'q' });
        expect(getAuthTokenForAddress).toHaveBeenCalledWith(A);
        expect(post).toHaveBeenCalledWith(
            '/api/beta/mcp/sessions/create',
            expect.anything(),
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer tok-A' }),
            })
        );
        post.mockRestore();

        (getAuthTokenForAddress as jest.Mock).mockResolvedValueOnce(null);
        await expect(fetchMCPSessions(A)).rejects.toThrow('Not signed in to Savant');
    });

    it("a turn's save rides the token captured at ask time, even after the slot moved", async () => {
        // B signed in mid-answer: the slot no longer answers for A — but the save
        // carries A's own captured token and still lands.
        (getAuthTokenForAddress as jest.Mock).mockResolvedValue(null);
        (getAddressFromToken as jest.Mock).mockImplementation(token =>
            token === 'tok-A' ? A : 'someone-else'
        );
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} } as never);
        await createMCPSession({ wallet_address: A, user_query: 'q' }, 'tok-A');
        expect(post).toHaveBeenCalledWith(
            '/api/beta/mcp/sessions/create',
            expect.anything(),
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer tok-A' }),
            })
        );

        // A captured token issued to someone else is never honored: it falls back to
        // the slot, and an empty slot refuses the call.
        await expect(
            createMCPSession({ wallet_address: A, user_query: 'q' }, 'tok-X')
        ).rejects.toThrow('Not signed in to Savant');
        post.mockRestore();
    });
});

describe('what a 401 may clear', () => {
    beforeEach(() => jest.clearAllMocks());

    const reject401 = (url: string, sentToken?: string) =>
        async function adapter(config: InternalAxiosRequestConfig): Promise<never> {
            const error = new Error('Request failed with status code 401') as AxiosError;
            error.isAxiosError = true;
            error.config = {
                ...config,
                url,
                headers: {
                    ...config.headers,
                    ...(sentToken ? { Authorization: `Bearer ${sentToken}` } : {}),
                },
            } as InternalAxiosRequestConfig;
            error.response = {
                status: 401,
                statusText: 'Unauthorized',
                data: {},
                headers: {},
                config: error.config,
            } as never;
            throw error;
        };

    it('a 401 off the MCP paths leaves the Savant token alone', async () => {
        await expect(
            apiClient.get('/api/beta/subnet_screener', {
                adapter: reject401('/api/beta/subnet_screener'),
            })
        ).rejects.toBeTruthy();
        expect(clearAuthToken).not.toHaveBeenCalled();
    });

    it('a 401 on an MCP path clears only the very token that failed', async () => {
        (getAuthToken as jest.Mock).mockResolvedValue('tok-NEW');
        await expect(
            apiClient.get('/api/beta/mcp/sessions', {
                adapter: reject401('/api/beta/mcp/sessions', 'tok-OLD'),
            })
        ).rejects.toBeTruthy();
        // The slot now holds a newer sign-in: the old token's failure must not kill it.
        expect(clearAuthToken).not.toHaveBeenCalled();

        (getAuthToken as jest.Mock).mockResolvedValue('tok-OLD');
        await expect(
            apiClient.get('/api/beta/mcp/sessions', {
                adapter: reject401('/api/beta/mcp/sessions', 'tok-OLD'),
            })
        ).rejects.toBeTruthy();
        expect(clearAuthToken).toHaveBeenCalledTimes(1);
    });
});

describe('what may land in the token slot', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // clearAllMocks keeps mockResolvedValue implementations from earlier
        // describes — pin the slot empty unless a test says otherwise.
        (getAuthToken as jest.Mock).mockResolvedValue(null);
    });

    it('a sign-in signs the message the server wrote, unchanged, and sends it back', async () => {
        const message = 'tao.app wants you to sign in with your Substrate account:\n' + A;
        const get = jest
            .spyOn(apiClient, 'get')
            .mockResolvedValue({ data: { message, token: 'nonce-token' } } as never);
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({
            data: { success: true, address: A, token: 'tok-A' },
        } as never);
        (getAddressFromToken as jest.Mock).mockReturnValue(A);
        const signMessage = jest.fn().mockResolvedValue('0xsignature');

        await authenticate(A, signMessage);

        expect(signMessage).toHaveBeenCalledWith(message);
        expect(post.mock.calls[0][1]).toEqual({
            address: A,
            message,
            signature: '0xsignature',
            token: 'nonce-token',
        });
        get.mockRestore();
        post.mockRestore();
    });

    it('a sign-in signs nothing but a TAO.app sign-in for its own account', async () => {
        const signMessage = jest.fn().mockResolvedValue('0xsignature');
        const post = jest.spyOn(apiClient, 'post');
        for (const message of [
            'not a sign-in at all',
            'tao.app wants you to sign in with your Substrate account:\n' + OTHER,
            'evil.example wants you to sign in with your Substrate account:\n' + A,
        ]) {
            const get = jest
                .spyOn(apiClient, 'get')
                .mockResolvedValue({ data: { message, token: 'nonce-token' } } as never);
            await expect(authenticate(A, signMessage)).rejects.toThrow(
                'The server did not send a TAO.app sign-in for this account'
            );
            get.mockRestore();
        }
        expect(signMessage).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
        post.mockRestore();
    });

    it('a verify answered for the asked address stores its token into an empty slot', async () => {
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({
            data: { success: true, address: A, token: 'tok-A' },
        } as never);
        (getAddressFromToken as jest.Mock).mockReturnValue(A);
        await verifySignature({ address: A, message: 'm', signature: 's', token: 't' });
        expect(storeAuthToken).toHaveBeenCalledWith('tok-A');
        post.mockRestore();
    });

    it('a sign-in may replace the very token it saw at its start', async () => {
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({
            data: { success: true, address: A, token: 'tok-A2' },
        } as never);
        (getAddressFromToken as jest.Mock).mockReturnValue(A);
        (getAuthToken as jest.Mock).mockResolvedValue('tok-A1');
        await verifySignature({ address: A, message: 'm', signature: 's', token: 't' }, 'tok-A1');
        expect(storeAuthToken).toHaveBeenCalledWith('tok-A2');
        post.mockRestore();
    });

    it('a late signature never displaces a token another sign-in landed meanwhile', async () => {
        // Started as A over an empty slot; B signed in while A's signature was
        // pending. The slot now belongs to B — the late A result is refused.
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({
            data: { success: true, address: A, token: 'tok-A' },
        } as never);
        (getAddressFromToken as jest.Mock).mockReturnValue(A);
        (getAuthToken as jest.Mock).mockResolvedValue('tok-B');
        await expect(
            verifySignature({ address: A, message: 'm', signature: 's', token: 't' }, null)
        ).rejects.toThrow('Another account signed in');
        expect(storeAuthToken).not.toHaveBeenCalled();
        post.mockRestore();
    });

    it('a matching response with a foreign claim inside the token is refused too', async () => {
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({
            data: { success: true, address: A, token: 'tok-X' },
        } as never);
        (getAddressFromToken as jest.Mock).mockReturnValue('someone-else');
        await expect(
            verifySignature({ address: A, message: 'm', signature: 's', token: 't' })
        ).rejects.toThrow('different address');
        expect(storeAuthToken).not.toHaveBeenCalled();
        post.mockRestore();
    });

    it('a verify answered for another address is refused and nothing is stored', async () => {
        const post = jest.spyOn(apiClient, 'post').mockResolvedValue({
            data: { success: true, address: 'someone-else', token: 'tok-X' },
        } as never);
        (getAddressFromToken as jest.Mock).mockReturnValue('someone-else');
        await expect(
            verifySignature({ address: A, message: 'm', signature: 's', token: 't' })
        ).rejects.toThrow('different address');
        expect(storeAuthToken).not.toHaveBeenCalled();
        post.mockRestore();
    });
});
