import React, { useEffect, useMemo, useRef, useState } from 'react';
import { accountFormStyles } from '@/src/components/ui/account-form-styles';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { SelectionLine } from '@/src/components/ui/SelectionLine';
import { useNavigation } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { PasswordField } from '@/src/components/ui/PasswordField';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { settingsSectionStyles } from '@/src/components/SettingsRow';
import { AccountBadge, KeptBadge } from '@/src/components/ui/AccountBadge';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { ExpandableList } from '@/src/components/ui/ExpandableList';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { readSecretForBackup } from '@/src/lib/in-app-wallet';
import {
    backupExportBlocker,
    backupRows,
    carriedData,
    carriedSummary,
    cutForExport,
    exportAccountsBlocker,
    exportContinueLabel,
    exportNoKeysLine,
    keptBadgeOf,
    type BackupRow,
    type SavedAccountsState,
} from '@/src/lib/backup-export';
import { toggleSelection } from '@/src/lib/backup-import';
import {
    createWalletBackup,
    makeWalletBackupFilename,
    serializeWalletBackup,
    type ExportableAccount,
} from '@/src/lib/wallet-backup';
import { captureError } from '@/src/lib/sentry-utils';
import { loadRecoveryPackage } from '@/src/lib/wallet-recovery-store';
import { relationshipsForExport } from '@/src/lib/proxy-relationships-store';
import {
    componentSizes,
    ColorPalette,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * Writes an encrypted `.tawb` file and hands it to the share sheet. Seed phrases are read from
 * secure storage only inside the export run, and the file never lands anywhere the user did not
 * choose: it is written to the app's own cache and removed once sharing returns.
 */
export function BackupExportScreen() {
    const { colors } = useTheme();
    const navigation = useNavigation();
    const wallet = useWallet();
    const { requireFreshAuthentication } = useAppLock();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const section = settingsSectionStyles(colors, layout);

    // Every stored account, whatever network is in view: a pure of another network too, and
    // nothing a session added.
    const stored = wallet.walletsDurable;
    // Accounts and data kept from extension backups ride along in every file. Unreadable saved
    // data never blocks a backup of the keys: the file goes without them, and says so.
    const [saved, setSaved] = useState<SavedAccountsState>({ kind: 'loading' });
    useEffect(() => {
        let alive = true;
        void (async () => {
            // The proxy records are read apart: what does not read stays out, and is said so.
            const relations = await relationshipsForExport().catch(cause => {
                captureError(cause, 'wallet', 'backup_load_relations');
                return null;
            });
            try {
                const recovery = await loadRecoveryPackage();
                if (alive) setSaved({ kind: 'ready', recovery, relations });
            } catch (cause) {
                captureError(cause, 'wallet', 'backup_load_recovery');
                if (alive) setSaved({ kind: 'unreadable', relations });
            }
        })();
        return () => {
            alive = false;
        };
    }, []);

    // Every account the file can hold, one row per address: what the screen read on opening.
    // A definition a restore keeps while the screen is open is no row here, so it is never in
    // the file: the export cuts this same package to these rows' ticks.
    const rows = useMemo(
        () => backupRows(stored, saved.kind === 'ready' ? saved.recovery : null),
        [stored, saved]
    );
    // What is NOT ticked: every row starts ticked, kept definitions included.
    const [off, setOff] = useState<string[]>([]);
    // Only a row with something to write can be ticked (`writable`): the button never counts
    // an account the file cannot hold.
    const tickedOf = (section: readonly BackupRow[]) =>
        section.filter(row => row.writable && !off.includes(row.key));
    const tickedPhone = tickedOf(rows.phone);
    const tickedKept = tickedOf(rows.kept);
    const tickedKeys = [...tickedPhone, ...tickedKept].map(row => row.key);
    const tickedCount = tickedKeys.length;
    // The file's data, as the ticks define it: the blockers and the line read the cut, never
    // what an unticked account would have carried.
    // Recomputed when a tick, the rows or the package change — exactly what tickedKeys reads.
    const cut = useMemo(() => cutForExport(saved, tickedKeys), [saved, off, rows]);
    // Whether the file holds a key someone could spend from: the password's (!) says so.
    const holdsKeys = tickedPhone.some(row => row.writes === 'key');
    // Two steps: what goes in the file, then how it is locked. One screen holding both is a wall
    // of choices where only the first half matters yet.
    const [step, setStep] = useState<'accounts' | 'password'>('accounts');
    const [password, setPassword] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [hint, setHint] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // The share sheet resolves the same way whether the user saved the file or cancelled —
    // the screen cannot tell. So it never claims success; it hands the user the ending.
    const [hasShared, setHasShared] = useState(false);
    // A row appearing or going while the screen is open (a pure finishing its creation, an
    // account removed elsewhere) changes what the file would hold: a shared file no longer
    // matches what was looked at, and a gone row's tick must not outlive it onto a later row
    // of the same address. New rows start ticked, as the sections' defaults say.
    const rowKeys = [...rows.phone, ...rows.kept].map(row => row.key).join('\n');
    const seenRowKeys = useRef(rowKeys);
    useEffect(() => {
        if (seenRowKeys.current === rowKeys) return;
        seenRowKeys.current = rowKeys;
        setHasShared(false);
        const keys = new Set(rowKeys.split('\n'));
        setOff(current => current.filter(key => keys.has(key)));
    }, [rowKeys]);

    // Every Ledger account here owns its address in the file, ticked or not: an unticked
    // Ledger stays out, never replaced by an older kept copy of it.
    const ledgerAddresses = rows.phone
        .filter(row => row.writes === 'ledger')
        .map(row => row.address);
    const empty = rows.phone.length === 0 && rows.kept.length === 0;
    // Under the list: what rides in the file beside the ticked accounts.
    const carriedLine = empty ? null : carriedSummary(cut.extras);
    const noKeysLine = empty ? exportNoKeysLine(saved, cut.extras) : null;

    /**
     * Anything that changes what the file would contain invalidates the one already shared:
     * the button must go back to creating a backup rather than offering to finish, or a user
     * who edited the password would leave believing the new one is what protects the file.
     */
    const editAfterSharing =
        <T,>(apply: (value: T) => void) =>
        (value: T) => {
            setHasShared(false);
            apply(value);
        };

    const toggleRow = (key: string) => {
        setHasShared(false);
        setOff(current => toggleSelection(current, key));
    };
    const toggleSection = (section: readonly BackupRow[], allSelected: boolean) => {
        setHasShared(false);
        setOff(current =>
            allSelected
                ? [...new Set([...current, ...section.map(row => row.key)])]
                : current.filter(key => !section.some(row => row.key === key))
        );
    };

    const blocker =
        step === 'accounts'
            ? exportAccountsBlocker({ saved, selectedCount: tickedCount, extras: cut.extras })
            : backupExportBlocker({
                  selectedCount: tickedCount,
                  password,
                  confirmation,
                  carriesData: carriedData(cut.extras),
              });

    const runExport = async () => {
        if (busy || blocker) return;
        // The file is about to hold every selected secret; the person asking has to be
        // the owner, not whoever is holding the phone. Only a device with nothing
        // enrolled at all ('not-configured') proceeds unchallenged — there is nobody
        // to ask, and the password on the file itself is the remaining protection.
        // A transient 'unavailable' is a retry, never a bypass.
        const auth = await requireFreshAuthentication('Back up accounts');
        if (!auth.ok && auth.reason !== 'not-configured') {
            if (auth.reason !== 'cancelled') {
                setError('Could not confirm it is you. Try again.');
            }
            return;
        }
        setBusy(true);
        setError(null);
        let accounts: ExportableAccount[] = [];
        let file: File | null = null;
        try {
            // What the phone writes itself: a ticked key, Ledger or watched row. A row whose
            // kept definition outranks it, and the kept section's rows, travel as the cut
            // package's definitions instead.
            accounts = await Promise.all(
                tickedPhone
                    .filter(row => row.writes !== 'definition')
                    .map(async (row): Promise<ExportableAccount> => {
                        const own = row.wallet!;
                        const pinned = own.pinned === false ? { pinned: false as const } : {};
                        if (row.writes === 'ledger') {
                            return {
                                kind: 'ledger',
                                id: own.id,
                                label: row.label,
                                address: row.address,
                                createdAt: own.createdAt,
                                ledger: own.ledger!,
                                ...pinned,
                            };
                        }
                        if (row.writes === 'watch') {
                            return {
                                kind: 'watch_only',
                                id: own.id,
                                label: row.label,
                                address: row.address,
                                createdAt: own.createdAt,
                                ...pinned,
                            };
                        }
                        return {
                            id: own.id,
                            label: row.label,
                            address: row.address,
                            createdAt: own.createdAt,
                            cryptoType: row.cryptoType ?? 'sr25519',
                            secret: await readSecretForBackup(own.id),
                            ...pinned,
                        };
                    })
            );

            // The file holds what the screen showed: the package and records read when it
            // opened, cut to the ticks (`recoveryForExport`). A definition a restore kept
            // while the screen was open is no row here, never ticked, and never in the file.
            const recovery = saved.kind === 'ready' ? saved.recovery : undefined;
            const relations = saved.kind === 'loading' ? null : saved.relations;
            // A kept definition in the file wears the phone row's name, where one exists.
            const labels = Object.fromEntries(
                [...tickedPhone, ...tickedKept]
                    .filter(row => row.definition !== undefined)
                    .map(row => [row.key, row.label])
            );
            const envelope = await createWalletBackup(accounts, password, {
                hint,
                recovery,
                relations: relations ?? {},
                ledgerAddresses,
                selected: tickedKeys,
                labels,
            });
            file = new File(Paths.cache, makeWalletBackupFilename(envelope.createdAt));
            if (file.exists) file.delete();
            file.create();
            await file.write(serializeWalletBackup(envelope));

            if (!(await Sharing.isAvailableAsync())) {
                throw new Error('Sharing is unavailable on this device.');
            }
            await Sharing.shareAsync(file.uri, {
                mimeType: 'application/octet-stream',
                dialogTitle: 'Save wallet backup',
            });
            // No toast and no goBack here: on iOS the promise also resolves on cancel, and a
            // "Backup ready" over a dismissed sheet would be a lie about the user's keys.
            setHasShared(true);
        } catch (cause) {
            captureError(cause, 'wallet', 'backup_export');
            setError(cause instanceof Error ? cause.message : 'Could not create the backup.');
        } finally {
            // The cache copy is the only plaintext-adjacent artefact left behind; drop it, and
            // wipe the phrases held for encryption whether or not the run succeeded.
            try {
                if (file?.exists) file.delete();
            } catch {
                // A file left in the app cache is cleaned up by the system; do not fail the run.
            }
            accounts.forEach(account => {
                if (account.kind === undefined || account.kind === 'software') account.secret = '';
            });
            setBusy(false);
        }
    };

    const rowView = (row: BackupRow, index: number) => {
        const isSelected = row.writable && !off.includes(row.key);
        return (
            <React.Fragment key={row.key}>
                {index > 0 && <AccountListDivider flush />}
                <AccountListRow
                    flush="start"
                    address={row.address}
                    label={row.label}
                    badge={
                        row.wallet ? (
                            <AccountBadge wallet={row.wallet} />
                        ) : row.definition ? (
                            <KeptBadge {...keptBadgeOf(row.definition.signer.kind)} />
                        ) : undefined
                    }
                    // Nothing of an unwritable row can reach the file, so there is nothing to
                    // tick: the line over the list says why its data is not coming.
                    onPress={row.writable ? () => toggleRow(row.key) : undefined}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected, disabled: !row.writable }}
                    trailing={<CheckboxMark checked={isSelected} disabled={!row.writable} />}
                />
            </React.Fragment>
        );
    };

    const writablePhone = rows.phone.filter(row => row.writable);
    const phoneAll = tickedPhone.length === writablePhone.length;
    const keptAll = tickedKept.length === rows.kept.length;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            {/* Pinned, as on every page, and no words under it (2026-10-28): the line
                over the list says what is chosen, its (?) what a backup carries. */}
            <ScreenHeader
                title="Back up accounts"
                onBack={() => (step === 'password' ? setStep('accounts') : navigation.goBack())}
            />
            {step === 'accounts' && saved.kind === 'loading' ? (
                <LoadingState status="loading" loadingLabel="Reading accounts" />
            ) : (
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        // The rest of the height, so the footer below stands at the bottom.
                        style={s.flex}
                        // The home indicator is the pinned footer's to clear, not the list's.
                        contentContainerStyle={[s.content, { paddingBottom: spacing.xl }]}
                        keyboardShouldPersistTaps="handled"
                    >
                        {step === 'accounts' && saved.kind === 'unreadable' && (
                            <Text style={s.error} accessibilityRole="alert">
                                Saved extension accounts and data could not be read and will not be
                                in the file.
                            </Text>
                        )}
                        {step === 'accounts' &&
                            saved.kind !== 'loading' &&
                            saved.relations === null && (
                                <Text style={s.error} accessibilityRole="alert">
                                    Proxy records could not be read and will not be in the file.
                                </Text>
                            )}

                        {step === 'accounts' &&
                            (empty ? (
                                noKeysLine !== null && <Text style={s.note}>{noKeysLine}</Text>
                            ) : (
                                <View>
                                    {rows.phone.length > 0 && (
                                        <View style={section.section}>
                                            {rows.kept.length > 0 && (
                                                <View style={section.sectionTitle}>
                                                    <GroupTitle title="On this phone" />
                                                </View>
                                            )}
                                            <SelectionLine
                                                text={`${tickedPhone.length} of ${writablePhone.length} selected`}
                                                help="backup-not-kept"
                                                selectable={writablePhone.length}
                                                allSelected={phoneAll}
                                                onToggleAll={() =>
                                                    toggleSection(writablePhone, phoneAll)
                                                }
                                                testID="backup-select-all"
                                            />
                                            {rows.phone.map(rowView)}
                                        </View>
                                    )}
                                    {rows.kept.length > 0 && (
                                        <View style={section.section}>
                                            <View style={section.sectionTitle}>
                                                <GroupTitle title="From earlier backups" />
                                            </View>
                                            <SelectionLine
                                                text={`${tickedKept.length} of ${rows.kept.length} selected`}
                                                help={
                                                    rows.phone.length === 0
                                                        ? 'backup-not-kept'
                                                        : undefined
                                                }
                                                selectable={rows.kept.length}
                                                allSelected={keptAll}
                                                onToggleAll={() =>
                                                    toggleSection(rows.kept, keptAll)
                                                }
                                                testID="backup-select-all-kept"
                                            />
                                            <ExpandableList
                                                items={rows.kept}
                                                preview={10}
                                                name="accounts"
                                                divided={false}
                                                render={rowView}
                                            />
                                        </View>
                                    )}
                                </View>
                            ))}
                        {/* Under the list: what rides in the file beside the ticked accounts. */}
                        {step === 'accounts' && carriedLine !== null && (
                            <Text style={s.note}>{carriedLine}</Text>
                        )}

                        {step === 'password' && (
                            <>
                                <View style={s.field}>
                                    {/* The file and this password together spend the keys in it. */}
                                    <FieldLabel
                                        title="Backup password"
                                        help={holdsKeys ? 'backup-password' : undefined}
                                    />
                                    <PasswordField
                                        value={password}
                                        onChangeText={editAfterSharing(setPassword)}
                                        placeholder="Backup password"
                                        testID="export-password"
                                    />
                                </View>
                                <View style={s.field}>
                                    <FieldLabel title="Repeat password" />
                                    <PasswordField
                                        value={confirmation}
                                        onChangeText={editAfterSharing(setConfirmation)}
                                        placeholder="Repeat password"
                                        testID="export-password-repeat"
                                    />
                                </View>
                                <View style={s.field}>
                                    <FieldLabel title="Hint (optional, stored unencrypted)" />
                                    <AppTextInput
                                        style={s.input}
                                        value={hint}
                                        onChangeText={editAfterSharing(setHint)}
                                        placeholder="Hint (optional, stored unencrypted)"
                                        placeholderTextColor={colors.text.tertiary}
                                        autoCapitalize="none"
                                        accessibilityLabel="Password hint"
                                    />
                                </View>
                            </>
                        )}
                    </ScrollView>

                    {/* Pinned: the action and what stands in its way stay visible while the list
                        or the keyboard scrolls behind them. */}
                    <ScreenFooter>
                        <TouchableOpacity
                            style={[s.primaryButton, (busy || blocker !== null) && s.disabled]}
                            disabled={busy || blocker !== null}
                            onPress={() =>
                                step === 'accounts'
                                    ? setStep('password')
                                    : hasShared
                                      ? navigation.goBack()
                                      : void runExport()
                            }
                            accessibilityRole="button"
                            accessibilityState={{ disabled: busy || blocker !== null, busy }}
                        >
                            {busy ? (
                                <View style={s.busyRow}>
                                    <ActivityIndicator size="small" color={colors.text.tertiary} />
                                    <Text style={[s.primaryButtonText, s.disabledText]}>
                                        Encrypting…
                                    </Text>
                                </View>
                            ) : (
                                <Text
                                    style={[
                                        s.primaryButtonText,
                                        blocker !== null && s.disabledText,
                                    ]}
                                >
                                    {step === 'accounts'
                                        ? (blocker ?? exportContinueLabel(tickedCount, cut.extras))
                                        : hasShared
                                          ? 'Done'
                                          : 'Create backup file'}
                                </Text>
                            )}
                        </TouchableOpacity>

                        {hasShared && !busy && (
                            <>
                                <Text style={s.note}>
                                    The backup is complete once you saved the file somewhere. If you
                                    closed the sheet without saving, share it again.
                                </Text>
                                <TouchableOpacity
                                    style={s.secondaryAction}
                                    onPress={() => void runExport()}
                                    accessibilityRole="button"
                                    accessibilityLabel="Share the backup file again"
                                >
                                    <Text style={s.secondaryActionText}>Share the file again</Text>
                                </TouchableOpacity>
                            </>
                        )}
                        {busy && (
                            <Text style={s.note}>
                                This takes a few seconds — the file is deliberately slow to unlock.
                            </Text>
                        )}
                        {(error ?? (step === 'accounts' ? null : blocker)) && (
                            <Text style={error ? s.error : s.note} accessibilityRole="alert">
                                {error ?? blocker}
                            </Text>
                        )}
                    </ScreenFooter>
                </KeyboardAvoidingView>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        ...accountFormStyles(colors, layout),
        content: {
            paddingBottom: layout.sectionGap,
            gap: spacing.sm,
        },
        note: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        secondaryAction: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        secondaryActionText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
    })
);
