/**
 * The one invariant of wallet setup: no in-app key may exist on this device
 * without the wallet PIN. Create, import, backup-restore and the transfer from
 * the extension can put a secret into the keychain, so their flows open behind
 * the PIN gate while App Lock is off. Ledger and watch-only put no secret on
 * the device and walk free — App Lock stays a voluntary toggle for them.
 */
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import type { AppLockState } from '@/src/lib/app-lock';

export type WalletSetupInitialRoute = Exclude<keyof WalletSetupParamList, 'PinSetup'>;

const SECRET_SETUP_ROUTES: ReadonlySet<string> = new Set([
    'CreateIntro',
    'ImportIntro',
    'RestoreBackup',
    'TransferFromExtension',
]);

export function walletSetupNeedsPinGate(
    initialRoute: WalletSetupInitialRoute,
    lockStatus: AppLockState['status']
): boolean {
    if (!SECRET_SETUP_ROUTES.has(initialRoute)) return false;
    // Anything short of a committed, PIN-backed 'enabled' gates: a lock that
    // is still hydrating or unreadable must not let a secret slip past.
    return lockStatus !== 'enabled';
}
