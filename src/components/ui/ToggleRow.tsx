/**
 * A labelled switch with an optional help hint.
 *
 * The whole row is the control, and the switch inside it is inert and invisible to
 * assistive technology — one `accessibilityRole="switch"` on the row, rather than a
 * tappable label next to a separately focusable switch. Its (?) is an "Explain" action on that
 * one element, as on `SettingsRow`: a hint inside a single element cannot take focus of its own.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AppSwitch } from '@/src/components/ui/AppSwitch';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { useHelp } from '@/src/contexts/HelpContext';
import { InlineSegmented, type InlineSegmentedOption } from '@/src/components/ui/InlineSegmented';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface ToggleRowProps {
    label: string;
    description?: string;
    value: boolean;
    onValueChange: (value: boolean) => void;
    help?: HelpTopicId;
    disabled?: boolean;
    testID?: string;
}

export function ToggleRow({
    label,
    description,
    value,
    onValueChange,
    help,
    disabled = false,
    testID,
}: ToggleRowProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { showHelp } = useHelp();

    return (
        <TouchableOpacity
            style={s.row}
            onPress={() => onValueChange(!value)}
            disabled={disabled}
            activeOpacity={0.8}
            accessibilityRole="switch"
            // Its caption is read with its name: the row is one element.
            accessibilityLabel={[label, description].filter(Boolean).join(', ')}
            accessibilityState={{ checked: value, disabled }}
            // Only the extra action is listed: a double-tap already toggles.
            accessibilityActions={help ? [{ name: 'explain', label: 'Explain' }] : undefined}
            onAccessibilityAction={
                help
                    ? event => {
                          if (event.nativeEvent.actionName === 'explain') showHelp(help);
                      }
                    : undefined
            }
            testID={testID}
        >
            <View style={s.body}>
                <View style={s.titleGroup}>
                    <Text style={[s.title, disabled && s.titleDisabled]}>{label}</Text>
                    {help && <HelpHint topic={help} />}
                </View>
                {description ? <Text style={s.description}>{description}</Text> : null}
            </View>
            <AppSwitch
                value={value}
                disabled={disabled}
                testID={testID ? `${testID}-control` : undefined}
            />
        </TouchableOpacity>
    );
}

/**
 * The same row for a setting with a few named values rather than on and off — the currency
 * in the swap's gear: its label on the left, the app's compact switch on the right, the way
 * Settings draws the same setting.
 */
export function ChoiceToggleRow<T extends string>({
    label,
    options,
    value,
    onValueChange,
    help,
    disabled = false,
    testID,
}: {
    label: string;
    options: readonly InlineSegmentedOption<T>[];
    value: T;
    onValueChange: (value: T) => void;
    help?: HelpTopicId;
    disabled?: boolean;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);

    return (
        <View style={s.row} testID={testID}>
            <View style={s.titleGroup}>
                <Text style={[s.title, disabled && s.titleDisabled]}>{label}</Text>
                {help && <HelpHint topic={help} />}
            </View>
            <InlineSegmented<T>
                options={options}
                value={value}
                onChange={onValueChange}
                role="radio"
                accessibilityLabel={label}
                disabled={disabled}
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
            // No fill of its own: the row sits on the sheet like every other setting there,
            // its edge in line with theirs.
            paddingVertical: spacing.sm,
        },
        body: {
            flex: 1,
            gap: 2,
        },
        titleGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        title: {
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        titleDisabled: {
            color: colors.text.tertiary,
        },
        description: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
    })
);
