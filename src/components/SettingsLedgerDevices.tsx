/**
 * The Ledger devices section: a row per device the wallet's Ledger accounts last connected
 * through, and one sheet per device with its accounts and the way to remove it. Removing a
 * device removes those accounts from this device; the keys stay on the Ledger. The confirmation
 * switches inside the one sheet (no second modal over it), as an account's removal does.
 *
 * Accounts are added here the way Add account adds them — the one Ledger flow, which
 * returns to this page when it is done.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { BottomModal } from '@/src/components/BottomModal';
import { Icon } from '@/src/components/icons';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { Divider } from '@/src/components/ui/Divider';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useWallet } from '@/src/hooks/useWallet';
import { groupLedgerDevices, type LedgerDeviceGroup } from '@/src/lib/ledger-devices';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { ADD_LEDGER_ACCOUNTS } from '@/src/types/ledger';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const accountsCount = (count: number) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

const REMOVE_DEVICE = 'Remove device';
const REMOVE_ACCOUNTS = 'Remove these accounts';
const FIND_LEDGER = 'Find their Ledger';
const NO_DEVICES = 'No Ledger devices yet.';
const REMOVE_FAILED = 'Could not remove the device. Try again.';
const removeNotice = (count: number) =>
    `Removes ${accountsCount(count)} from this device. The keys stay on your Ledger.`;

/** A device's id; the groups that name no device yet are told apart by their model label. */
const groupKey = (group: LedgerDeviceGroup) => group.id ?? `unknown:${group.label}`;

/**
 * Opens the Ledger flow of Add account; it comes back to the page it was opened from. Given
 * accounts that name no device, the same flow finds their Ledger instead of adding any.
 */
function useOpenLedgerImport() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    return useCallback(
        (linkWalletIds?: string[]) =>
            navigation.navigate('WalletSetup', { initialRoute: 'ConnectLedger', linkWalletIds }),
        [navigation]
    );
}

/** The page's last row: adding Ledger accounts, from the first device or another one. */
export function SettingsLedgerAdd() {
    const { colors } = useTheme();
    const openLedgerImport = useOpenLedgerImport();
    return (
        <View style={styles(colors).add}>
            <AppButton
                variant="accent"
                icon="add"
                label={ADD_LEDGER_ACCOUNTS}
                onPress={() => openLedgerImport()}
                testID="ledger-add"
            />
        </View>
    );
}

export function SettingsLedgerDevices() {
    const { colors } = useTheme();
    const s = styles(colors);
    const wallet = useWallet();
    const groups = useMemo(() => groupLedgerDevices(wallet.wallets), [wallet.wallets]);
    const [openKey, setOpenKey] = useState<string | null>(null);

    return (
        <>
            {/* The sheet stays mounted when the last device goes, so it closes as it opened. */}
            {groups.length === 0 && <Text style={s.empty}>{NO_DEVICES}</Text>}
            {groups.map((group, index) => (
                <React.Fragment key={groupKey(group)}>
                    {index > 0 && <Divider />}
                    <SettingsRow
                        testID="ledger-device-row"
                        icon="ledger"
                        title={group.label}
                        description={accountsCount(group.accounts.length)}
                        trailing="chevron"
                        onPress={() => setOpenKey(groupKey(group))}
                        accessibilityLabel={group.label}
                    />
                </React.Fragment>
            ))}
            <LedgerDeviceSheet
                group={groups.find(group => groupKey(group) === openKey) ?? null}
                onClose={() => setOpenKey(null)}
            />
        </>
    );
}

