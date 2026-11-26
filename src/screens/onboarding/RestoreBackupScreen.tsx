import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import {
    ActivityIndicator,
    AppState,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { AppButton, variantColors } from '@/src/components/ui/AppButton';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import { PasswordField } from '@/src/components/ui/PasswordField';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { SelectionLine } from '@/src/components/ui/SelectionLine';
import { useWalletSetupCompletion } from '@/src/hooks/useWalletSetupCompletion';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useToast } from '@/src/contexts/ToastContext';
import {
    accountsRestoredOnto,
    asksOnPhone,
    buildImportRows,
    describeImportOutcome,
    describeRestoreRun,
    droppedTooLargeIn,
    hasRecoveryToKeep,
    restoreAction,
    restoreRunKeepsRecovery,
    backupRowSource,
    groupImportRows,
    selectableIds,
    selectionOnPhone,
    watchesKeptRow,
    summarizeBackup,
    toggleSelection,
    transferReadError,
    transferUnlockError,
    type BackupImportRow,
    type ImportOutcome,
    type RestoreOnPhone,
} from '@/src/lib/backup-import';
import {
    decryptWalletBackup,
    getBackupAccountSecret,
    getBackupLedgerAccount,
    isAccountTransfer,
    keptAccountCount,
    listBackupAccounts,
    parseWalletBackupJson,
    keepBackupRelations,
    recoveryFromBackup,
    relationsFromBackup,
    WalletBackupError,
    type BackupVault,
    type WalletBackupEnvelope,
} from '@/src/lib/wallet-backup';
import { deriveAddressFromSecret } from '@/src/lib/in-app-wallet';
import {
    keepInRecoveryPackage,
    loadRecoveryPackage,
    RecoveryPackageFullError,
} from '@/src/lib/wallet-recovery-store';
import { canonicalAddress, type RecoveryPackage } from '@/src/lib/wallet-recovery';
import { watchableInFile, watchKeepsKind, watchKeptAccount } from '@/src/lib/unsignable-account';
import { mergeRoutePreferences } from '@/src/lib/route-preferences';
import { listDefinitionRowsHere } from '@/src/hooks/useDefinitionRows';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import type { KeptRowIdentity, StoredWallet } from '@/src/types/wallet';
import { delegateProvenWatched, settleRestoredRows } from '@/src/lib/restore-routes';
import { proveRoutes } from '@/src/lib/routed-signing';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { signsInWallet } from '@/src/lib/multisig-signatories';
import { attachSignerToWatched, getWallets } from '@/src/lib/wallet-store';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    captureNetworkCacheScope,
    writeRefusalOf,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import { offers } from '@/src/backendless/features';
import { captureError } from '@/src/lib/sentry-utils';
import {
    alpha,
    componentSizes,
    ColorPalette,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useKeyboardDone } from '@/src/components/ui/KeyboardDoneBar';
import * as Haptics from 'expo-haptics';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { ChoiceField } from '@/src/components/ui/ChoiceField';
import { usePreference } from '@/src/lib/preference-store';
import { devAccountAddress, enabledDevAccountsStore } from '@/src/lib/dev-accounts';
import { forgetDevAccountsRecords } from '@/src/lib/proxy-relationships-store';
import { QrTransferScanner } from '@/src/components/QrTransferScanner';
import { TransferCodeField } from '@/src/components/TransferCodeField';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { Icon } from '@/src/components/icons';

/**
 * Where the backup comes from: a file (or pasted text), or the QR codes the extension shows —
 * the transfer opens straight on the camera, and its password is the one set in the extension.
 */
type RestoreMode = 'file' | 'transfer';

type Props = {
    navigation: StackNavigationProp<WalletSetupParamList, 'RestoreBackup'>;
    mode?: RestoreMode;
};

/** File → password → pick accounts. Each step only starts once the previous one succeeded. */
type Step = 'file' | 'password' | 'accounts';

/** What the file says of a row's account, kept on the row it becomes here. */
const keptOf = (row: BackupImportRow): KeptRowIdentity => ({
    id: row.id,
    ...(row.createdAt ? { createdAt: row.createdAt } : {}),
    ...(row.pinned === false ? { pinned: false as const } : {}),
});

/** The extension's QR codes, read into the same restore. */
export function TransferFromExtensionScreen({
    navigation,
}: {
    navigation: StackNavigationProp<WalletSetupParamList, 'TransferFromExtension'>;
}) {
    return (
        <RestoreBackupScreen
            navigation={
                navigation as unknown as StackNavigationProp<WalletSetupParamList, 'RestoreBackup'>
            }
            mode="transfer"
        />
    );
}

