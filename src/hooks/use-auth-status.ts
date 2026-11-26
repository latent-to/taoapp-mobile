/**
 * useAuthStatus Hook
 *
 * React hook for managing authentication status.
 * Provides authentication state and actions.
 */

import { useState, useEffect, useCallback } from 'react';
import {
    getAuthStatus,
    authenticate as authServiceAuthenticate,
    logout as authServiceLogout,
    AuthStatus,
} from '@/src/lib/auth-service';

export interface UseAuthStatusResult {
    /** Whether the user is authenticated */
    authenticated: boolean;
    /** The authenticated wallet address */
    address: string | null;
    /** Token expiry date */
    expiresAt: string | null;
    /** Loading state */
    isLoading: boolean;
    /** Error state */
    error: Error | null;
    /** Refresh auth status */
    refresh: () => Promise<void>;
    /** Authenticate with wallet */
    authenticate: (
        address: string,
        signMessage: (message: string) => Promise<string>
    ) => Promise<void>;
    /** Logout */
    logout: () => Promise<void>;
}

/**
 * Hook for managing authentication status
 *
 * @returns Auth status and actions
 */
export function useAuthStatus(): UseAuthStatusResult {
    const [authenticated, setAuthenticated] = useState(false);
    const [address, setAddress] = useState<string | null>(null);
    const [expiresAt, setExpiresAt] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    /**
     * Refresh authentication status from stored token
     */
    const refresh = useCallback(async () => {
        setIsLoading(true);
        setError(null);

        try {
            const status = await getAuthStatus();
            setAuthenticated(status.authenticated);
            setAddress(status.address);
            setExpiresAt(status.expires_at);
        } catch (err) {
            setError(err instanceof Error ? err : new Error('Failed to check auth status'));
            setAuthenticated(false);
            setAddress(null);
            setExpiresAt(null);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const authenticate = useCallback(
        async (walletAddress: string, signMessage: (message: string) => Promise<string>) => {
            setIsLoading(true);
            setError(null);

            try {
                const status = await authServiceAuthenticate(walletAddress, signMessage);

                setAuthenticated(status.authenticated);
                setAddress(status.address);
                setExpiresAt(status.expires_at);
            } catch (err) {
                setError(err instanceof Error ? err : new Error('Authentication failed'));
                throw err;
            } finally {
                setIsLoading(false);
            }
        },
        []
    );

    const logout = useCallback(async () => {
        setIsLoading(true);
        setError(null);

        try {
            await authServiceLogout();
            setAuthenticated(false);
            setAddress(null);
            setExpiresAt(null);
        } catch (err) {
            setError(err instanceof Error ? err : new Error('Logout failed'));
            throw err;
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh]);

    return {
        authenticated,
        address,
        expiresAt,
        isLoading,
        error,
        refresh,
        authenticate,
        logout,
    };
}
