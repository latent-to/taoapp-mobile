/**
 * API Client
 *
 * Low-level HTTP client built on Axios with:
 * - Request/response interceptors
 * - Error handling
 * - Retry logic
 * - Request caching
 * - Logging (dev only)
 */

import axios, { AxiosInstance, AxiosRequestConfig, AxiosError, AxiosResponse } from 'axios';
import * as Sentry from '@sentry/react-native';
import { diagnosticUrl } from './sentry-privacy';
import { API_CONFIG, validateApiConfig } from '@/src/config/api.config';
import type { ApiError, PaginatedResponse } from '@/src/types';
import { getAuthToken, clearAuthToken } from './auth-storage';
import {
    assertActiveNetworkCapability,
    NetworkCapabilityUnavailableError,
    type NetworkCapability,
} from './network-boundaries';

declare module 'axios' {
    interface AxiosRequestConfig {
        /**
         * The network capability a request needs before it may leave the device. The
         * backend API unless the request names another — the TAO price, for one, is a
         * single global figure that networks without the backend still show.
         */
        networkCapability?: NetworkCapability;
    }
}

validateApiConfig();

/**
 * Axios instance with pre-configured defaults
 */
const apiClient: AxiosInstance = axios.create({
    baseURL: API_CONFIG.BASE_URL,
    timeout: API_CONFIG.TIMEOUT,
    headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    },
});

// ----------------
// REQUEST INTERCEPTOR
// ----------------

apiClient.interceptors.request.use(
    async config => {
        assertActiveNetworkCapability(config.networkCapability ?? 'api');
        if (API_CONFIG.API_KEY) {
            config.headers['X-API-Key'] = API_CONFIG.API_KEY;
        }

        // No blanket Authorization here: the Savant token is attached explicitly, and
        // only by the /api/beta/mcp/* calls (tao-api-service), for the active address.
        // Every other endpoint is public under the API key — a token on it would leak
        // which signed-in account is asking about which address, and its 401s would
        // sign the user out of Savant for reasons that have nothing to do with Savant.

        // // Log request in development
        // if (__DEV__) {
        //   console.log(`[API] ${config.method?.toUpperCase()} ${config.url}`, {
        //     params: config.params,
        //     data: config.data,
        //   });
        // }

        return config;
    },
    error => {
        if (__DEV__) {
            console.error('[API] Request error:', error);
        }
        return Promise.reject(error);
    }
);

// ----------------
// RESPONSE INTERCEPTOR
// ----------------

apiClient.interceptors.response.use(
    response => {
        // // Log response in development
        // if (__DEV__) {
        //   console.log(
        //     `[API] ${response.config.method?.toUpperCase()} ${
        //       response.config.url
        //     } - ${response.status}`,
        //     {
        //       data: response.data,
        //     }
        //   );
        // }

        return response;
    },
    async (error: AxiosError) => {
        if (error instanceof NetworkCapabilityUnavailableError) {
            return Promise.reject(error);
        }
        const errorContext = {
            url: error.config?.url ? diagnosticUrl(error.config.url) : undefined,
            method: error.config?.method?.toUpperCase(),
            status: error.response?.status,
            server_error_code:
                typeof (error.response?.data as { code?: unknown } | undefined)?.code ===
                    'string' ||
                typeof (error.response?.data as { code?: unknown } | undefined)?.code === 'number'
                    ? (error.response?.data as { code: string | number }).code
                    : undefined,
            message: error.message,
        };

        if (__DEV__) {
            console.error('[API] Response error:', errorContext);
        }

        if (error.response) {
            // Server responded with error status
            const apiError: ApiError = {
                message: (error.response.data as any)?.message || error.message,
                code: (error.response.data as any)?.code,
                status: error.response.status,
            };

            // A 401 says something about the Savant token only when the Savant token was
            // on the request — i.e. on the /api/beta/mcp/* calls, which attach it
            // explicitly. And it only condemns THAT token: if another account signed in
            // while this request was in flight, the newcomer's token stays.
            const isMcpEndpoint = error.config?.url?.includes('/api/beta/mcp/');
            if (error.response.status === 401 && isMcpEndpoint) {
                console.error('[API] Savant authentication failed, clearing its token.');
                try {
                    const sentAuth = error.config?.headers?.['Authorization'];
                    const sentToken =
                        typeof sentAuth === 'string' ? sentAuth.replace(/^Bearer /, '') : null;
                    const stored = await getAuthToken();
                    if (sentToken !== null && stored === sentToken) {
                        await clearAuthToken();
                    }
                } catch (clearError) {
                    console.error('[API] Failed to clear auth token:', clearError);
                }
            }

            if (error.response.status === 429) {
                console.warn('[API] Rate limit exceeded. Please try again later.');
            }

            // Capture API errors in Sentry (excluding 401/403 which are expected)
            if (!__DEV__ && error.response.status !== 401 && error.response.status !== 403) {
                Sentry.captureException(error, {
                    level: 'error',
                    tags: {
                        api_endpoint: errorContext.url || 'unknown',
                        http_status: String(error.response.status),
                    },
                    extra: errorContext,
                });
            }

            return Promise.reject(apiError);
        } else if (error.request) {
            // Request made but no response received. A timeout is its own case: the whole
            // window was already spent, and trying again would make the wait twice as long.
            const timedOut = error.code === 'ECONNABORTED';
            const apiError: ApiError = timedOut
                ? { message: 'The server took too long to answer.', code: 'TIMEOUT' }
                : {
                      message: 'Network error. Please check your connection.',
                      code: 'NETWORK_ERROR',
                  };

            if (!__DEV__) {
                Sentry.captureException(error, {
                    level: 'warning',
                    tags: {
                        api_endpoint: errorContext.url || 'unknown',
                        error_type: apiError.code ?? 'NETWORK_ERROR',
                    },
                    extra: errorContext,
                });
            }

            return Promise.reject(apiError);
        } else {
            // Something else happened
            const apiError: ApiError = {
                message: error.message || 'An unexpected error occurred',
                code: 'UNKNOWN_ERROR',
            };

            if (!__DEV__) {
                Sentry.captureException(error, {
                    level: 'error',
                    tags: {
                        error_type: 'UNKNOWN_ERROR',
                    },
                    extra: errorContext,
                });
            }

            return Promise.reject(apiError);
        }
    }
);