function LedgerDeviceSheet({
    group,
    onClose,
}: {
    /** The device the sheet is about; null keeps it shut. */
    group: LedgerDeviceGroup | null;
    onClose: () => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const wallet = useWallet();
    const openLedgerImport = useOpenLedgerImport();
    const proxyMarks = useProxyMarks();
    // Set when a row leaves the sheet for another screen: the flow opens once the sheet has
    // gone, never over it — to add accounts, or to find the Ledger of these.
    const afterClose = useRef<'add' | 'link' | null>(null);
    const [view, setView] = useState<'menu' | 'remove'>('menu');
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Said aloud as it appears: a screen reader would not otherwise reach it under the buttons.
    useEffect(() => {
        if (error) AccessibilityInfo.announceForAccessibility(error);
    }, [error]);

    // From the live list: a device whose accounts are gone closes its sheet. While it
    // closes it keeps showing the device it was about, so it never empties mid-animation.
    const lastGroup = useRef(group);
    if (group) lastGroup.current = group;
    const shown = group ?? lastGroup.current;
    const visible = group !== null;

    const handleOpen = useCallback(() => {
        afterClose.current = null;
        setView('menu');
        setPending(false);
        setError(null);
    }, []);

    if (!shown) return null;
    const count = shown.accounts.length;
    // Not a device: the accounts that name none yet. Its sheet finds their Ledger, and
    // removing it removes accounts — there is no device to remove.
    const unlinked = shown.id === null;
    const removeLabel = unlinked ? REMOVE_ACCOUNTS : REMOVE_DEVICE;

    const remove = async () => {
        setPending(true);
        setError(null);
        try {
            await wallet.removeWallets(shown.accounts.map(account => account.id));
            onClose();
        } catch (cause) {
            // The cause is for the log, not the reader. Some of the accounts may be gone
            // already; the sheet shows those still here, and trying again is safe.
            console.error('[Ledger] Device not removed:', cause);
            setError(unlinked ? 'Could not remove the accounts. Try again.' : REMOVE_FAILED);
        } finally {
            setPending(false);
        }
    };

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onOpen={handleOpen}
            onCloseComplete={() => {
                onClose();
                const next = afterClose.current;
                afterClose.current = null;
                if (next === 'add') openLedgerImport();
                else if (next === 'link')
                    openLedgerImport(shown.accounts.map(account => account.id));
            }}
            onInternalBack={() => {
                if (view === 'menu') return false;
                setView('menu');
                setError(null);
                return true;
            }}
            title={
                <View style={s.title}>
                    <Icon name="ledger" role="control" color={colors.text.primary} />
                    <Text style={s.titleText} numberOfLines={1} accessibilityRole="header">
                        {shown.label}
                    </Text>
                </View>
            }
            subtitle={accountsCount(count)}
        >
            {view === 'menu' && (
                <>
                    <SettingsSection>
                        <>
                            {shown.accounts.map((account, index) => (
                                <React.Fragment key={account.id}>
                                    {index > 0 && <AccountListDivider />}
                                    <AccountListRow
                                        address={account.address}
                                        label={account.label}
                                        badge={
                                            <AccountBadge
                                                wallet={account}
                                                proxyMark={proxyMarks(account)}
                                            />
                                        }
                                        testID="ledger-device-account"
                                    />
                                </React.Fragment>
                            ))}
                        </>
                    </SettingsSection>
                    <SettingsSection>
                        {unlinked ? (
                            <SettingsRow
                                icon="ledger-find"
                                title={FIND_LEDGER}
                                onPress={() => {
                                    afterClose.current = 'link';
                                    onClose();
                                }}
                                accessibilityLabel={FIND_LEDGER}
                                accessibilityHint="Connect a Ledger and link the accounts it holds"
                                testID="ledger-device-link"
                            />
                        ) : (
                            <SettingsRow
                                icon="add"
                                title={ADD_LEDGER_ACCOUNTS}
                                onPress={() => {
                                    afterClose.current = 'add';
                                    onClose();
                                }}
                                accessibilityLabel={ADD_LEDGER_ACCOUNTS}
                                testID="ledger-device-add"
                            />
                        )}
                        <SettingsRow
                            icon="delete"
                            title={removeLabel}
                            tone="destructive"
                            onPress={() => {
                                setError(null);
                                setView('remove');
                            }}
                            accessibilityLabel={removeLabel}
                            testID="ledger-device-remove"
                        />
                    </SettingsSection>
                </>
            )}

            {view === 'remove' && (
                <View style={s.form}>
                    <InlineNotice
                        tone="error"
                        text={
                            unlinked
                                ? `Removes ${accountsCount(count)} from this phone. The keys stay on your Ledger.`
                                : removeNotice(count)
                        }
                    />
                    <AppButton
                        variant="danger"
                        label={
                            pending
                                ? 'Removing…'
                                : unlinked
                                  ? `Remove ${accountsCount(count)}`
                                  : `${REMOVE_DEVICE} and ${accountsCount(count)}`
                        }
                        disabled={pending}
                        onPress={() => void remove()}
                        testID="ledger-device-remove-confirm"
                    />
                    <AppButton
                        variant="neutral"
                        label="Cancel"
                        disabled={pending}
                        onPress={() => setView('menu')}
                        testID="ledger-device-remove-cancel"
                    />
                </View>
            )}

            {error && <InlineNotice tone="error" text={error} />}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The section's one line when there is nothing to list.
        empty: {
            ...textStyles(colors).caption,

            paddingVertical: spacing.sm,
        },
        // In line with the rows' text above it, not the page's edge.
        add: {},
        form: { gap: spacing.md },
        // Clear of the ✕ the sheet sets in this row.
        title: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingRight: componentSizes.touchTarget,
        },
        titleText: { ...textStyles(colors).h2, color: colors.text.primary, flexShrink: 1 },
    })
);
