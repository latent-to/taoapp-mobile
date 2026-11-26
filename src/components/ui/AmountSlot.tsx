/**
 * The one slot above an amount form's pad, and who stands in it: the shares while nothing
 * is typed, the slider once something is, the fault while the typed amount itself is wrong.
 * Judged on the raw input, never on a derived figure — the slot must not change hands
 * because a computation landed.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
    spacing,
    swipeTrackHeight,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';

export type AmountSlotTenant = 'slider' | 'fault' | 'chips';

export function resolveAmountSlot(args: {
    /**
     * A transaction is in the air, or a gesture is being held: the slider keeps its one
     * voice, and a held gesture dies by its own disabled path, never by unmounting.
     */
    busy: boolean;
    /** The typed amount is what blocks the form. */
    amountAtFault: boolean;
    /** Something is typed. */
    entered: boolean;
}): AmountSlotTenant {
    if (args.busy) return 'slider';
    if (args.amountAtFault) return 'fault';
    return args.entered ? 'slider' : 'chips';
}

/**
 * Something is wrong, and the slot names it: the slider's track and voice, borrowed for
 * the words it would say — the one place the eye already is. Announced, since the state
 * changed without a finger on any control. A child replaces the words where the fault
 * carries its own cure; `onPress` makes the whole pill the cure where it is one tap —
 * asking again for what could not be read.
 */
export function AmountFaultPill({
    label,
    fontScale,
    testID,
    onPress,
    accessibilityHint,
    children,
}: {
    label: string;
    fontScale: number;
    testID: string;
    onPress?: () => void;
    accessibilityHint?: string;
    children?: React.ReactNode;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    const Pill = onPress ? TouchableOpacity : View;
    return (
        <Pill
            style={[s.pill, { height: swipeTrackHeight(fontScale) }]}
            accessibilityLiveRegion="polite"
            onPress={onPress}
            accessibilityRole={onPress ? 'button' : undefined}
            accessibilityHint={accessibilityHint}
            testID={testID}
        >
            {children ?? (
                <Text style={s.text} maxFontSizeMultiplier={1.2}>
                    {label}
                </Text>
            )}
        </Pill>
    );
}

/** The pill's words, for a host that composes its own content inside the pill. */
export function useAmountFaultTextStyle() {
    const { colors } = useTheme();
    return styles(colors, useModeLayout()).text;
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        pill: {
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.secondary,
            paddingHorizontal: spacing.base,
        },
        text: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.status.error,
        },
    })
);
