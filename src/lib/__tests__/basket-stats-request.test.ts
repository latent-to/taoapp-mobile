/**
 * The baskets endpoint compares its bound as ClickHouse DateTime: an ISO string with T and Z
 * passes through its parser unchanged and fails the comparison. The request pins the format.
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
    get: jest.fn(async () => []),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    del: jest.fn(),
    fetchAllPages: jest.fn(),
}));

import { get } from '../api-client';
import { bucketedRangeStart } from '../market/cacheable-range';
import { fetchBasketStats } from '../tao-api-service';

describe('fetchBasketStats', () => {
    it('asks from the hour, in the DateTime form the endpoint compares, with no end', async () => {
        await fetchBasketStats(bucketedRangeStart('2026-10-15T04:36:46.789Z', 60));
        expect(get).toHaveBeenCalledWith('/api/beta/analytics/macro/basket_stats', {
            start: '2026-10-15 04:00:00',
        });
    });

    it('asks from a held hour as it is', async () => {
        await fetchBasketStats('2026-10-29T04:00:00Z');
        expect(get).toHaveBeenLastCalledWith('/api/beta/analytics/macro/basket_stats', {
            start: '2026-10-29 04:00:00',
        });
    });
});
