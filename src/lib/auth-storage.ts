/**
 * Auth Storage
 *
 * JWT token storage utilities built on the shared secure-storage layer.
 *
 * The storage mechanism (SecureStore on real devices, AsyncStorage on
 * simulators) is handled by `secure-storage.ts` — this module only
 * deals with auth-token-specific concerns (key names, error logging,
 * JWT decoding).
 */

import { secureSetItem, secureGetItem, secureRemoveItem } from './secure-storage';
import { toByteArray } from 'base64-js';

const AUTH_TOKEN_KEY = 'taoapp_auth_token'; // SecureStore keys cannot start with @
const ASYNC_STORAGE_KEY = '@taoapp:auth_token'; // For simulator fallback

/**
 * Store the auth token in secure storage
 *
 * Uses SecureStore on real devices, AsyncStorage on simulators.
 *
 * @param token - JWT token to store
 */
export async function storeAuthToken(token: string): Promise<void> {
    try {
        await secureSetItem(AUTH_TOKEN_KEY, ASYNC_STORAGE_KEY, token);
    } catch (error) {
        console.error('[AuthStorage] Failed to store auth token:', error);
        throw error;
    }
}

/**
 * Retrieve the auth token from secure storage
 *
 * Uses SecureStore on real devices, AsyncStorage on simulators.
 *
 * @returns JWT token or null if not found
 */
export async function getAuthToken(): Promise<string | null> {
    try {
        return await secureGetItem(AUTH_TOKEN_KEY, ASYNC_STORAGE_KEY);
    } catch (error) {
        console.error('[AuthStorage] Failed to get auth token:', error);
        return null;
    }
}

/**
 * Remove the auth token from secure storage
 *
 * Uses SecureStore on real devices, AsyncStorage on simulators.
 */
export async function clearAuthToken(): Promise<void> {
    try {
        await secureRemoveItem(AUTH_TOKEN_KEY, ASYNC_STORAGE_KEY);
    } catch (error) {
        console.error('[AuthStorage] Failed to clear auth token:', error);
        throw error;
    }
}

/**
 * Decode JWT payload without verification
 * Used for checking expiry on the client side
 *
 * @param token - JWT token to decode
 * @returns Decoded payload or null if invalid
 */
function decodeJwtPayload(token: string): Record<string, any> | null {
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return null;

        const payload = parts[1];
        // Handle base64url encoding (convert to standard base64)
        let base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
        // Pad with '=' to make length a multiple of 4
        while (base64.length % 4 !== 0) {
            base64 += '=';
        }

        // Use base64-js for React Native compatibility (atob is not available)
        const bytes = toByteArray(base64);
        const jsonPayload = new TextDecoder().decode(bytes);

        return JSON.parse(jsonPayload);
    } catch (error) {
        console.error('[AuthStorage] Failed to decode JWT:', error);
        return null;
    }
}

/**
 * Check if a JWT token is expired
 *
 * @param token - JWT token to check
 * @returns true if token is expired or invalid, false otherwise
 */
export function isTokenExpired(token: string): boolean {
    const payload = decodeJwtPayload(token);
    if (!payload) return true;

    // Validate exp is a finite number (guards against NaN from non-numeric values)
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
        return true;
    }

    // exp is in seconds, Date.now() is in milliseconds
    const expiryTime = payload.exp * 1000;
    const now = Date.now();

    // Consider token expired if less than 5 minutes remaining
    const bufferMs = 5 * 60 * 1000;
    return now >= expiryTime - bufferMs;
}

/**
 * Get token expiry date as ISO string
 *
 * @param token - JWT token
 * @returns Expiry date as ISO string or null
 */
export function getTokenExpiry(token: string): string | null {
    const payload = decodeJwtPayload(token);
    if (!payload) return null;

    // Validate exp is a finite number
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
        return null;
    }

    return new Date(payload.exp * 1000).toISOString();
}

/**
 * Get wallet address from token
 *
 * @param token - JWT token
 * @returns Wallet address or null
 */
export function getAddressFromToken(token: string): string | null {
    const payload = decodeJwtPayload(token);
    return payload?.address || null;
}

/**
 * The stored token, but only when it is alive and was issued to THIS address: Savant
 * requests ride a token per account, never "whatever the slot holds" (a foreign token
 * on a request both leaks the link between addresses and, via the 401 handler, lets
 * one account's request sign another account out).
 */
export async function getAuthTokenForAddress(address: string | null): Promise<string | null> {
    if (!address) return null;
    const token = await getAuthToken();
    if (!token || isTokenExpired(token)) return null;
    return getAddressFromToken(token) === address ? token : null;
}
