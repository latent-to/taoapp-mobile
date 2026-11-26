/**
 * A field whose value is one of this phone's accounts, chosen — never typed: the chosen account
 * as its row, or, with none yet, a well as tall as that row, as the address field's is. A tap
 * opens the host's way of choosing (the account picker, the account switcher).
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/src/components/icons';
import {
    AccountBadge,
    accountBadgeSpeech,
    type AccountBadgeProps,
} from '@/src/components/ui/AccountBadge';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { useWallet } from '@/src/hooks/useWallet';
import type { StoredWallet } from '@/src/types/wallet';
import {
    componentSizes,
    listRowHeight,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function AccountChoiceField({
    title,
    account,
    placeholder,
    onPress,
    error = null,
    disabled = false,
    signing = false,
    testID,
}: {
    title: string;
    account: StoredWallet | null;
    placeholder: string;
    onPress: () => void;
    error?: string | null;
    disabled?: boolean;
    /** The account signs what the screen sends: a Ledger's state is drawn in its badge. */
    signing?: boolean;
    testID: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { activeWallet, isConnected, ledgerConnection } = useWallet();
    const proxyMarks = useProxyMarks();
    // The connection is the account in view's: another account's badge says only what it is.
    const active = signing && account !== null && account.id === activeWallet?.id;
    const badge: AccountBadgeProps | null = account && {
        wallet: account,
        proxyMark: proxyMarks(account),
        ...(active ? { connected: isConnected, ledgerConnection } : {}),
    };
    return (
        <View style={s.group}>
            <FieldLabel title={title} />
            {account && badge ? (
                // Flush, so it stands on the title's column.
                <AccountListRow
                    flush="both"
                    fieldValue
                    address={account.address}
                    label={account.label}
                    badge={<AccountBadge {...badge} />}
                    disabled={disabled}
                    onPress={onPress}
                    // The field's name with its value and its badge in words: "Delegate, Alice,
                    // Ledger", not "Alice" alone.
                    accessibilityLabel={[
                        title,
                        account.label,
                        accountBadgeSpeech({ ...badge, form: 'icon' }),
                    ]
                        .filter(Boolean)
                        .join(', ')}
                    accessibilityHint="Opens your accounts"
                    trailing={<Icon name="open" role="control" color={colors.text.tertiary} />}
                    testID={testID}
                />
            ) : (
                <TouchableOpacity
                    style={[s.well, error !== null && s.invalid]}
                    onPress={onPress}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityLabel={title}
                    accessibilityHint="Opens your accounts"
                    accessibilityState={{ disabled }}
                    testID={testID}
                >
                    <Text style={s.placeholder} numberOfLines={1}>
                        {placeholder}
                    </Text>
                    <View style={s.icon}>
                        <Icon
                            name="person"
                            role="control"
                            color={disabled ? colors.text.tertiary : colors.accent.primary}
                        />
                    </View>
                </TouchableOpacity>
            )}
            {error ? (
                <Text style={s.error} accessibilityRole="alert">
                    {error}
                </Text>
            ) : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        group: { gap: spacing.sm },
        // The address field's well: its ground, its corner, its edge and its height.
        well: {
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: listRowHeight,
            borderRadius: layout.radius.control,
            borderWidth: componentSizes.stroke,
            borderColor: 'transparent',
            backgroundColor: colors.background.tertiary,
            paddingLeft: spacing.base,
        },
        invalid: { borderColor: colors.status.error },
        placeholder: {
            flex: 1,
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.sm,
            color: colors.text.tertiary,
        },
        icon: {
            minWidth: componentSizes.touchTarget,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        error: { ...textStyles(colors).caption, color: colors.status.error },
    })
);
