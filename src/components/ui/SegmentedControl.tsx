import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import {
    alpha,
    useTheme,
    spacing,
    textStyles,
    borderRadius,
    typography,
    ColorPalette,
    chromeMaxFontMultiplier,
    chromeLabelProps,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import {
    disabledSegmentLook,
    SEGMENT_HIT_SLOP,
    segmentLook,
} from '@/src/components/ui/segment-look';

export interface SegmentedControlTab<T extends string = string> {
    label: string;
    value: T;
    badge?: number;
    testID?: string;
    /** A mark before the label, inked exactly as the label is; it fills when its tab is on. */
    icon?: IconName;
    /** A mark after the label in the same ink — the chosen sort's caret. */
    trailingIcon?: IconName;
    /** What VoiceOver says when the label is shortened to fit; the label itself otherwise. */
    accessibilityLabel?: string;
    /** Shown and not chosen: there is nothing to choose it for now. It keeps its place. */
    disabled?: boolean;
    /** What VoiceOver says after it: why a disabled tab cannot be chosen. */
    accessibilityHint?: string;
}

interface SegmentedControlProps<T extends string = string> {
    tabs: SegmentedControlTab<T>[];
    activeValue: T;
    onValueChange: (value: T) => void;
    /** Overrides the mode's control radius; leave unset so Lite stays round and Pro sharp. */
    cornerRadius?: number;
    /** What the choice IS: views to switch between (tab) or a preference (radio). */
    role?: 'tab' | 'radio';
}

export function SegmentedControl<T extends string = string>({
    tabs,
    activeValue,
    onValueChange,
    cornerRadius,
    role = 'tab',
}: SegmentedControlProps<T>) {
    const { colors } = useTheme();
    const modeLayout = useModeLayout();
    // The corner is a mode statement, not a component choice: round in Lite, sharp in Pro.
    const radius = cornerRadius ?? modeLayout.radius.control;
    // Views to switch between say where you are quietly: the current tab stands on the
    // accent's wash in full ink, the rest keep the whisper in muted ink. A preference being chosen keeps
    // the filled pill — a setting's value must read at a glance.
    const isTab = role === 'tab';

    return (
        <View
            style={styles(colors).container}
            accessibilityRole={role === 'radio' ? 'radiogroup' : undefined}
        >
            {tabs.map(tab => {
                const isActive = tab.value === activeValue;
                // One look for a segment no one can choose now, in both segmented controls.
                const muted = tab.disabled ? disabledSegmentLook(colors, isActive) : null;
                // The marks wear the label's own ink.
                const ink = muted
                    ? muted.ink
                    : isTab
                      ? isActive
                          ? colors.text.primary
                          : colors.text.tertiary
                      : segmentLook(colors, isActive).ink;
                return (
                    <TouchableOpacity
                        key={tab.value}
                        style={[
                            styles(colors).tab,
                            { borderRadius: radius },
                            muted
                                ? { backgroundColor: muted.fill }
                                : isActive &&
                                  (isTab ? styles(colors).tabCurrent : styles(colors).tabActive),
                        ]}
                        onPress={() => onValueChange(tab.value)}
                        disabled={tab.disabled}
                        // Vertical only — sideways the tabs are neighbours.
                        hitSlop={SEGMENT_HIT_SLOP}
                        activeOpacity={0.7}
                        accessibilityRole={role}
                        accessibilityState={{ selected: isActive, disabled: tab.disabled === true }}
                        accessibilityLabel={tab.accessibilityLabel ?? tab.label}
                        {...(tab.accessibilityHint
                            ? { accessibilityHint: tab.accessibilityHint }
                            : {})}
                        testID={tab.testID}
                    >
                        {tab.icon && (
                            <Icon name={tab.icon} role="inline" selected={isActive} color={ink} />
                        )}
                        <Text
                            style={[
                                styles(colors).tabText,
                                isTab && !isActive && styles(colors).tabTextQuiet,
                                isActive &&
                                    (isTab
                                        ? styles(colors).tabTextCurrent
                                        : styles(colors).tabTextActive),
                                // Its weight kept as chosen; only its ink is the muted one.
                                muted && { color: muted.ink },
                            ]}
                            {...chromeLabelProps}
                        >
                            {tab.label}
                        </Text>
                        {tab.trailingIcon && (
                            <Icon name={tab.trailingIcon} role="inline" color={ink} />
                        )}
                        {tab.badge !== undefined && tab.badge > 0 && (
                            <View style={styles(colors).badge}>
                                <Text
                                    style={styles(colors).badgeText}
                                    maxFontSizeMultiplier={chromeMaxFontMultiplier}
                                >
                                    {tab.badge > 99 ? '99+' : tab.badge}
                                </Text>
                            </View>
                        )}
                    </TouchableOpacity>
                );
            })}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: {
            flexDirection: 'row',
            // The same step the wallet's action row uses, so the two rows read as one system.
            gap: spacing.sm,
        },
        tab: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
            gap: spacing.xs,
            /**
             * The ones not chosen are still buttons.
             *
             * With no ground at all they read as two words set beside a filled pill —
             * nothing says they answer to a finger, and the control looks like a heading
             * with a highlight. A whisper of the ink itself is enough ground to say
             * "button" without competing with the chosen pill or the tinted commands
             * around the control, and it reads the same way in both themes. (10% ink
             * composites to the old tertiary plate almost exactly — only the 5% step
             * actually quiets the row.)
             */
            backgroundColor: segmentLook(colors, false).fill,
        },
        tabActive: {
            backgroundColor: segmentLook(colors, true).fill,
            shadowColor: colors.text.primary,
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.15,
            shadowRadius: 4,
            elevation: 3,
        },
        tabText: {
            ...textStyles(colors).label,
            color: segmentLook(colors, false).ink,
            textAlign: 'center',
        },
        // The tabs not shown step down a rung, so the current one stands out by
        // brightness and not by hue alone.
        tabTextQuiet: {
            color: colors.text.tertiary,
        },
        // A step under the commands' wash: the tab says where you are, the tiles beside
        // it say what to do, and the heavier fill stays theirs.
        tabCurrent: {
            backgroundColor: colors.accent.primary + alpha.soft,
        },
        tabTextActive: {
            color: segmentLook(colors, true).ink,
        },
        // Full ink, not accent: on the heavier wash accent text drops under 4.5:1 in the
        // dark theme (the tint canon in status-contrast), and the wash already carries
        // the hue.
        tabTextCurrent: {
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        // A count in a pill is chrome: the text is capped (see the call site) and the
        // pill grows the little the cap allows.
        badge: {
            backgroundColor: colors.background.primary,
            borderRadius: borderRadius.full,
            minWidth: spacing.base,
            minHeight: spacing.base,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.xs,
        },
        badgeText: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
            fontSize: typography.fontSize.xs - 3,
            // The label style's line height belongs to a 13pt face; left in place it is
            // taller than the pill and inflates it. One line box the pill's own size.
            lineHeight: spacing.base,
        },
    })
);
