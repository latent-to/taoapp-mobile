/**
 * API Configuration
 *
 * Centralized configuration for API endpoints and settings.
 * Reads public client configuration through the shared environment module.
 */

import Constants from 'expo-constants';
import * as Sentry from '@sentry/react-native';
import { ENV } from '@/src/config/env';

/**
 * API Configuration Object
 *
 * Values in Expo extra are embedded in the client and can be extracted from builds.
 * Supply only client-scoped API credentials here. Keep privileged server credentials
 * on the backend, even when build-time environment variables are marked sensitive.
 */
export const API_CONFIG = {
    BASE_URL: ENV.API_BASE_URL,

    MCP_SERVER_URL: ENV.MCP_SERVER_URL,

    API_KEY: ENV.TAO_API_KEY,

    // Request timeout in milliseconds
    TIMEOUT: 30000,

    MAX_RETRIES: 3,
    RETRY_DELAY: 1000,

    CACHE_TTL: 60000, // 1 minute default cache
} as const;

// Log API configuration in development and preview builds
const shouldLogConfig =
    __DEV__ ||
    Constants.expoConfig?.extra?.appEnv === 'development' ||
    Constants.expoConfig?.extra?.appEnv === 'preview';

if (shouldLogConfig) {
    const apiConfigData = {
        BASE_URL: API_CONFIG.BASE_URL,
        MCP_SERVER_URL: API_CONFIG.MCP_SERVER_URL,
        API_KEY: API_CONFIG.API_KEY ? '(configured)' : '(not set)',
        ENV: Constants.expoConfig?.extra?.appEnv || '(not set)',
    };

    const apiConfigLog = Object.entries(apiConfigData)
        .map(([key, value]) => `${key}: ${value}`)
        .join('\n');

    // Always log to console (visible in Metro during development)
    console.log(`🔧 API_CONFIG:\n${apiConfigLog}`);

    // Send to Sentry Logs after a short delay to ensure Sentry is initialized
    // (Module execution happens before Sentry.init() due to import hoisting)
    setTimeout(() => {
        try {
            Sentry.logger.info('API Configuration initialized', apiConfigData);
        } catch {
            // Sentry logger might not be available
        }
    }, 5000);
}

/**
 * Validates API configuration
 *
 * @throws {Error} If required configuration is missing
 */
export function validateApiConfig(): void {
    if (!API_CONFIG.BASE_URL) {
        throw new Error('API_CONFIG.BASE_URL is not configured');
    }

    if (!API_CONFIG.API_KEY) {
        console.warn(
            '⚠️  TAO_API_KEY is not configured. API requests may fail.\n' +
                'Set it in app.config.js or via EAS secrets.'
        );
    }
}

/**
 * Gets the full URL for an endpoint
 *
 * @param endpoint - The endpoint path
 * @param params - Optional path parameters to replace in the endpoint
 * @returns Full URL
 */
export function getEndpointUrl(endpoint: string, params?: Record<string, string | number>): string {
    let url = endpoint;

    // Replace path parameters (e.g., :id, :blockNumber)
    if (params) {
        Object.entries(params).forEach(([key, value]) => {
            url = url.replace(`:${key}`, String(value));
        });
    }

    return `${API_CONFIG.BASE_URL}${url}`;
}
