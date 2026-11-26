/**
 * Unit tests for Auth Storage
 *
 * Tests JWT token decoding, expiry checking, and secure storage round-trips.
 * Mocks expo-secure-store, expo-device, and async-storage (same pattern as
 * in-app-wallet.test.ts).
 *
 * Test JWTs are crafted by base64-encoding a JSON payload between two dots —
 * no real signing needed since we're testing decode-only logic.
 */

// ─── Mocks ───────────────────────────────────────────────────

let mockSecureStoreData: Record<string, string> = {};
let mockAsyncStorageData: Record<string, string> = {};

jest.mock('expo-device', () => ({
    isDevice: false,
}));

jest.mock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    setItemAsync: jest.fn(async (key: string, value: string) => {
        mockSecureStoreData[key] = value;
    }),
    getItemAsync: jest.fn(async (key: string) => {
        return mockSecureStoreData[key] ?? null;
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
        delete mockSecureStoreData[key];
    }),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockAsyncStorageData[key] = value;
        }),
        getItem: jest.fn(async (key: string) => {
            return mockAsyncStorageData[key] ?? null;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockAsyncStorageData[key];
        }),
        multiSet: jest.fn(async (pairs: [string, string][]) => {
            for (const [key, value] of pairs) {
                mockAsyncStorageData[key] = value;
            }
        }),
        multiRemove: jest.fn(async (keys: string[]) => {
            for (const key of keys) {
                delete mockAsyncStorageData[key];
            }
        }),
    },
    __esModule: true,
}));

// ─── Import module under test (after mocks are set up) ───────

import {
    storeAuthToken,
    getAuthToken,
    getAuthTokenForAddress,
    clearAuthToken,
    isTokenExpired,
    getTokenExpiry,
    getAddressFromToken,
} from '../auth-storage';

// ─── Helpers ─────────────────────────────────────────────────

/**
 * Build a fake JWT with the given payload.
 * Format: header.payload.signature (base64url-encoded, no real signing)
 */
function buildToken(payload: Record<string, any>): string {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = 'fakesig';
    return `${header}.${body}.${sig}`;
}

/**
 * Return a Unix epoch (seconds) that is `deltaMs` from now.
 */
function futureExp(deltaMs: number): number {
    return Math.floor((Date.now() + deltaMs) / 1000);
}

// ─── Test Setup ──────────────────────────────────────────────

beforeEach(() => {
    mockSecureStoreData = {};
    mockAsyncStorageData = {};
});

// ─── isTokenExpired ──────────────────────────────────────────

describe('isTokenExpired', () => {
    it('returns false for a valid token expiring well in the future', () => {
        const token = buildToken({ exp: futureExp(60 * 60 * 1000) }); // +1 hour
        expect(isTokenExpired(token)).toBe(false);
    });

    it('returns true for a token expiring within the 5-minute buffer', () => {
        const token = buildToken({ exp: futureExp(4 * 60 * 1000) }); // +4 min (< 5 min buffer)
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true for an already expired token', () => {
        const token = buildToken({ exp: futureExp(-60 * 1000) }); // −1 min
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true for a token at exactly the 5-minute boundary', () => {
        const token = buildToken({ exp: futureExp(5 * 60 * 1000) }); // exactly 5 min
        // At exactly the boundary, now >= expiryTime - buffer is true
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true for a token with no exp claim', () => {
        const token = buildToken({ sub: 'user' });
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true for a token with non-numeric exp', () => {
        const token = buildToken({ exp: 'not-a-number' });
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true for a token with exp = NaN', () => {
        const token = buildToken({ exp: NaN });
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true for a token with exp = Infinity', () => {
        const token = buildToken({ exp: Infinity });
        expect(isTokenExpired(token)).toBe(true);
    });

    it('returns true when token has wrong number of segments (only 2)', () => {
        expect(isTokenExpired('header.payload')).toBe(true);
    });

    it('returns true when token has wrong number of segments (4)', () => {
        expect(isTokenExpired('a.b.c.d')).toBe(true);
    });

    it('returns true for garbage base64 in payload', () => {
        expect(isTokenExpired('aaa.!!!not-base64!!!.ccc')).toBe(true);
    });

    it('returns true for empty string', () => {
        expect(isTokenExpired('')).toBe(true);
    });
});

