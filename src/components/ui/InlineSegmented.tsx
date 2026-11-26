/**
 * The compact switch: a few short options on one quiet track, the chosen one filled. It sits
 * beside what it switches — a position chart's Stake/TAO/USD, a setting's value at the end of
 * its row — rather than taking a line of its own, so the choice reads as part of that thing.
 *
 * Every segment is as wide as the widest one, so no value looks bigger than another and the
 * fill moves by whole steps. Each segment carries every label, the others unseen and flat, so
 * layout alone makes them equal — at any font size, from the first frame, with nothing to
 * measure and nothing to wait for.
 *
 * One dress for every such choice; a screen passes options and never restyles them.
 */
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    chromeLabelProps,
    componentSizes,
    spacing,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { disabledSegmentLook } from '@/src/components/ui/segment-look';

export interface InlineSegmentedOption<T extends string> {
    value: T;
    label: string;
    /** What the option is called aloud, where the visible label is an abbreviation. */
    accessibilityLabel?: string;
    testID?: string;
}

interface InlineSegmentedProps<T extends string> {
    options: readonly InlineSegmentedOption<T>[];
    value: T;
    onChange: (value: T) => void;
    /**
     * A preference being chosen (radio), or a view being switched (button). A preference
     * names its group so a screen reader says what is being chosen.
     */
    role?: 'radio' | 'button';
    accessibilityLabel?: string;
    /** Nothing to choose right now: the track keeps its shape and the choice stays legible. */
    disabled?: boolean;
}

/** The segments draw about 26pt tall; the slop carries each to a full touch target. */
const HIT_SLOP = { top: spacing.md, bottom: spacing.md } as const;

/** The track's inset around the segments; a segment's corner is the track's minus it. */
const TRACK_INSET = 3;

export function InlineSegmented<T extends string>({
    options,
    value,
    onChange,
    role = 'radio',
    accessibilityLabel,
    disabled = false,
}: InlineSegmentedProps<T>) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());

    return (
        <View style={s.track} accessibilityRole={role === 'radio' ? 'radiogroup' : undefined}>
            {options.map(option => {
                const selected = option.value === value;
                const name = option.accessibilityLabel ?? option.label;
                return (
                    <TouchableOpacity
                        key={option.value}
                        style={[
                            s.segment,
                            disabled
                                ? { backgroundColor: disabledSegmentLook(colors, selected).fill }
                                : selected && s.segmentSelected,
                        ]}
                        onPress={() => {
                            if (!selected) onChange(option.value);
                        }}
                        disabled={disabled}
                        // A tap on the chosen value does nothing, so it does not answer.
                        activeOpacity={selected ? 1 : 0.7}
                        hitSlop={HIT_SLOP}
                        accessibilityRole={role}
                        // The group's name travels with each value: iOS does not read a label
                        // on a plain container, so "TAO" alone would never say "Currency".
                        accessibilityLabel={
                            accessibilityLabel ? `${accessibilityLabel}, ${name}` : name
                        }
                        accessibilityState={{ selected, disabled }}
                        testID={option.testID}
                    >
                        <Text
                            style={[
                                s.label,
                                disabled
                                    ? { color: disabledSegmentLook(colors, selected).ink }
                                    : selected && s.labelSelected,
                            ]}
                            {...chromeLabelProps}
                        >
                            {option.label}
                        </Text>
                        {/* The other labels, flat and unseen: they give the segment the width
                            of the widest, so every segment is the same. */}
                        {options.map(other =>
                            other.value === option.value ? null : (
                                <Text
                                    key={other.value}
                                    style={[s.label, s.ghost]}
                                    maxFontSizeMultiplier={chromeLabelProps.maxFontSizeMultiplier}
                                    numberOfLines={1}
                                    accessibilityElementsHidden
                                    importantForAccessibility="no-hide-descendants"
                                >
                                    {other.label}
                                </Text>
                            )
                        )}
                    </TouchableOpacity>
                );
            })}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        track: {
            flexDirection: 'row',
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            padding: TRACK_INSET,
        },
        segment: {
            minWidth: componentSizes.touchTarget,
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xs,
            borderRadius: layout.radius.control - TRACK_INSET,
            alignItems: 'center',
            justifyContent: 'center',
        },
        segmentSelected: {
            backgroundColor: colors.accent.primary,
        },
        label: {
            fontSize: typography.fontSize.sm,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        // The ink made for the accent fill.
        labelSelected: {
            color: colors.accent.on,
        },
        ghost: {
            height: 0,
            opacity: 0,
        },
    })
);
