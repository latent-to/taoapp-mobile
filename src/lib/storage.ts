/**
 * Storage Utilities
 *
 * Simple wrapper around AsyncStorage for persistent data storage
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Store data in AsyncStorage
 */
export async function storeData(key: string, value: any): Promise<void> {
    try {
        const jsonValue = JSON.stringify(value);
        await AsyncStorage.setItem(key, jsonValue);
    } catch (error) {
        console.error(`[Storage] Failed to store data for key "${key}":`, error);
        throw error;
    }
}

/**
 * Retrieve data from AsyncStorage
 */
export async function getData<T>(
    key: string,
    defaultValue?: T,
    options?: { throwOnError?: boolean }
): Promise<T | null> {
    try {
        const jsonValue = await AsyncStorage.getItem(key);
        return jsonValue != null ? JSON.parse(jsonValue) : defaultValue || null;
    } catch (error) {
        console.error(`[Storage] Failed to retrieve data for key "${key}":`, error);
        if (options?.throwOnError) throw error;
        return defaultValue || null;
    }
}

/**
 * Remove data from AsyncStorage
 */
export async function removeData(key: string): Promise<void> {
    try {
        await AsyncStorage.removeItem(key);
    } catch (error) {
        console.error(`[Storage] Failed to remove data for key "${key}":`, error);
        throw error;
    }
}

/**
 * Clear all data from AsyncStorage
 */
export async function clearAllData(): Promise<void> {
    try {
        await AsyncStorage.clear();
    } catch (error) {
        console.error('[Storage] Failed to clear all data:', error);
        throw error;
    }
}