// ----------------
// CORE API METHODS
// ----------------

/**
 * Generic GET request
 *
 * @param url - Endpoint URL
 * @param params - Query parameters
 * @param config - Additional axios config
 * @returns Promise with response data
 */
// One quick second try for reads: on mobile data a single lost exchange is common and
// an immediate retry almost always lands, while the 2-minute cycles re-ask anyway.
// Writes stay single-shot — they are not idempotent.
const GET_RETRIES = 1;

export async function get<T = any>(
    url: string,
    params?: Record<string, any>,
    config?: AxiosRequestConfig
): Promise<T> {
    return withRetry(async () => {
        const response = await apiClient.get<T>(url, {
            ...config,
            params,
        });
        return response.data;
    }, GET_RETRIES);
}

/**
 * Generic POST request
 *
 * @param url - Endpoint URL
 * @param data - Request body
 * @param config - Additional axios config
 * @returns Promise with response data
 */
export async function post<T = any>(
    url: string,
    data?: any,
    config?: AxiosRequestConfig
): Promise<T> {
    const response = await apiClient.post<T>(url, data, config);
    return response.data;
}

/**
 * Generic PUT request
 *
 * @param url - Endpoint URL
 * @param data - Request body
 * @param config - Additional axios config
 * @returns Promise with response data
 */
export async function put<T = any>(
    url: string,
    data?: any,
    config?: AxiosRequestConfig
): Promise<T> {
    const response = await apiClient.put<T>(url, data, config);
    return response.data;
}

/**
 * Generic PATCH request
 *
 * @param url - Endpoint URL
 * @param data - Request body
 * @param config - Additional axios config
 * @returns Promise with response data
 */
export async function patch<T = any>(
    url: string,
    data?: any,
    config?: AxiosRequestConfig
): Promise<T> {
    const response = await apiClient.patch<T>(url, data, config);
    return response.data;
}

/**
 * Generic DELETE request
 *
 * @param url - Endpoint URL
 * @param params - Query parameters
 * @param config - Additional axios config
 * @returns Promise with response data
 */
export async function del<T = any>(
    url: string,
    params?: Record<string, any>,
    config?: AxiosRequestConfig
): Promise<T> {
    const response = await apiClient.delete<T>(url, {
        ...config,
        params,
    });
    return response.data;
}

// ----------------
// PAGINATION HELPER
// ----------------

/**
 * Fetches all pages of paginated data
 *
 * @param url - Endpoint URL
 * @param params - Query parameters
 * @param maxPages - Maximum number of pages to fetch (safety limit)
 * @returns Promise with all data from all pages
 */
export async function fetchAllPages<T>(
    url: string,
    params?: Record<string, any>,
    maxPages: number = 100
): Promise<T[]> {
    const allData: T[] = [];
    let currentPage = 1;
    let hasMorePages = true;

    while (hasMorePages && currentPage <= maxPages) {
        const response = await get<PaginatedResponse<T>>(url, {
            ...params,
            page: currentPage,
            page_size: params?.page_size || 1000,
        });

        allData.push(...response.data);

        hasMorePages = currentPage < response.total_pages;
        currentPage++;
    }

    if (__DEV__ && currentPage > maxPages) {
        console.warn(`[API] Reached max pages limit (${maxPages}) for ${url}`);
    }

    return allData;
}

// ----------------
// RETRY HELPER
// ----------------

/**
 * Retries a request with exponential backoff
 *
 * @param fn - Function to retry
 * @param maxRetries - Maximum number of retries
 * @param delay - Initial delay in milliseconds
 * @returns Promise with the result
 */
/**
 * No answer at all (not a timeout: its window is already spent), the server's own failure, or a
 * rate limit: worth one more try.
 */
function isTransientApiError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const { code, status } = error as { code?: unknown; status?: unknown };
    if (code === 'NETWORK_ERROR') return true;
    return typeof status === 'number' && (status >= 500 || status === 429);
}

export async function withRetry<T>(
    fn: () => Promise<T>,
    maxRetries: number = API_CONFIG.MAX_RETRIES,
    delay: number = API_CONFIG.RETRY_DELAY
): Promise<T> {
    let lastError: any;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await fn();
        } catch (error) {
            lastError = error;

            // Only what may pass by itself is asked again: no answer, a server error, a rate
            // limit. A refusal, a network that does not offer this, a cancellation — at once.
            if (!isTransientApiError(error)) throw error;

            if (attempt === maxRetries) {
                break;
            }

            const waitTime = delay * Math.pow(2, attempt);
            if (__DEV__) {
                console.log(`[API] Retry attempt ${attempt + 1}/${maxRetries} after ${waitTime}ms`);
            }
            await new Promise(resolve => setTimeout(resolve, waitTime));
        }
    }

    throw lastError;
}

// ----------------
// EXPORT
// ----------------

export default apiClient;
export { apiClient };
