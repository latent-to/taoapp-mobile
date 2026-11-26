/** The section title every site sheet draws over its accounts, with its command. */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import type { ProxyMark } from '@/src/lib/proxy-relationships';
import type { StoredWallet } from '@/src/types/wallet';
import { spacing, textStyles, typography, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** A command on the right of a section title, drawn as the app's other list commands. */
export interface DappSectionAction {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    testID?: string;
}

export function DappSectionTitle({
    children,
    action,
}: {
    children: string;
    action?: DappSectionAction;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    if (!action) return <GroupTitle title={children} />;
    return (
        <GroupTitle
            title={children}
            trailing={
                <TouchableOpacity
                    onPress={action.onPress}
                    disabled={action.disabled}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !!action.disabled }}
                    // The row stays as tall as its text; the touch target grows outward instead.
                    hitSlop={{
                        top: spacing.md,
                        bottom: spacing.md,
                        left: spacing.sm,
                        right: spacing.sm,
                    }}
                    testID={action.testID}
                >
                    <Text style={[s.action, action.disabled && s.actionDisabled]}>
                        {action.label}
                    </Text>
                </TouchableOpacity>
            }
        />
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        action: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        actionDisabled: {
            color: colors.text.tertiary,
        },
    })
);

/**
 * One account offered to a site, picked by its checkbox: the row both site sheets draw —
 * the proposal's signer list and the open session's. The row is the one control, with the
 * mark decorative and the checked state said to assistive tech.
 */
export function SiteAccountChoiceRow({
    wallet,
    first,
    checked,
    disabled,
    note,
    proxyMark,
    onToggle,
}: {
    wallet: StoredWallet;
    /** The first row draws no divider above itself. */
    first: boolean;
    checked: boolean;
    disabled: boolean;
    note: { note?: string };
    proxyMark: ProxyMark | null;
    onToggle: () => void;
}) {
    return (
        <>
            {!first && <AccountListDivider flush />}
            <AccountListRow
                flush="start"
                address={wallet.address}
                label={wallet.label}
                badge={<AccountBadge wallet={wallet} proxyMark={proxyMark} />}
                {...note}
                onPress={onToggle}
                disabled={disabled}
                trailing={<CheckboxMark checked={checked} disabled={disabled} />}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled }}
            />
        </>
    );
}
