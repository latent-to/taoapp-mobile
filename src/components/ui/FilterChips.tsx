/**
 * A list's filter: `All` and one chip per kind the list holds, each with its count; several can
 * be on at once, and `All` is on when none is (2026-11-01, after the extension's). A chip
 * wears a segment's dress from `segment-look` — only its colours change with the state, nothing
 * moves. The chips stand in one line, swiped sideways past the screen's gutter
 * (2026-11-01), as Savant's suggestions; a tap lands with the keyboard up. Each chip is a checkbox
 * to VoiceOver, as every multi-selection is.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity } from 'react-native';
import {
    disabledSegmentLook,
    SEGMENT_HIT_SLOP,
    segmentLook,
} from '@/src/components/ui/segment-look';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    chromeLabelProps,
    componentSizes,
    pressedOpacity,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export interface FilterChip<K extends string> {
    key: K;
    label: string;
    count: number;
}

// Sideways half the gap between two chips each, so neighbours' reaches only meet.
const CHIP_HIT_SLOP = { ...SEGMENT_HIT_SLOP, left: spacing.xs, right: spacing.xs };

export function FilterChips<K extends string>({
    chips,
    chosen,
    total,
    countWords,
    onToggle,
    disabled = false,
    testID,
}: {
    chips: readonly FilterChip<K>[];
    chosen: ReadonlySet<K>;
    /** What `All` counts: the whole list. */
    total: number;
    /** How a count is said, after its chip's word: "2 accounts", "1 account". */
    countWords: (count: number) => string;
    onToggle: (key: K | 'all') => void;
    /** No one can choose now (a row is being renamed): the muted segment's look. */
    disabled?: boolean;
    testID?: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const all: FilterChip<'all'> = { key: 'all', label: 'All', count: total };
    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={s.row}
            contentContainerStyle={s.content}
            {...(testID ? { testID } : {})}
        >
            {[all, ...chips].map(chip => {
                const checked = chip.key === 'all' ? chosen.size === 0 : chosen.has(chip.key);
                const look = disabled
                    ? disabledSegmentLook(colors, checked)
                    : segmentLook(colors, checked);
                // The count a rung quieter than the word, until the chip is on.
                const countInk = disabled || checked ? look.ink : colors.text.tertiary;
                return (
                    <TouchableOpacity
                        key={chip.key}
                        style={[s.chip, { backgroundColor: look.fill }]}
                        onPress={() => onToggle(chip.key)}
                        disabled={disabled}
                        hitSlop={CHIP_HIT_SLOP}
                        activeOpacity={pressedOpacity}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked, disabled }}
                        accessibilityLabel={`${chip.label}, ${countWords(chip.count)}`}
                        {...(testID ? { testID: `${testID}-${chip.key}` } : {})}
                    >
                        <Text style={[s.label, { color: look.ink }]} {...chromeLabelProps}>
                            {chip.label} <Text style={{ color: countInk }}>{chip.count}</Text>
                        </Text>
                    </TouchableOpacity>
                );
            })}
        </ScrollView>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // Out to the screen's edges, so a chip scrolls off the glass rather than into the
        // gutter; the content puts the gutter back at both ends. The chips' reach above them
        // stays inside the row, which clips, and the row takes it back from the header's gap:
        // nothing moves, and the finger gets the whole 44pt.
        row: {
            marginHorizontal: -layout.screenPadding,
            marginTop: -SEGMENT_HIT_SLOP.top,
            flexGrow: 0,
        },
        content: {
            paddingHorizontal: layout.screenPadding,
            paddingTop: SEGMENT_HIT_SLOP.top,
            // The step to the list is the one under the header: the chips read as part of it.
            paddingBottom: layout.titleGap,
            gap: spacing.sm,
        },
        chip: {
            justifyContent: 'center',
            // A segment's height at any text size: with its reach, the 44pt a finger needs.
            minHeight: componentSizes.touchTarget - SEGMENT_HIT_SLOP.top - SEGMENT_HIT_SLOP.bottom,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.control,
        },
        label: { ...textStyles(colors).label },
    })
);
