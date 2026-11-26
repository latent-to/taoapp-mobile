/**
 * The question leaves the phone exactly as typed; who is asking rides the request's
 * own `client_context` field (backend latent-to/taoapp#1705), never words appended
 * to the query. What the chat hands the stream and the fallback is drawn in
 * savant-chat-recovery.test.ts; here, the value and the serialized body.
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

import { SAVANT_CLIENT_CONTEXT } from '../savant-query';
import { sendChatMessage } from '../tao-api-service';
import type { MCPChatRequest } from '@/src/types/api';

describe('the app declares itself to Savant structurally', () => {
    it("declares the mobile surface (the compile-time bind to the contract's union lives in savant-query.ts via `satisfies`)", () => {
        expect(SAVANT_CLIENT_CONTEXT).toBe('mobile');
    });
});

describe('what actually leaves the phone (serialized body)', () => {
    it('the fallback body carries the raw question, the context, and nothing clobbered', async () => {
        const fetchMock = jest.fn(async () => ({
            ok: true,
            json: async () => ({ response: 'hi' }),
        }));
        (global as { fetch?: unknown }).fetch = fetchMock as unknown as typeof fetch;

        await sendChatMessage('user-1', '  what is subnet zero?', {
            session_id: 's-1',
            client_context: SAVANT_CLIENT_CONTEXT,
        });

        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
        expect(url).toBe('https://mcp.example.test/api/query');
        const body = JSON.parse(init.body);
        // The question arrives byte-for-byte as handed in — no note, no rewrite —
        // and the spread cannot clobber what the caller named explicitly.
        expect(body.query).toBe('  what is subnet zero?');
        expect(body.client_context).toBe('mobile');
        expect(body.user_id).toBe('user-1');
        expect(body.session_id).toBe('s-1');
        delete (global as { fetch?: unknown }).fetch;
    });
});
