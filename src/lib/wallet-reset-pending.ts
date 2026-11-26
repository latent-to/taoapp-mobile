import AsyncStorage from '@react-native-async-storage/async-storage';
import { welcomePreferenceRepository } from '@/src/lib/welcome-preference';

export const WALLET_RESET_PENDING_KEY = '@taoapp:wallet_reset_pending_v1';

interface PendingWalletResetDependencies {
    hasJournal(): Promise<boolean>;
    stageJournal(): Promise<void>;
    clearAppStorageExceptJournal(): Promise<void>;
    resetWelcome(): Promise<{ ok: true } | { ok: false }>;
    removeJournal(): Promise<void>;
}

export function createPendingWalletReset(dependencies: PendingWalletResetDependencies) {
    /** Durable handoff from the authenticated reset flow to the next clean launch. */
    const stage = (): Promise<void> => dependencies.stageJournal();

    /**
     * Runs before any provider mounts. No cache refresh, wallet import or preference
     * writer can race the clear, and a failed onboarding write leaves the marker in
     * place so the next retry remains fail-closed.
     */
    const finalize = async (): Promise<boolean> => {
        if (!(await dependencies.hasJournal())) return false;

        // The journal is deliberately excluded from this deletion. A process kill
        // at any following instruction therefore retries before providers mount.
        await dependencies.clearAppStorageExceptJournal();

        const welcomeReset = await dependencies.resetWelcome();
        if (!welcomeReset.ok) throw new Error('Could not restore onboarding state');

        await dependencies.removeJournal();
        return true;
    };

    return { stage, finalize };
}

const pendingWalletReset = createPendingWalletReset({
    hasJournal: async () => (await AsyncStorage.getItem(WALLET_RESET_PENDING_KEY)) === '1',
    stageJournal: () => AsyncStorage.setItem(WALLET_RESET_PENDING_KEY, '1'),
    clearAppStorageExceptJournal: async () => {
        const keys = await AsyncStorage.getAllKeys();
        const resettableKeys = keys.filter(key => key !== WALLET_RESET_PENDING_KEY);
        if (resettableKeys.length > 0) await AsyncStorage.multiRemove(resettableKeys);
    },
    resetWelcome: () => welcomePreferenceRepository.reset(),
    removeJournal: () => AsyncStorage.removeItem(WALLET_RESET_PENDING_KEY),
});

export const stagePendingWalletReset = pendingWalletReset.stage;
export const finalizePendingWalletReset = pendingWalletReset.finalize;
