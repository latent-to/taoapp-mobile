import { isInAppSource, type StoredWallet } from '@/src/types/wallet';

export const WALLET_RESET_CONFIRMATION = 'DELETE';
const EXTERNAL_CLEANUP_TIMEOUT_MS = 3_000;

export function isWalletResetConfirmed(value: string): boolean {
    return value.trim() === WALLET_RESET_CONFIRMATION;
}

export type WalletResetStage = 'secure-data' | 'reset-staging' | 'reload';

export class WalletResetError extends Error {
    constructor(readonly stage: WalletResetStage) {
        super(`Wallet reset failed during ${stage}`);
        this.name = 'WalletResetError';
    }
}

type ResetWallet = Pick<StoredWallet, 'id' | 'source' | 'address'>;

export interface WalletResetDependencies {
    getWallets(): Promise<ResetWallet[]>;
    deleteTrackedInAppWalletSecrets(walletIds: string[]): Promise<void>;
    endWalletConnectSessions(): Promise<void>;
    clearAuthToken(): Promise<void>;
    clearAppLockPreference(): Promise<void>;
    /** PIN record, attempt counter, biometric token and the two sub-settings. */
    clearAppLockPinData(): Promise<void>;
    /**
     * The home-screen icon back to the default. Developer mode's preference
     * dies with app storage, but the DEV icon is a system setting and would
     * outlive the reset without this step. Cosmetic, so best-effort.
     */
    resetAppIcon(): Promise<void>;
    stageAppReset(): Promise<void>;
    reloadApp(): Promise<void>;
    logCleanupFailure(label: string, error: unknown): void;
}

export interface WalletResetOptions {
    clearWatchPrivateData(): Promise<void>;
}

async function withCleanupDeadline<T>(operation: Promise<T>): Promise<T> {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    try {
        return await Promise.race([
            operation,
            new Promise<never>((_resolve, reject) => {
                timeout = setTimeout(
                    () => reject(new Error('External cleanup timed out')),
                    EXTERNAL_CLEANUP_TIMEOUT_MS
                );
            }),
        ]);
    } finally {
        if (timeout) clearTimeout(timeout);
    }
}

/**
 * Erases every wallet-owned persistence layer, then restarts the JS runtime so
 * no provider, adapter or module cache can retain pre-reset state.
 *
 * Secure deletions are the commit barrier. The durable reset marker is not
 * staged unless every tracked seed, auth token and App Lock preference was
 * removed successfully; a failed attempt therefore remains retryable.
 */
export function createWalletReset(dependencies: WalletResetDependencies) {
    return async ({ clearWatchPrivateData }: WalletResetOptions): Promise<void> => {
        const wallets = await dependencies.getWallets();

        const externalCleanup = await Promise.allSettled([
            withCleanupDeadline(clearWatchPrivateData()),
            withCleanupDeadline(dependencies.endWalletConnectSessions()),
        ]);
        externalCleanup.forEach((result, index) => {
            if (result.status === 'fulfilled') return;
            const label = index === 0 ? 'Apple Watch privacy' : 'WalletConnect sessions';
            dependencies.logCleanupFailure(label, result.reason);
        });

        const secureDeletion = await Promise.allSettled([
            dependencies.deleteTrackedInAppWalletSecrets(
                wallets.filter(wallet => isInAppSource(wallet.source)).map(wallet => wallet.id)
            ),
            dependencies.clearAuthToken(),
            dependencies.clearAppLockPreference(),
            dependencies.clearAppLockPinData(),
        ]);
        const secureFailures = secureDeletion.filter(
            (result): result is PromiseRejectedResult => result.status === 'rejected'
        );
        if (secureFailures.length > 0) {
            secureFailures.forEach(result =>
                dependencies.logCleanupFailure('secure data', result.reason)
            );
            throw new WalletResetError('secure-data');
        }

        try {
            await dependencies.stageAppReset();
        } catch (error) {
            dependencies.logCleanupFailure('reset staging', error);
            throw new WalletResetError('reset-staging');
        }

        // Strictly after the journal is staged: the secure barrier has already
        // deleted the lock flag, so a kill during the icon's system alert must
        // land on a launch that still finalizes the wipe. Deadlined — a hung
        // native icon call must not stall a reset whose secrets are gone.
        try {
            await withCleanupDeadline(dependencies.resetAppIcon());
        } catch (error) {
            dependencies.logCleanupFailure('app icon', error);
        }

        try {
            await dependencies.reloadApp();
        } catch (error) {
            dependencies.logCleanupFailure('app reload', error);
            throw new WalletResetError('reload');
        }
    };
}
