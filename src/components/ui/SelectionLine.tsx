/**
 * The line over a list of checkboxes: what is chosen on the left, with its `(?)`, and the one
 * command that chooses every row or none on the right. One line and one wording for every such
 * list (2026-10-28), so "Select all" never reads "Clear" on one screen.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { HelpTopicId } from '@/src/lib/help-topics';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** The command's words: everything chosen offers to undo it, anything less to choose it all. */
export function selectAllLabel(allSelected: boolean): string {
    return allSelected ? 'Deselect all' : 'Select all';
}

export function SelectionLine({
    text,
    help,
    selectable,
    allSelected,
    onToggleAll,
    disabled = false,
    testID,
}: {
    /** What is chosen: "3 of 4 selected", say. */
    text: string;
    help?: HelpTopicId;
    /** Rows the command would choose; with one or none there is nothing to choose all of. */
    selectable: number;
    allSelected: boolean;
    onToggleAll: () => void;
    disabled?: boolean;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.line}>
            <View style={s.part}>
                <Text style={s.text}>{text}</Text>
                {help ? <HelpHint topic={help} /> : null}
            </View>
            {selectable > 1 ? (
                <TouchableOpacity
                    style={s.command}
                    onPress={onToggleAll}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityState={{ disabled }}
                    hitSlop={{ left: spacing.sm, right: spacing.sm }}
                    testID={testID}
                >
                    <Text style={[s.commandText, disabled && s.commandDisabled]}>
                        {selectAllLabel(allSelected)}
                    </Text>
                </TouchableOpacity>
            ) : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        line: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
            // The command's own target height: the line is as tall whatever it offers.
            minHeight: componentSizes.touchTarget,
        },
        // Each half gives way rather than pushing the other off: at large text the words wrap
        // beside their (?), which stays in place.
        part: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
        text: { ...textStyles(colors).caption, flexShrink: 1 },
        command: { minHeight: componentSizes.touchTarget, justifyContent: 'center' },
        commandText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        commandDisabled: { color: colors.text.tertiary },
    })
);
