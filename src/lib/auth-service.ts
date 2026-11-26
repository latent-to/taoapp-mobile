/**
 * Auth Service
 *
 * Authentication API service for wallet-based auth.
 * Calls Python API directly (unlike frontend which proxies for cookies).
 */

import { get, post } from './api-client';
import { isSameAccount } from './address-format';
import { captureError } from './sentry-utils';
import { isTaoAppHost, parseSiwsMessage } from './walletconnect/dapp-protocol';
import {
    storeAuthToken,
    clearAuthToken,
    getAuthToken,
    isTokenExpired,
    getAddressFromToken,
    getTokenExpiry,
} from './auth-storage';

/** A sign-in the server started: the Sign-In With Substrate message to sign, and its token. */
export interface NonceResponse {
    message: string;
    token: string;
}

export interface VerifyRequest {
    address: string;
    /** The sign-in message exactly as the server wrote it and the wallet signed it. */
    message: string;
    signature: string;
    token: string;
}

export interface VerifyResponse {
    success: boolean;
    address: string;
    token: string;
    issued_at: string;
    expires_at: string;
}

export interface AuthStatus {
    authenticated: boolean;
    address: string | null;
    expires_at: string | null;
}

export interface AuthError {
    code: string;
    message: string;
}

/**
 * A token signs the user in only for the address it was issued to. Switching the active
 * account does not destroy the token — switching back needs no new signature, as long
 * as the other account did not sign in meanwhile (the token slot is single) — but for
 * any other address Savant is signed out: its requests must never ride another account's
 * JWT, and its conversation must never leak across accounts.
 */
export function isAuthenticatedForAddress(
    status: Pick<AuthStatus, 'authenticated' | 'address'>,
    activeAddress: string | null
): boolean {
    return (
        status.authenticated &&
        status.address !== null &&
        activeAddress !== null &&
        status.address === activeAddress
    );
}

/**
 * Start a sign-in: the server writes the message to sign (for tao.app) with a one-time nonce
 *
 * @param address - Wallet address
 * @returns The sign-in message and its token
 */
export async function getNonce(address: string): Promise<NonceResponse> {
    try {
        return await get<NonceResponse>(`/api/auth/nonce/${address}`);
    } catch (error) {
        console.error('[AuthService] Error getting nonce:', error);
        throw new Error(
            error instanceof Error ? error.message : 'Failed to get authentication nonce'
        );
    }
}

/**
 * Verify signature and get auth token
 *
 * @param params - Verification parameters
 * @returns Auth token and user info
 */
export async function verifySignature(
    params: VerifyRequest,
    /**
     * What the token slot held when this sign-in started. The store below is a
     * compare-and-set against it: an empty slot, or the very token seen at the start,
     * may be replaced — a DIFFERENT live token means another account signed in while
     * this signature was pending, and that session must not be displaced.
     */
    expectedSlotToken: string | null = null
): Promise<VerifyResponse> {
    try {
        const response = await post<VerifyResponse>('/api/auth/verify', params);

        // The slot holds one token: only a token provably issued to the address this
        // sign-in asked for may land in it, and only if no other sign-in landed first.
        if (response.token) {
            const issuedTo = getAddressFromToken(response.token);
            if (response.address !== params.address || issuedTo !== params.address) {
                throw new Error('Authentication answered for a different address');
            }
            const current = await getAuthToken();
            if (current !== null && current !== expectedSlotToken) {
                throw new Error('Another account signed in while this one was confirming');
            }
            await storeAuthToken(response.token);
        }

        return response;
    } catch (error) {
        console.error('[AuthService] Error verifying signature:', error);
        throw new Error(error instanceof Error ? error.message : 'Failed to verify signature');
    }
}

/**
 * Get current authentication status from stored token
 *
 * @returns Authentication status
 */
export async function getAuthStatus(): Promise<AuthStatus> {
    try {
        const token = await getAuthToken();

        if (!token) {
            return { authenticated: false, address: null, expires_at: null };
        }

        if (isTokenExpired(token)) {
            await clearAuthToken();
            return { authenticated: false, address: null, expires_at: null };
        }

        const address = getAddressFromToken(token);
        const expires_at = getTokenExpiry(token);

        // Verify essential fields were extracted - malformed token shouldn't be trusted
        if (!address) {
            console.warn('[AuthService] Token missing address field, clearing token.');
            await clearAuthToken();
            return { authenticated: false, address: null, expires_at: null };
        }

        return {
            authenticated: true,
            address,
            expires_at,
        };
    } catch (error) {
        console.error('[AuthService] Error getting auth status:', error);
        return { authenticated: false, address: null, expires_at: null };
    }
}

/**
 * Full authentication flow
 *
 * 1. Get the sign-in message from the server
 * 2. Sign it, unchanged, with the wallet
 * 3. Verify the signature and get an auth token (each message logs in once)
 *
 * @param address - Wallet address
 * @param signMessage - Function to sign a message with the wallet
 * @returns Auth status on success
 */
export async function authenticate(
    address: string,
    signMessage: (message: string) => Promise<string>
): Promise<AuthStatus> {
    try {
        // Snapshot the slot before anything slow: signing can take minutes (hardware),
        // and the user may sign in as another account meanwhile.
        const slotAtStart = await getAuthToken();

        const nonceResponse = await getNonce(address);

        // Sign only a sign-in to TAO.app for this account: never whatever text came back.
        const signIn = parseSiwsMessage(nonceResponse.message);
        if (
            !signIn ||
            !isTaoAppHost(signIn.domain.toLowerCase()) ||
            !isSameAccount(signIn.address, address)
        ) {
            throw new Error('The server did not send a TAO.app sign-in for this account');
        }

        const signature = await signMessage(nonceResponse.message);

        const verifyResponse = await verifySignature(
            {
                address,
                message: nonceResponse.message,
                signature,
                token: nonceResponse.token,
            },
            slotAtStart
        );

        return {
            authenticated: verifyResponse.success,
            address: verifyResponse.address,
            expires_at: verifyResponse.expires_at,
        };
    } catch (error) {
        console.error('[AuthService] Authentication failed:', error);
        captureError(error, 'auth', 'authenticate_failed');
        throw error;
    }
}

/**
 * Logout - clear stored auth token
 */
export async function logout(): Promise<void> {
    try {
        await clearAuthToken();
    } catch (error) {
        console.error('[AuthService] Error during logout:', error);
        throw error;
    }
}

/**
 * Check if user is currently authenticated (quick sync check)
 * Uses stored token without API call
 *
 * @returns true if authenticated with valid token
 */
export async function isAuthenticated(): Promise<boolean> {
    const token = await getAuthToken();
    return token !== null && !isTokenExpired(token);
}