// ─── getTokenExpiry ──────────────────────────────────────────

describe('getTokenExpiry', () => {
    it('returns correct ISO date string for a valid token', () => {
        const exp = 1700000000; // 2023-11-14T22:13:20.000Z
        const token = buildToken({ exp });
        expect(getTokenExpiry(token)).toBe(new Date(exp * 1000).toISOString());
    });

    it('returns null for a token with no exp claim', () => {
        const token = buildToken({ sub: 'user' });
        expect(getTokenExpiry(token)).toBeNull();
    });

    it('returns null for a token with non-numeric exp', () => {
        const token = buildToken({ exp: 'tomorrow' });
        expect(getTokenExpiry(token)).toBeNull();
    });

    it('returns null for a malformed token', () => {
        expect(getTokenExpiry('not.a.jwt')).toBeNull();
    });

    it('returns null for a token with garbage base64', () => {
        expect(getTokenExpiry('x.!!!.z')).toBeNull();
    });

    it('returns null for empty string', () => {
        expect(getTokenExpiry('')).toBeNull();
    });

    it('returns null for a token with exp = NaN', () => {
        const token = buildToken({ exp: NaN });
        expect(getTokenExpiry(token)).toBeNull();
    });
});

// ─── getAddressFromToken ─────────────────────────────────────

describe('getAddressFromToken', () => {
    it('extracts address field from a valid token', () => {
        const token = buildToken({ address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' });
        expect(getAddressFromToken(token)).toBe('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty');
    });

    it('returns null when address field is missing', () => {
        const token = buildToken({ sub: 'user', exp: futureExp(60000) });
        expect(getAddressFromToken(token)).toBeNull();
    });

    it('returns null when address is empty string', () => {
        const token = buildToken({ address: '' });
        expect(getAddressFromToken(token)).toBeNull();
    });

    it('returns null for malformed token', () => {
        expect(getAddressFromToken('nope')).toBeNull();
    });

    it('returns null for garbage base64', () => {
        expect(getAddressFromToken('a.!!!.b')).toBeNull();
    });

    it('returns null for empty string', () => {
        expect(getAddressFromToken('')).toBeNull();
    });
});

// ─── Secure Storage Round-Trips ──────────────────────────────

describe('storeAuthToken / getAuthToken / clearAuthToken', () => {
    const fakeToken = buildToken({
        exp: futureExp(60 * 60 * 1000),
        address: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    });

    it('round-trips a token through store → get', async () => {
        await storeAuthToken(fakeToken);
        const retrieved = await getAuthToken();
        expect(retrieved).toBe(fakeToken);
    });

    it('getAuthToken returns null when nothing is stored', async () => {
        const retrieved = await getAuthToken();
        expect(retrieved).toBeNull();
    });

    it('clearAuthToken removes the stored token', async () => {
        await storeAuthToken(fakeToken);
        expect(await getAuthToken()).toBe(fakeToken);

        await clearAuthToken();
        expect(await getAuthToken()).toBeNull();
    });

    it('clearAuthToken is safe to call when nothing is stored', async () => {
        await expect(clearAuthToken()).resolves.toBeUndefined();
    });

    it('overwrites a previously stored token', async () => {
        const token2 = buildToken({ exp: futureExp(120 * 60 * 1000), address: '5AAAA' });
        await storeAuthToken(fakeToken);
        await storeAuthToken(token2);
        expect(await getAuthToken()).toBe(token2);
    });
});

describe('getAuthTokenForAddress', () => {
    const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const B = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

    it('hands the token out only to the address it was issued to, while alive', async () => {
        const token = buildToken({ address: A, exp: futureExp(10 * 60_000) });
        await storeAuthToken(token);
        expect(await getAuthTokenForAddress(A)).toBe(token);
        expect(await getAuthTokenForAddress(B)).toBeNull();
        expect(await getAuthTokenForAddress(null)).toBeNull();
    });

    it('treats an expired or missing token as no sign-in at all', async () => {
        expect(await getAuthTokenForAddress(A)).toBeNull();
        await storeAuthToken(buildToken({ address: A, exp: futureExp(-60_000) }));
        expect(await getAuthTokenForAddress(A)).toBeNull();
    });
});
