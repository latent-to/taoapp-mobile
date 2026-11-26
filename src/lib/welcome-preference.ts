import AsyncStorage from '@react-native-async-storage/async-storage';

export const WELCOME_PREFERENCE_KEY = 'welcome_v1';

export type WelcomePreference = 'unseen' | 'completed';

interface WelcomeStorage {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
}

export interface WelcomePreferenceRepository {
    read(): Promise<WelcomePreference>;
    complete(): Promise<{ ok: true } | { ok: false }>;
    reset(): Promise<{ ok: true } | { ok: false }>;
}

export function createWelcomePreferenceRepository(
    storage: WelcomeStorage
): WelcomePreferenceRepository {
    return {
        async read() {
            try {
                const stored = await storage.getItem(WELCOME_PREFERENCE_KEY);
                if (stored === 'unseen' || stored === 'completed') return stored;

                const preference = stored === null ? 'unseen' : 'completed';
                await storage.setItem(WELCOME_PREFERENCE_KEY, preference);
                return preference;
            } catch {
                return 'completed';
            }
        },

        async complete() {
            try {
                await storage.setItem(WELCOME_PREFERENCE_KEY, 'completed');
                return { ok: true };
            } catch {
                return { ok: false };
            }
        },

        async reset() {
            try {
                await storage.setItem(WELCOME_PREFERENCE_KEY, 'unseen');
                return { ok: true };
            } catch {
                return { ok: false };
            }
        },
    };
}

export const welcomePreferenceRepository = createWelcomePreferenceRepository(AsyncStorage);
