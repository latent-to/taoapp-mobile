/**
 * Deleting everything TAOApp keeps on this device: the row that offers it, the sheet that
 * confirms it, and the one path that carries it out. It stands in Settings' danger zone,
 * last, apart from every setting that can be changed back.
 *
 * Past the commit barrier the sheet cannot be dismissed: the in-memory session has no
 * secure data behind it any more, so the only ways out are the reload or a restart.
 */
import { useCallback, useRef, useState } from 'react';
import { SettingsRow } from '@/src/components/SettingsRow';
import { WalletResetSheet } from '@/src/components/WalletResetSheet';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { useWatchSync } from '@/src/contexts/WatchSyncContext';
import { WalletResetError } from '@/src/lib/wallet-reset';
import { resetWalletData, retryStagedWalletResetReload } from '@/src/lib/wallet-reset-runtime';

export function SettingsWalletReset(_props: { divided?: boolean }) {
    const { state: appLockState, getCapability, requireFreshAuthentication } = useAppLock();
    const { clearPrivateData: clearWatchPrivateData } = useWatchSync();
    const [resetVisible, setResetVisible] = useState(false);
    const [resetPhase, setResetPhase] = useState<
        'authenticating' | 'deleting' | 'restart-required' | null
    >(null);
    const [resetError, setResetError] = useState<string | null>(null);
    const resetInFlightRef = useRef(false);
    const resetBusy = resetPhase === 'authenticating' || resetPhase === 'deleting';

    const handleWalletReset = useCallback(async () => {
        if (resetInFlightRef.current) return;
        resetInFlightRef.current = true;
        setResetPhase('authenticating');
        setResetError(null);
        let reloadRequested = false;
        let restartRequired = false;
        try {
            // With a wallet PIN set, the PIN itself can confirm — a broken
            // sensor or empty device enrollment is no reason to refuse, and
            // no reason to skip the challenge either.
            const pinSet = appLockState.status === 'enabled';
            const capability = await getCapability();
            if (!pinSet && !capability.available && capability.reason === 'unavailable') {
                setResetError(
                    'Device authentication is unavailable. Restore it in system settings, then try again.'
                );
                return;
            }
            if (pinSet || capability.available) {
                const authentication = await requireFreshAuthentication('Delete all wallet data');
                if (!authentication.ok) {
                    if (authentication.reason === 'cancelled') return;
                    setResetError(
                        authentication.reason === 'lockout'
                            ? 'Too many attempts. Try again later.'
                            : 'Could not confirm it is you. Try again.'
                    );
                    return;
                }
            }
            setResetPhase('deleting');
            await resetWalletData({ clearWatchPrivateData });
            reloadRequested = true;
        } catch (error) {
            console.error(
                '[Settings] Wallet reset failed:',
                error instanceof Error ? error.message : 'unknown'
            );
            if (error instanceof WalletResetError) {
                if (error.stage === 'secure-data') {
                    setResetError(
                        'Some wallet data was deleted, but secure cleanup did not finish. Try again.'
                    );
                } else if (error.stage === 'reset-staging') {
                    setResetError(
                        'Secure wallet data was deleted, but the reset could not be prepared. Try again.'
                    );
                } else {
                    // The reset is committed and staged; only the JS reload failed.
                    // The stale in-memory session must not stay usable — hold the
                    // sheet in a blocking restart state instead of a dismissable error.
                    restartRequired = true;
                    setResetPhase('restart-required');
                }
            } else {
                setResetError('Wallet data could not be reset completely. Try again.');
            }
        } finally {
            if (!reloadRequested && !restartRequired) {
                resetInFlightRef.current = false;
                setResetPhase(null);
            }
        }
    }, [appLockState.status, clearWatchPrivateData, getCapability, requireFreshAuthentication]);

    const handleRestartRetry = useCallback(() => {
        void retryStagedWalletResetReload().catch(error => {
            // The blocking restart surface stays up; the words already tell the
            // user the manual way out (close and reopen the app).
            console.error('[Settings] Staged reset reload retry failed:', error);
        });
    }, []);

    // Sole row of the danger-zone section: `divided` is never set today.
    return (
        <>
            <SettingsRow
                testID="wallet-reset-row"
                icon="delete"
                title="Delete wallet data"
                description="Reset TAOApp on this device"
                trailing="chevron"
                tone="destructive"
                onPress={() => {
                    setResetError(null);
                    setResetVisible(true);
                }}
                accessibilityLabel="Delete all wallet data"
                accessibilityHint="Permanently reset TAOApp on this device"
            />
            <WalletResetSheet
                visible={resetVisible}
                busy={resetBusy}
                busyLabel={
                    resetPhase === 'authenticating'
                        ? 'Confirming identity…'
                        : 'Deleting wallet data…'
                }
                restartRequired={resetPhase === 'restart-required'}
                onRetryRestart={handleRestartRetry}
                error={resetError}
                onClose={() => {
                    if (resetBusy || resetPhase === 'restart-required') return;
                    setResetVisible(false);
                    setResetError(null);
                }}
                onConfirm={() => void handleWalletReset()}
            />
        </>
    );
}