export function RestoreBackupScreen({ navigation, mode = 'file' }: Props) {
    const { colors } = useTheme();
    const { inputAccessoryViewID, doneBar } = useKeyboardDone();
    const wallet = useWallet();
    const { capabilities } = useNetwork();
    const completeSetup = useWalletSetupCompletion(navigation);
    const { showToast } = useToast();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    const [step, setStep] = useState<Step>('file');
    const [envelope, setEnvelope] = useState<WalletBackupEnvelope | null>(null);
    const [vault, setVault] = useState<BackupVault | null>(null);
    const [password, setPassword] = useState('');
    const [pasted, setPasted] = useState('');
    const [showPaste, setShowPaste] = useState(false);
    /** The camera is reading the extension's QR codes: the transfer's first step. */
    const [scanning, setScanning] = useState(mode === 'transfer');
    /** A fresh scanner after a series that did not open as a backup. */
    const [scanKey, setScanKey] = useState(0);
    /** Every code came in: said on the password step, where the camera no longer is. */
    const [received, setReceived] = useState(false);
    const [selected, setSelected] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Accounts a run could not import, kept on screen with their reason instead of a count. */
    const [failures, setFailures] = useState<ImportOutcome[]>([]);
    /** The last run could not keep what the file carries beside its keys. */
    const [keepFailed, setKeepFailed] = useState(false);
    /**
     * The package as saved when the backup opened, read before its accounts are shown: which
     * kept rows can be watched without losing what they are. Null when it does not read — then
     * none is offered, as the run could not prove it kept them.
     */
    const [storedPackage, setStoredPackage] = useState<RecoveryPackage | null>(null);
    const watchable = useMemo(() => {
        if (!vault || !storedPackage) return new Set<string>();
        try {
            return watchableInFile(storedPackage, recoveryFromBackup(vault));
        } catch {
            return new Set<string>();
        }
    }, [vault, storedPackage]);

    const summary = envelope ? summarizeBackup(envelope) : null;
    /** One account from the extension: opened with its confirmation code, added as it opens. */
    const accountTransfer = envelope !== null && isAccountTransfer(envelope);
    const { state: appLockState } = useAppLock();
    // A real lock, not the privacy cover a passing system sheet or Face ID raises.
    const locked = appLockState.status === 'enabled' && appLockState.session !== 'unlocked';
    /** Bumped whenever the opened backup is dropped: work begun before belongs to nothing. */
    const openedGeneration = useRef(0);
    // Add to this phone's accounts, or replace them: asked only where the phone holds any
    // and the file has an accounts step — a single account sent over is always added.
    const [onPhone, setOnPhone] = useState<RestoreOnPhone>('add');
    const devAccountsOn = usePreference(enabledDevAccountsStore);
    // Every account on this phone: the stored ones, any network's, and a session's own.
    const idsHere = [
        ...wallet.walletsDurable.map(w => w.id),
        ...wallet.wallets.filter(w => w.ephemeral).map(w => w.id),
    ];
    const asksPhone = asksOnPhone({
        accountTransfer: envelope !== null && isAccountTransfer(envelope),
        rowsHere: idsHere.length,
        devAccountsOn: devAccountsOn.length,
    });
    const replacing = onPhone === 'replace' && asksPhone;
    const rowsFor = useCallback(
        (choice: RestoreOnPhone): BackupImportRow[] =>
            vault
                ? buildImportRows(
                      listBackupAccounts(vault),
                      accountsRestoredOnto(choice, wallet.walletsDurable),
                      watchable
                  )
                : [],
        [vault, wallet.walletsDurable, watchable]
    );
    const rows: BackupImportRow[] = useMemo(() => rowsFor(onPhone), [rowsFor, onPhone]);
    const chooseOnPhone = (to: RestoreOnPhone) => {
        setSelected(current =>
            selectionOnPhone(current, to, { add: rowsFor('add'), replace: rowsFor('replace') })
        );
        setOnPhone(to);
    };
    const available = selectableIds(rows);
    const allAvailableSelected = available.every(id => selected.includes(id));
    /** Keyless accounts this run does not put in the list: kept on every run. A Ledger or
     *  watch-only row selected, or already here, is in the list, so is not one. */
    const keptCount = vault
        ? keptAccountCount(
              vault,
              [...selected, ...rows.filter(row => row.alreadyPresent).map(row => row.id)],
              rows
                  .filter(row => watchesKeptRow(row) && selected.includes(row.id))
                  .map(row => row.address)
          )
        : 0;
    /** Pending data the file carries beyond its accounts; keeping it stays possible. After a
     *  failed save, whatever a run keeps — site permissions too — can be tried again. */
    const recoveryToKeep = useMemo(() => {
        if (!vault) return false;
        try {
            const recovery = recoveryFromBackup(vault);
            const relations = relationsFromBackup(vault);
            return keepFailed
                ? restoreRunKeepsRecovery(recovery, relations)
                : hasRecoveryToKeep(recovery, relations);
        } catch {
            // Unreadable here means the run will try and say so; the button must not hide it.
            return true;
        }
    }, [vault, keepFailed]);
    const action = restoreAction({
        selectedCount: selected.length,
        keptCount,
        retrying: failures.length > 0,
        recoveryToKeep,
        replacing,
    });
    const canRun = action.enabled;
    const { importable, blocked } = useMemo(() => groupImportRows(rows), [rows]);
    // Collapsed by default: these accounts are here to show nothing went missing, not to be read.
    const [showBlocked, setShowBlocked] = useState(false);

    const failWith = (cause: unknown, fallback: string) => {
        setError(cause instanceof WalletBackupError ? cause.message : fallback);
    };

    const acceptJson = (json: string): boolean => {
        try {
            const parsed = parseWalletBackupJson(json);
            // A single account only ever comes over the camera, sealed for this moment.
            if (mode === 'file' && isAccountTransfer(parsed)) {
                setError('Unsupported backup format.');
                return false;
            }
            setEnvelope(parsed);
            setError(null);
            setStep('password');
            return true;
        } catch (cause) {
            if (mode === 'transfer') setError(transferReadError(cause));
            else failWith(cause, 'Backup file is invalid.');
            return false;
        }
    };

    // Back to where it was opened from: Restore accounts, when the transfer was chosen there, or
    // out of the setup flow when it is the first screen (the PIN step replaces itself).
    const leave = () =>
        navigation.canGoBack() ? navigation.goBack() : navigation.getParent()?.goBack();

    // A new series is a new backup: nothing typed or opened for the last one is kept.
    const scanAgain = () => {
        openedGeneration.current += 1;
        setError(null);
        setFailures([]);
        setKeepFailed(false);
        setReceived(false);
        setPassword('');
        setVault(null);
        setSelected([]);
        setOnPhone('add');
        setEnvelope(null);
        setStep('file');
        setScanKey(key => key + 1);
        setScanning(true);
    };

    const pickFile = async () => {
        setError(null);
        try {
            const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
            if (result.canceled || !result.assets?.[0]) return;
            const json = await new File(result.assets[0].uri).text();
            acceptJson(json);
        } catch (cause) {
            captureError(cause, 'wallet', 'backup_pick_file');
            setError('Could not read that file.');
        }
    };

    // 600k PBKDF2 rounds on the JS thread: seconds of work, so the button states it plainly.
    const unlock = async (secret: string = password) => {
        if (!envelope || busy) return;
        setBusy(true);
        setError(null);
        const generation = openedGeneration.current;
        try {
            const opened = await decryptWalletBackup(envelope, secret);
            // Dropped while it was deriving (the app went away or locked): it is not opened now.
            if (openedGeneration.current !== generation) return;
            // Read before the list shows, so a kept row is offered to watch from the first frame.
            const stored = await loadRecoveryPackage().catch(cause => {
                captureError(cause, 'wallet', 'backup_read_package');
                return null;
            });
            if (openedGeneration.current !== generation) return;
            setStoredPackage(stored);
            // The password has done its work: it is not kept beside the opened keys.
            setPassword('');
            const openedRows = buildImportRows(listBackupAccounts(opened), wallet.walletsDurable);
            const ids = selectableIds(openedRows);
            setOnPhone('add');
            setVault(opened);
            setSelected(ids);
            setStep('accounts');
            // One account, sent on purpose, and the code proved it came from this person's
            // extension: it goes straight in. One that cannot be added stays, its reason in view.
            if (isAccountTransfer(envelope)) {
                if (ids.length === 1) await runImport(opened, openedRows, ids);
                else setShowBlocked(true);
            }
        } catch (cause) {
            const transferError =
                mode === 'transfer'
                    ? transferUnlockError(cause, isAccountTransfer(envelope))
                    : null;
            if (transferError) setError(transferError);
            else failWith(cause, 'Could not open this backup.');
        } finally {
            setBusy(false);
        }
    };

    /**
     * A watched or Ledger account adds no key here: a watched address, or a Ledger's public
     * record whose key the device confirms before anything is signed. A kept kind is watched
     * only once this run's package keeps its definition (`keptKind`), so the next backup still
     * writes what it is.
     */
    const importKeyless = async (
        opened: BackupVault,
        row: BackupImportRow,
        keptKind: (row: BackupImportRow) => Promise<boolean>
    ): Promise<ImportOutcome> => {
        try {
            if (row.addsAs === 'watch') {
                if (watchesKeptRow(row) && !(await keptKind(row))) {
                    return {
                        id: row.id,
                        label: row.label,
                        status: 'failed',
                        error: 'Its record could not be saved — not added',
                    };
                }
                await watchKeptAccount(wallet.addViewOnlyWallet, {
                    address: row.address,
                    label: row.name,
                    kept: keptOf(row),
                });
            } else {
                // No secret to derive from: the record itself was checked when the file
                // was read (canonical path, address encoded by the key).
                const ledger = getBackupLedgerAccount(opened, row.id);
                if (!ledger) {
                    return {
                        id: row.id,
                        label: row.label,
                        status: 'failed',
                        error: 'The Ledger record does not match its address',
                    };
                }
                await wallet.restoreLedgerWallet(ledger, row.name, keptOf(row));
            }
            return { id: row.id, label: row.label, status: 'imported' };
        } catch (cause) {
            captureError(
                cause,
                'wallet',
                row.kind === 'ledger' ? 'backup_import_ledger' : 'backup_import_account'
            );
            return {
                id: row.id,
                label: row.label,
                status: 'failed',
                error: cause instanceof Error ? cause.message : 'Import failed',
            };
        }
    };

    // A watched account the file brought that a key here reaches is the delegated account the
    // extension wrote as watch-only. A failed read leaves it watched, as it came.
    const delegateWatched = async (watched: readonly BackupImportRow[]) => {
        if (watched.length === 0 || !offers(capabilities, 'routedSigning')) return;
        let scope: NetworkCacheScope | null = null;
        try {
            // One network for the proof and the write: the client and its scope taken together.
            const client = getActiveSubtensorClient();
            scope = captureNetworkCacheScope();
            const on = scope;
            const attached = await delegateProvenWatched(
                watched.map(row => row.address),
                {
                    wallets: getWallets,
                    proven: async (target, wallets) =>
                        (await proveRoutes(client, { target, wallets })).proven,
                    attach: address =>
                        attachSignerToWatched(address, { v: 1, kind: 'delegated' }, { scope: on }),
                }
            );
            if (attached > 0) await wallet.reloadWallets();
        } catch (cause) {
            // The network left meanwhile: expected, and the rows stay watched, as they came.
            if (scope && writeRefusalOf(scope, 'changes')) return;
            captureError(cause, 'wallet', 'backup_prove_routes');
        }
    };

    const runImport = async (
        opened: BackupVault,
        importRows: readonly BackupImportRow[],
        ids: readonly string[]
    ) => {
        setBusy(true);
        setError(null);
        setFailures([]);
        const generation = openedGeneration.current;
        // Every run keeps what the file carries beside the keys — keyless accounts, pending
        // operations, call data, site permissions, quarantine — validated, then merged into the
        // saved package, so the next backup from this phone gives them back. A failure here
        // does not hold back the keys: they import, and the run says what was not kept.
        let keptSaved = true;
        let keptFull = false;
        // Call data too large to keep is set aside, not lost in silence: the run says so.
        let droppedTooLarge = 0;
        // The file's remembered routes merge in, newest wins: a convenience, so a
        // failure is swallowed — the keys and the package never wait on it.
        await mergeRoutePreferences(opened.routePreferences).catch(() => undefined);
        try {
            const recovery = recoveryFromBackup(opened);
            if (restoreRunKeepsRecovery(recovery, {})) {
                await keepInRecoveryPackage(recovery);
                droppedTooLarge = droppedTooLargeIn(recovery);
            }
        } catch (cause) {
            captureError(cause, 'wallet', 'backup_keep_recovery');
            keptSaved = false;
            keptFull = cause instanceof RecoveryPackageFullError;
        }
        // The file's proxy records, kept apart: never in the way of its keys or its package.
        const recordsKept = (await keepBackupRelations(opened)) !== 'failed';
        // A run is clean once the package and the records are both kept; either one failed is
        // tried again from the vault still open, as the package is.
        const keptAll = keptSaved && recordsKept;
        setKeepFailed(!keptAll);
        // Once the keys are in, a kept multisig or pure proxy this wallet can sign for on the
        // network in view becomes an account, as if added here by hand.
        const listHere = async (): Promise<StoredWallet[]> => {
            if (!keptSaved) return [];
            try {
                const listed = await listDefinitionRowsHere();
                if (listed.length > 0) await wallet.reloadWallets();
                return listed;
            } catch (cause) {
                captureError(cause, 'wallet', 'backup_list_definitions');
                return [];
            }
        };
        const keptAfter = (listed: readonly StoredWallet[], watched: readonly string[] = []) =>
            keptAccountCount(
                opened,
                [...ids, ...importRows.filter(row => row.alreadyPresent).map(row => row.id)],
                [...listed.map(row => row.address), ...watched]
            );
        const listedKinds = (listed: readonly StoredWallet[]) => ({
            multisigs: listed.filter(row => signerDescriptorOf(row)?.kind === 'multisig').length,
            pures: listed.filter(row => signerDescriptorOf(row)?.kind === 'pure_proxy').length,
        });
        if (ids.length === 0) {
            const listed = await listHere();
            setBusy(false);
            const line = describeRestoreRun({
                importMessage: null,
                keptCount: keptAfter(listed),
                keptSaved,
                keptFull,
                droppedTooLarge,
                listed: listedKinds(listed),
                recordsKept,
            });
            showToast(line, { type: keptAll ? 'success' : 'error' });
            if (keptAll) completeSetup();
            // Dropped meanwhile: there is nothing left to try keeping again from.
            else if (openedGeneration.current === generation) setError(line);
            return;
        }
        const outcomes: ImportOutcome[] = [];
        // Read once, after the keep: a kept row is watched only where the definition it was
        // offered for is the one the package holds now.
        let afterKeep: Promise<RecoveryPackage | null> | null = null;
        const fileDefinitions = (() => {
            try {
                return recoveryFromBackup(opened).accounts;
            } catch {
                return {};
            }
        })();
        const keptKind = async (row: BackupImportRow): Promise<boolean> => {
            if (!keptSaved) return false;
            afterKeep ??= loadRecoveryPackage().catch(() => null);
            const pkg = await afterKeep;
            const def = fileDefinitions[canonicalAddress(row.address) ?? row.address];
            return (
                pkg !== null && def !== undefined && watchKeepsKind(pkg, row.address, def.signer)
            );
        };
        // An imported key or Ledger becomes the active account; a watched address only when
        // nothing is active yet, as it cannot sign.
        for (const row of importRows.filter(item => ids.includes(item.id))) {
            if (row.addsAs === 'watch' || row.addsAs === 'ledger') {
                outcomes.push(await importKeyless(opened, row, keptKind));
                continue;
            }
            if (row.addsAs !== 'key') continue;
            const secret = getBackupAccountSecret(opened, row.id);
            if (!secret) {
                outcomes.push({
                    id: row.id,
                    label: row.label,
                    status: 'failed',
                    error: 'No usable account secret',
                });
                continue;
            }
            try {
                // The seed must reproduce the address the backup recorded. If it does not, the
                // file disagrees with itself and importing would silently add a stranger.
                const derived = await deriveAddressFromSecret(secret.secret, secret.cryptoType);
                if (derived.address !== row.address) {
                    outcomes.push({
                        id: row.id,
                        label: row.label,
                        status: 'failed',
                        error: 'The secret does not match the address in the backup',
                        // The file says the same on every try: nothing to try again.
                        retryable: false,
                    });
                    continue;
                }
                await wallet.importInAppWallet(
                    secret.secret,
                    row.name ?? '',
                    secret.cryptoType,
                    keptOf(row)
                );
                outcomes.push({ id: row.id, label: row.label, status: 'imported' });
            } catch (cause) {
                captureError(cause, 'wallet', 'backup_import_account');
                outcomes.push({
                    id: row.id,
                    label: row.label,
                    status: 'failed',
                    error: cause instanceof Error ? cause.message : 'Import failed',
                });
            }
        }
        const added = (row: BackupImportRow) =>
            outcomes.some(outcome => outcome.id === row.id && outcome.status === 'imported');
        const watched = importRows.filter(row => row.kind === 'watch_only' && added(row));
        const watchedKept = importRows
            .filter(row => watchesKeptRow(row) && added(row))
            .map(row => row.address);
        const listed = await settleRestoredRows({
            list: listHere,
            delegate: () => delegateWatched(watched),
            signers: async () => (await getWallets()).filter(signsInWallet).length,
        });
        setBusy(false);

        const { message, failed } = describeImportOutcome(outcomes);
        const ledgerAdded = outcomes.some(
            outcome =>
                outcome.status === 'imported' &&
                importRows.find(row => row.id === outcome.id)?.kind === 'ledger'
        );
        const line = describeRestoreRun({
            importMessage: ledgerAdded
                ? `${message} Connect your Ledger in Accounts to sign.`
                : message,
            keptCount: keptAfter(listed, watchedKept),
            keptSaved,
            keptFull,
            droppedTooLarge,
            listed: listedKinds(listed),
            recordsKept,
        });
        showToast(line, {
            type: failed.length === outcomes.length || !keptAll ? 'error' : 'success',
        });

        // Only a clean run may leave on its own. With anything failed the screen stays: the
        // accounts that did not make it are named here with their reason, and the vault is
        // still open, so retrying them costs no file picking and no password again.
        if (failed.length === 0 && keptAll) {
            completeSetup();
            return;
        }
        // Dropped meanwhile: nothing is open to retry from, so nothing is offered for it.
        if (openedGeneration.current !== generation) return;
        if (!keptAll) setError(line);
        setFailures(failed);
        setSelected(
            failed.filter(outcome => outcome.retryable !== false).map(outcome => outcome.id)
        );
    };

    const importSelected = async () => {
        // A run may keep the rest of the file with nothing selected (`restoreAction`).
        if (!vault || busy || !canRun) return;
        if (replacing) {
            // The phone emptied first, once per opened file: every account removed as Remove
            // does — keys, definitions, records — then the dev accounts switched off, their
            // records gone before the file's are kept. Removed first, the account in view moves
            // on to a dev account at most, which leaves with its switch. Nothing is restored if
            // this fails; the file stays open to try again, and the removal is never repeated
            // on what is already gone.
            setBusy(true);
            setError(null);
            try {
                await wallet.removeWallets(idsHere);
                const devOn = enabledDevAccountsStore.getCached();
                if (!(await enabledDevAccountsStore.set([]))) throw new Error('dev accounts');
                // Never in the way of a removal already done: records left are said, not
                // fatal; awaited, so they go before the file's own are kept.
                await forgetDevAccountsRecords(devOn.map(devAccountAddress)).catch(error =>
                    console.warn('[Restore] Dev accounts’ proxy records left:', error)
                );
            } catch (cause) {
                captureError(cause, 'wallet', 'backup_replace_phone');
                setBusy(false);
                setError('Could not clear this phone. Nothing was restored.');
                return;
            }
            // Emptied: a retry adds what failed, it never empties the phone again.
            setOnPhone('add');
        }
        await runImport(vault, rows, selected);
    };

    // The opened backup holds its keys as plain text: it lives only while the screen is in front
    // of an unlocked app. Going to the background or under the lock drops it; the sealed envelope
    // stays, so coming back asks for the password or code again, not for the file or the codes.
    const dropOpened = useCallback(() => {
        openedGeneration.current += 1;
        setKeepFailed(false);
        setError(null);
        setVault(null);
        setSelected([]);
        setOnPhone('add');
        setFailures([]);
        setPassword('');
        setStep(current => (current === 'accounts' ? 'password' : current));
    }, []);
    useEffect(() => {
        if (locked) dropOpened();
    }, [locked, dropOpened]);
    useEffect(() => {
        const subscription = AppState.addEventListener('change', next => {
            if (next === 'background') dropOpened();
        });
        return () => subscription.remove();
    }, [dropOpened]);

    const renderRow = (row: BackupImportRow, index: number) => {
        const isSelected = selected.includes(row.id);
        const source = backupRowSource(row.kind);
        return (
            <React.Fragment key={row.id}>
                {index > 0 && <AccountListDivider flush />}
                <AccountListRow
                    flush="start"
                    address={row.address}
                    label={row.label}
                    badge={source ? <AccountBadge wallet={{ source }} /> : undefined}
                    note={
                        // A kept row that can be watched says so after its reason.
                        (row.blockedReason !== null && row.tickable
                            ? `${row.blockedReason}. Tick to watch it`
                            : row.blockedReason) ??
                        (row.upgradesWatchOnly
                            ? row.kind === 'ledger'
                                ? 'You watch this address; it becomes this Ledger account'
                                : 'You watch this address; importing adds its key'
                            : (row.note ?? undefined))
                    }
                    disabled={!row.tickable}
                    onPress={() => setSelected(current => toggleSelection(current, row.id))}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected, disabled: !row.tickable }}
                    trailing={<CheckboxMark checked={isSelected} disabled={!row.tickable} />}
                />
            </React.Fragment>
        );
    };

    // The code step fills the screen so its pad can sit centred, as a PIN pad does.
    const fillsScreen = step === 'password' && accountTransfer;

    return (
        <KeyboardAvoidingView
            style={s.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <ScrollView
                style={s.flex}
                contentContainerStyle={[s.content, fillsScreen && s.contentFill]}
                keyboardShouldPersistTaps="handled"
            >
                <View>
                    <ScreenHeader
                        title={mode === 'transfer' ? 'Transfer from extension' : 'Restore accounts'}
                        // The chevron is one step back and only leaves the flow from its first step.
                        // A transfer goes back to the camera from any later step: its code or password
                        // has done its work, and entering it again opens the same codes to the same
                        // result — the next useful thing is another series. A file goes accounts to
                        // password to file. Held while work is running.
                        onBack={() => {
                            if (busy) return;
                            setError(null);
                            setFailures([]);
                            setKeepFailed(false);
                            if (mode === 'transfer' && step !== 'file') scanAgain();
                            else if (step === 'accounts') dropOpened();
                            else if (step === 'password') setStep('file');
                            else leave();
                        }}
                    />
                </View>
                {/* Apart from the title, so the stack's gap starts under the step's first line. */}
                <View style={[s.steps, fillsScreen && s.contentFill]}>
                    {step === 'file' && scanning && (
                        <>
                            <View style={s.subtitleRow}>
                                <Text style={[s.subtitle, s.flex]}>
                                    Scan the QR codes in the TAOApp extension.
                                </Text>
                                <HelpHint topic="transfer-from-extension" />
                            </View>
                            <QrTransferScanner
                                key={scanKey}
                                onComplete={json => {
                                    // The camera stops either way: the extension keeps looping the
                                    // same codes, so scanning on would only read them again.
                                    setScanning(false);
                                    if (acceptJson(json)) {
                                        setReceived(true);
                                        void Haptics.notificationAsync(
                                            Haptics.NotificationFeedbackType.Success
                                        ).catch(() => undefined);
                                    }
                                }}
                                onCancel={leave}
                            />
                        </>
                    )}

                    {step === 'file' && !scanning && mode === 'transfer' && (
                        <>
                            {error && (
                                <Text style={s.error} accessibilityRole="alert">
                                    {error}
                                </Text>
                            )}
                            {/* The scanner's own buttons, so a failure reads the same wherever it is caught. */}
                            <View style={s.transferActions}>
                                <AppButton
                                    label="Scan again"
                                    variant="accent"
                                    onPress={scanAgain}
                                />
                                <AppButton label="Cancel" variant="neutral" onPress={leave} />
                            </View>
                        </>
                    )}

                    {step === 'file' && !scanning && mode === 'file' && (
                        <>
                            <Text style={s.subtitle}>
                                Open a TAOApp wallet backup file and choose which accounts to add.
                            </Text>
                            <TouchableOpacity
                                style={s.primaryButton}
                                onPress={() => void pickFile()}
                                accessibilityRole="button"
                                accessibilityLabel="Choose backup file"
                            >
                                <Text style={s.primaryButtonText}>Choose file</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={s.linkButton}
                                onPress={() => setShowPaste(value => !value)}
                                accessibilityRole="button"
                                accessibilityLabel="Paste backup instead"
                            >
                                <Text style={s.linkButtonText}>
                                    {showPaste ? 'Hide paste field' : 'Paste backup instead'}
                                </Text>
                            </TouchableOpacity>
                            {showPaste && (
                                <>
                                    <AppTextInput
                                        style={s.pasteInput}
                                        value={pasted}
                                        onChangeText={setPasted}
                                        placeholder="Paste the contents of your .tawb file"
                                        placeholderTextColor={colors.text.tertiary}
                                        multiline
                                        autoCapitalize="none"
                                        accessibilityLabel="Backup file contents"
                                        inputAccessoryViewID={inputAccessoryViewID}
                                    />
                                    {doneBar}
                                    <TouchableOpacity
                                        style={[s.primaryButton, !pasted.trim() && s.disabled]}
                                        disabled={!pasted.trim()}
                                        onPress={() => acceptJson(pasted)}
                                        accessibilityRole="button"
                                        accessibilityState={{ disabled: !pasted.trim() }}
                                    >
                                        <Text
                                            style={[
                                                s.primaryButtonText,
                                                !pasted.trim() && s.disabledText,
                                            ]}
                                        >
                                            Read backup
                                        </Text>
                                    </TouchableOpacity>
                                </>
                            )}
                            {/* The other way in: no file, but the extension is at hand. */}
                            <View>
                                <SettingsSection title="No backup file?">
                                    <SettingsRow
                                        icon="transfer-from-extension"
                                        title="Transfer from extension"
                                        description="Scan QR codes from the TAOApp browser extension"
                                        trailing="chevron"
                                        onPress={() => navigation.navigate('TransferFromExtension')}
                                        accessibilityLabel="Transfer from extension"
                                        accessibilityHint="Add accounts by scanning QR codes from the TAOApp browser extension"
                                        testID="restore-transfer-from-extension"
                                    />
                                </SettingsSection>
                            </View>
                        </>
                    )}

                    {step === 'password' && accountTransfer && (
                        <View style={s.codeStep}>
                            <Text style={[s.subtitle, s.centered]}>
                                Enter the confirmation code from the TAOApp extension.
                            </Text>
                            <TransferCodeField
                                onFilled={code => void unlock(code)}
                                error={error}
                                disabled={busy}
                                testIDPrefix="transfer-code"
                            />
                            {/* Holds its place while idle, so the pad never moves when it appears. */}
                            <View
                                style={[s.busyRow, s.centeredRow, !busy && s.hidden]}
                                accessibilityElementsHidden={!busy}
                                importantForAccessibility={busy ? 'auto' : 'no-hide-descendants'}
                            >
                                <ActivityIndicator size="small" color={colors.text.tertiary} />
                                <Text style={s.note}>Checking the code…</Text>
                            </View>
                        </View>
                    )}

                    {step === 'password' && summary && !accountTransfer && (
                        <>
                            <View style={s.card}>
                                {received && <Text style={s.cardLine}>All QR codes received</Text>}
                                <Text style={s.cardLine}>Created {summary.createdAt}</Text>
                                <Text style={s.cardLine}>
                                    {summary.accountCount}{' '}
                                    {summary.accountCount === 1 ? 'account' : 'accounts'} inside
                                </Text>
                                {summary.hint && (
                                    <Text style={s.cardHint}>Hint: {summary.hint}</Text>
                                )}
                            </View>
                            {mode === 'transfer' && (
                                <Text style={s.note}>
                                    Your TAOApp extension password, or the one you set for this
                                    transfer
                                </Text>
                            )}
                            <PasswordField
                                value={password}
                                onChangeText={setPassword}
                                placeholder={
                                    mode === 'transfer' ? 'Extension password' : 'Backup password'
                                }
                                testID="backup-password"
                                // The file is chosen and the password is the only thing
                                // left to type: the step opens ready for it.
                                autoFocus
                                onSubmitEditing={() => void unlock()}
                            />
                            <TouchableOpacity
                                style={[s.primaryButton, (busy || !password) && s.disabled]}
                                disabled={busy || !password}
                                onPress={() => void unlock()}
                                accessibilityRole="button"
                                accessibilityState={{ disabled: busy || !password, busy }}
                            >
                                {busy ? (
                                    <View style={s.busyRow}>
                                        <ActivityIndicator
                                            size="small"
                                            color={colors.text.tertiary}
                                        />
                                        <Text style={[s.primaryButtonText, s.disabledText]}>
                                            Decrypting…
                                        </Text>
                                    </View>
                                ) : (
                                    <Text
                                        style={[s.primaryButtonText, !password && s.disabledText]}
                                    >
                                        Open backup
                                    </Text>
                                )}
                            </TouchableOpacity>
                            {busy && (
                                <Text style={s.note}>
                                    This takes a few seconds — the backup is deliberately slow to
                                    unlock.
                                </Text>
                            )}
                        </>
                    )}

                    {step === 'accounts' && (
                        <>
                            {asksPhone && (
                                <ChoiceField
                                    label="On this phone"
                                    options={[
                                        { value: 'add', label: 'Add' },
                                        { value: 'replace', label: 'Replace' },
                                    ]}
                                    value={onPhone}
                                    onChange={chooseOnPhone}
                                    help="restore-replace"
                                    disabled={busy}
                                />
                            )}
                            <SelectionLine
                                text={`${available.length} of ${rows.length} can be imported`}
                                selectable={available.length}
                                allSelected={allAvailableSelected}
                                // Select all is the importable rows: a kept row ticked to be
                                // watched stays as it was ticked.
                                onToggleAll={() =>
                                    setSelected(current =>
                                        allAvailableSelected
                                            ? current.filter(id => !available.includes(id))
                                            : [...new Set([...current, ...available])]
                                    )
                                }
                                testID="restore-select-all"
                            />

                            {importable.length > 0 && <View>{importable.map(renderRow)}</View>}

                            {blocked.length > 0 && (
                                <>
                                    <TouchableOpacity
                                        style={s.blockedToggle}
                                        onPress={() => setShowBlocked(current => !current)}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${blocked.length} accounts cannot be imported`}
                                        accessibilityState={{ expanded: showBlocked }}
                                    >
                                        <Icon
                                            name={showBlocked ? 'expand' : 'open'}
                                            role="control"
                                            color={colors.text.tertiary}
                                        />
                                        <Text style={s.blockedToggleText}>
                                            {blocked.length} cannot be imported
                                        </Text>
                                    </TouchableOpacity>
                                    {showBlocked && <View>{blocked.map(renderRow)}</View>}
                                </>
                            )}
                        </>
                    )}

                    {failures.length > 0 && (
                        <View style={s.failureBlock} accessibilityRole="alert">
                            <Text style={s.failureTitle}>
                                {failures.length === 1
                                    ? 'One account could not be imported'
                                    : `${failures.length} accounts could not be imported`}
                            </Text>
                            {failures.map(outcome => (
                                <View key={outcome.id} style={s.failureRow}>
                                    <Text style={s.failureLabel}>{outcome.label}</Text>
                                    <Text style={s.error}>{outcome.error ?? 'Import failed'}</Text>
                                </View>
                            ))}
                            <Text style={s.note}>
                                {accountTransfer
                                    ? 'Still selected. Try again — no need to scan or enter the code again.'
                                    : mode === 'transfer'
                                      ? 'Still selected. Try again — no need to scan or enter the password again.'
                                      : 'Still selected. Try again — no need to pick the file or enter the password again.'}
                            </Text>
                        </View>
                    )}

                    {error &&
                        !(mode === 'transfer' && step === 'file' && !scanning) &&
                        !(accountTransfer && step === 'password') && (
                            <Text style={s.error} accessibilityRole="alert">
                                {error}
                            </Text>
                        )}
                </View>
            </ScrollView>

            {/* Outside the scroll view: with a long backup the action would otherwise sit far
                below the fold, and the count it carries is what the user is deciding on. */}
            {step === 'accounts' && (
                <ScreenFooter framed>
                    {/* An account transfer with nothing to add or keep for later: the account
                        is here already, or cannot be. Nothing is "the rest" of one account. */}
                    {accountTransfer && (!canRun || (selected.length === 0 && keptCount === 0)) ? (
                        // One account this phone cannot take: its reason is above, the way out here.
                        <AppButton label="Close" variant="neutral" onPress={leave} />
                    ) : (
                        <>
                            <TouchableOpacity
                                style={[
                                    s.primaryButton,
                                    // Replacing deletes what is on this phone: said in danger's hue.
                                    replacing && s.dangerButton,
                                    (busy || !canRun) && s.disabled,
                                ]}
                                disabled={busy || !canRun}
                                onPress={() => void importSelected()}
                                accessibilityRole="button"
                                accessibilityState={{ disabled: busy || !canRun, busy }}
                            >
                                {busy ? (
                                    <View style={s.busyRow}>
                                        <ActivityIndicator
                                            size="small"
                                            color={colors.text.tertiary}
                                        />
                                        <Text style={[s.primaryButtonText, s.disabledText]}>
                                            Importing…
                                        </Text>
                                    </View>
                                ) : (
                                    <Text
                                        style={[
                                            s.primaryButtonText,
                                            replacing && s.dangerButtonText,
                                            !canRun && s.disabledText,
                                        ]}
                                    >
                                        {action.label}
                                    </Text>
                                )}
                            </TouchableOpacity>

                            {/* Some accounts did land, or only keeping the rest failed; leaving must stay
                        possible without retrying. */}
                            {(failures.length > 0 || keepFailed) && !busy && (
                                <TouchableOpacity
                                    style={s.secondaryAction}
                                    onPress={() => completeSetup()}
                                    accessibilityRole="button"
                                    accessibilityLabel="Finish without retrying"
                                >
                                    <Text style={s.linkButtonText}>Finish without retrying</Text>
                                </TouchableOpacity>
                            )}
                        </>
                    )}
                </ScreenFooter>
            )}

            {/* Leaving the code step is one tap at the bottom, where the thumb already is.
                Held while the code is checked and the account goes in. */}
            {step === 'password' && accountTransfer && (
                <ScreenFooter framed>
                    <AppButton label="Cancel" variant="neutral" onPress={leave} disabled={busy} />
                </ScreenFooter>
            )}
        </KeyboardAvoidingView>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: { flex: 1 },
        flex: { flex: 1 },
        content: {
            padding: layout.screenPadding,
            paddingBottom: spacing.xl,
        },
        steps: { gap: spacing.sm },
        subtitle: { ...textStyles(colors).body, color: colors.text.secondary },
        subtitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        transferActions: { gap: spacing.md },
        card: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            padding: spacing.base,
            gap: spacing.xs,
        },
        cardLine: { ...textStyles(colors).body, color: colors.text.primary },
        cardHint: { ...textStyles(colors).caption, color: colors.text.secondary },
        input: {
            minHeight: componentSizes.touchTarget,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            paddingHorizontal: spacing.md,
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        pasteInput: {
            minHeight: componentSizes.textArea.backup,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).caption,
            color: colors.text.primary,
            textAlignVertical: 'top',
        },
        primaryButton: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.base,
        },
        primaryButtonText: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.background.primary,
        },
        busyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        contentFill: { flexGrow: 1 },
        codeStep: { flex: 1, justifyContent: 'center', gap: spacing.lg },
        centered: { textAlign: 'center' },
        centeredRow: { justifyContent: 'center' },
        hidden: { opacity: 0 },
        linkButton: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        linkButtonText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            padding: spacing.md,
            borderRadius: layout.radius.card,
            backgroundColor: colors.background.secondary,
        },
        rowSelected: { backgroundColor: colors.accent.primary + alpha.tint },
        rowText: { flex: 1, gap: spacing.xs },
        rowTitle: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
        blockedToggle: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        blockedToggleText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.secondary,
        },
        note: { ...textStyles(colors).caption, color: colors.text.secondary },
        error: { ...textStyles(colors).caption, color: colors.status.error },
        failureBlock: {
            gap: spacing.sm,
            padding: spacing.base,
            borderRadius: layout.radius.card,
            backgroundColor: colors.status.error + alpha.tint,
        },
        failureRow: { gap: spacing.xxs },
        failureTitle: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        failureLabel: { ...textStyles(colors).body, color: colors.text.primary },
        secondaryAction: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        dangerButton: { backgroundColor: variantColors(colors, 'danger').background },
        dangerButtonText: { color: variantColors(colors, 'danger').ink },
        disabled: { backgroundColor: colors.background.tertiary },
        disabledText: { color: colors.text.tertiary },
    })
);
