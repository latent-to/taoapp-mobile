/**
 * A form field whose value is chosen in a sheet: its label, then one flat row with the value, a
 * line on what it means, and ">" — the host opens its sheet on a tap. The row stands on the form's
 * column, as tall as an account row and its words where an account row's are.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { listRowHeight, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { Icon } from '@/src/components/icons';

interface PickerFieldProps {
    readonly label: string;
    readonly help?: HelpTopicId;
    /** The value chosen. */
    readonly value: string;
    /** Under the value, in its row: what it means. Cut to one line. */
    readonly caption?: string | null;
    /** Before the value: what it is — a subnet's logo, an account's identicon. */
    readonly mark?: React.ReactNode;
    readonly onPress: () => void;
    /** What a tap opens, said to a screen reader ("Opens the proxy types"). */
    readonly accessibilityHint: string;
    readonly disabled?: boolean;
    readonly testID?: string;
}

export function PickerField({
    label,
    help,
    value,
    caption,
    mark,
    onPress,
    accessibilityHint,
    disabled = false,
    testID,
}: PickerFieldProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.field}>
            <FieldLabel title={label} {...(help ? { help } : {})} />
            <TouchableOpacity
                style={s.box}
                onPress={onPress}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={[label, value, caption].filter(Boolean).join(', ')}
                accessibilityHint={accessibilityHint}
                accessibilityState={{ disabled }}
                testID={testID}
            >
                {mark}
                <View style={s.text}>
                    <Text style={[s.value, disabled && s.off]} numberOfLines={1}>
                        {value}
                    </Text>
                    {caption ? (
                        <Text style={s.caption} numberOfLines={1}>
                            {caption}
                        </Text>
                    ) : null}
                </View>
                <Icon name="open" role="control" color={colors.text.tertiary} />
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        field: { gap: spacing.sm },
        box: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            // An account row's geometry, so its words stand as far under the title as an
            // account's do.
            minHeight: listRowHeight,
            paddingVertical: spacing.md,
        },
        text: { flex: 1, minWidth: 0, gap: spacing.xxs },
        value: { ...textStyles(colors).rowTitle },
        caption: { ...textStyles(colors).caption, color: colors.text.secondary },
        off: { color: colors.text.tertiary },
    })
);
