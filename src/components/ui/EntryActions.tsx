/**
 * The "Scan QR · Paste" row under a field something other than an address is brought into from
 * elsewhere — a multisig share. An address has its own field (`AccountAddressField`), with these
 * ways in inside it.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/src/components/icons';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    alpha,
    componentSizes,
    pressedOpacity,
    spacing,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface EntryAction {
    readonly icon: 'scan-qr' | 'paste';
    readonly label: string;
    readonly onPress: () => void;
    readonly testID?: string;
}

export function EntryActions({
    onScan,
    onPaste,
    disabled = false,
    scanTestID,
    pasteTestID,
}: {
    readonly onScan?: () => void;
    readonly onPaste?: () => void;
    readonly disabled?: boolean;
    readonly scanTestID?: string;
    readonly pasteTestID?: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const actions: EntryAction[] = [
        ...(onScan
            ? [{ icon: 'scan-qr' as const, label: 'Scan QR', onPress: onScan, testID: scanTestID }]
            : []),
        ...(onPaste
            ? [
                  {
                      icon: 'paste' as const,
                      label: 'Paste',
                      onPress: onPaste,
                      testID: pasteTestID,
                  },
              ]
            : []),
    ];
    if (actions.length === 0) return null;
    return (
        <View style={s.actions}>
            {actions.map((action, at) => (
                <React.Fragment key={action.label}>
                    {at > 0 ? <View style={s.divider} /> : null}
                    <TouchableOpacity
                        style={s.action}
                        onPress={action.onPress}
                        disabled={disabled}
                        activeOpacity={pressedOpacity}
                        accessibilityRole="button"
                        accessibilityState={{ disabled }}
                        testID={action.testID}
                    >
                        <Icon
                            name={action.icon}
                            role="control"
                            color={disabled ? colors.text.tertiary : colors.accent.primary}
                        />
                        <Text style={[s.actionLabel, disabled && s.actionLabelDisabled]}>
                            {action.label}
                        </Text>
                    </TouchableOpacity>
                </React.Fragment>
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        actions: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.accent.primary + alpha.tint,
            borderRadius: layout.radius.control,
            overflow: 'hidden',
        },
        action: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
            paddingHorizontal: spacing.md,
        },
        actionLabel: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.xs,
            color: colors.accent.primary,
        },
        actionLabelDisabled: {
            color: colors.text.tertiary,
        },
        divider: {
            width: componentSizes.stroke,
            height: spacing.lg,
            backgroundColor: colors.accent.primary + alpha.border,
        },
    })
);
