/**
 * The Dev accounts page's list, one checkbox row each: checked, an account joins the wallet's
 * list and signs like any account whose key is here. The page exists only while they are
 * shown (`devAccountsShown`).
 */
import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { Divider } from '@/src/components/ui/Divider';
import { useDevAccountSwitches } from '@/src/hooks/useDevAccounts';
import { DEV_ACCOUNTS, devAccountAddress, type DevAccountName } from '@/src/lib/dev-accounts';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function SettingsDevAccounts({ divided }: { divided?: boolean }) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { enabled, loaded, set } = useDevAccountSwitches();
    const [busy, setBusy] = useState<DevAccountName | null>(null);
    const [failed, setFailed] = useState(false);

    const toggle = async (name: DevAccountName, on: boolean) => {
        if (busy !== null) return;
        setBusy(name);
        setFailed(false);
        try {
            if (!(await set(name, on))) setFailed(true);
        } finally {
            setBusy(null);
        }
    };

    return (
        <>
            {DEV_ACCOUNTS.map((account, index) => {
                const checked = enabled.includes(account.name);
                return (
                    <React.Fragment key={account.name}>
                        {index === 0 ? divided && <Divider /> : <AccountListDivider flush />}
                        <AccountListRow
                            flush="start"
                            address={devAccountAddress(account.name)}
                            label={account.label}
                            disabled={!loaded}
                            onPress={() => void toggle(account.name, !checked)}
                            trailing={<CheckboxMark checked={checked} disabled={!loaded} />}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked, disabled: !loaded }}
                            testID={`dev-account-${account.name}`}
                        />
                    </React.Fragment>
                );
            })}
            {failed && (
                <Text style={s.failure} accessibilityRole="alert">
                    Could not save. Try again.
                </Text>
            )}
        </>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        failure: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            marginTop: spacing.sm,
        },
    })
);
