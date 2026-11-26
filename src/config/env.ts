/**
 * Environment Configuration
 *
 * Type-safe access to environment variables from Expo config.
 * All env values are read from Constants.expoConfig.extra.
 *
 * Usage:
 *   import { ENV } from '@/src/config/env';
 *   console.log(ENV.API_BASE_URL);
 */

import Constants from 'expo-constants';

/**
 * Environment type
 */
export type AppEnvironment = 'development' | 'preview' | 'production';

/**
 * Raw extra config from Expo
 */
const extra = Constants.expoConfig?.extra ?? {};

/**
 * Environment configuration object
 */
export const ENV = {
    /**
     * Current environment (development, preview, production)
     */
    APP_ENV: (extra.appEnv as AppEnvironment) || 'development',

    /**
     * API base URL for all backend requests
     */
    API_BASE_URL: (extra.apiBaseUrl as string) || 'http://localhost:8000',

    /**
     * API authentication key
     */
    TAO_API_KEY: (extra.taoApiKey as string) || '',

    /**
     * MCP server URL for AI/chat features
     */
    MCP_SERVER_URL: (extra.mcpServerUrl as string) || 'http://localhost:8080',

    /**
     * WalletConnect project ID for wallet connections
     */
    WALLETCONNECT_PROJECT_ID: (extra.walletConnectProjectId as string) || '',

    /**
     * EAS project ID
     */
    EAS_PROJECT_ID: (extra.eas?.projectId as string) || '',
} as const;

/**
 * Environment checks
 */
export const isDevelopment = ENV.APP_ENV === 'development';
export const isPreview = ENV.APP_ENV === 'preview';
export const isProduction = ENV.APP_ENV === 'production';

/**
 * Required environment variables for the app to function
 */
const REQUIRED_ENV_VARS: (keyof typeof ENV)[] = [
    'API_BASE_URL',
    'TAO_API_KEY',
    'WALLETCONNECT_PROJECT_ID',
];

/**
 * Validates environment configuration
 *
 * @throws {Error} If required environment variables are missing
 * @returns {boolean} True if all required vars are present
 */
export function validateEnv(): boolean {
    const missing: string[] = [];

    for (const key of REQUIRED_ENV_VARS) {
        if (!ENV[key]) {
            missing.push(key);
        }
    }

    if (missing.length > 0) {
        throw new Error(
            `❌ Missing required environment variables: ${missing.join(', ')}\n` +
                `   Please check your .env file or EAS build configuration.`
        );
    }

    return true;
}

/**
 * Debug: Print all environment values (only in development)
 */
export function debugEnv(): void {
    if (!isDevelopment) {
        console.warn('debugEnv() should only be called in development');
        return;
    }

    console.log('=== Environment Configuration ===');
    Object.entries(ENV).forEach(([key, value]) => {
        // Mask sensitive values
        const isSensitive = key.includes('KEY') || key.includes('SECRET');
        const displayValue = isSensitive && value ? '***' : value;
        console.log(`  ${key}: ${displayValue}`);
    });
    console.log('=================================');
}
