import React from 'react';
import { Divider } from '@/src/components/ui/Divider';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import {
    useTheme,
    spacing,
    textStyles,
    borderRadius,
    dataListRow,
    dataListMark,
    dataListMarkSlot,
    ColorPalette,
    typography,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { SkeletonBox } from './SkeletonBox';
import { FooterWebLink } from './FooterWebLink';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon, type IconName } from '@/src/components/icons';

const ICON_SIZE = dataListMark.slot;
const SKELETON_COUNT = 5;

interface PaginatedListShellProps {
    /** Nothing to show yet, and the rows are on their way. */
    loading: boolean;
    /** The latest load failed. Over rows already shown it is a line under them; they stay. */
    error: string | null;
    /** Tries the failed load again. */
    onRetry: () => void;
    /** The failed load is being asked for again over the rows still shown. */
    retrying?: boolean;
    itemCount: number;
    emptyIcon: IconName;
    emptyText: string;
    footerLabel: string;
    footerUrl: string;
    children: React.ReactNode;
}

/**
 * A history list with nothing in it: a quiet icon over one line. Every history list
 * says "nothing here" this way, whether or not it pages through the shell.
 */
export function ListEmptyState({ icon, text }: { icon: IconName; text: string }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = shellStyles(colors, layout);
    return (
        <View style={s.centerContainer}>
            <Icon name={icon} role="mark" color={colors.text.tertiary} />
            <Text style={s.emptyText}>{text}</Text>
        </View>
    );
}

/** A history list still loading: skeleton rows in the shape the real rows will take. */
export function ListLoadingState() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = shellStyles(colors, layout);
    return (
        <View style={s.section}>
            {Array.from({ length: SKELETON_COUNT }, (_, i) => (
                <View key={i}>
                    <View style={s.row}>
                        <View style={s.iconContainer}>
                            <SkeletonBox
                                width={ICON_SIZE}
                                height={ICON_SIZE}
                                borderRadius={borderRadius.full}
                            />
                        </View>
                        <View style={s.rowContent}>
                            <View style={s.rowTopLine}>
                                <SkeletonBox
                                    width={100}
                                    height={typography.fontSize.base}
                                    borderRadius={borderRadius.sm}
                                />
                                <SkeletonBox
                                    width={64}
                                    height={typography.fontSize.base}
                                    borderRadius={borderRadius.sm}
                                />
                            </View>
                            <View style={s.rowBottomLine}>
                                <SkeletonBox
                                    width={72}
                                    height={typography.fontSize.xs}
                                    borderRadius={borderRadius.sm}
                                />
                                <SkeletonBox
                                    width={48}
                                    height={typography.fontSize.xs}
                                    borderRadius={borderRadius.sm}
                                />
                            </View>
                        </View>
                    </View>
                    {i < SKELETON_COUNT - 1 && <Divider />}
                </View>
            ))}
        </View>
    );
}

/**
 * A history list whose latest load failed: what failed, and Retry. With nothing shown yet
 * it stands in for the list; under rows already shown it is a line below them, and they stay. While the load is asked for again (`retrying`) Retry
 * reads as loading and waits, as "Load more" does. Every history list says "failed" this way.
 */
export function ListErrorState({
    error,
    onRetry,
    retrying = false,
}: {
    error: string;
    onRetry: () => void;
    retrying?: boolean;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = shellStyles(colors, layout);
    return (
        <View style={s.centerContainer}>
            <Text style={s.errorText}>{error}</Text>
            <TouchableOpacity
                style={s.paginationButton}
                disabled={retrying}
                onPress={onRetry}
                accessibilityRole="button"
                accessibilityState={{ disabled: retrying }}
                testID="list-retry-button"
            >
                <Text style={[s.paginationText, retrying && s.paginationTextDisabled]}>
                    {retrying ? 'Loading…' : 'Retry'}
                </Text>
            </TouchableOpacity>
        </View>
    );
}

export function PaginatedListShell({
    loading,
    error,
    onRetry,
    retrying = false,
    itemCount,
    emptyIcon,
    emptyText,
    footerLabel,
    footerUrl,
    children,
}: PaginatedListShellProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = shellStyles(colors, layout);

    if (itemCount === 0) {
        if (loading) return <ListLoadingState />;
        if (error) return <ListErrorState error={error} onRetry={onRetry} />;
        return <ListEmptyState icon={emptyIcon} text={emptyText} />;
    }

    return (
        <View style={s.section}>
            {children}

            {error && <ListErrorState error={error} onRetry={onRetry} retrying={retrying} />}

            <FooterWebLink label={footerLabel} url={footerUrl} />
        </View>
    );
}

// Re-export constants so row renderers can reference the same sizes
export { ICON_SIZE };

export const shellStyles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        section: {
            gap: 0,
        },
        centerContainer: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
            gap: spacing.sm,
        },
        errorText: {
            ...textStyles(colors).label,
            color: colors.status.error,
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },

        // One data list row, from the theme: the wallet's history lines up with its assets.
        row: dataListRow,
        iconContainer: dataListMarkSlot,
        rowContent: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs,
        },
        rowTopLine: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
        },
        rowBottomLine: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
        },
        actionText: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            flex: 1,
            marginRight: spacing.sm,
        },
        amountPrimary: {
            ...textStyles(colors).body,
            // Some subnet glyphs are RTL letters (ش); without this the sign and the
            // number reorder around them. Amounts read left-to-right in every locale.
            writingDirection: 'ltr',
        },
        amountPositive: {
            color: colors.status.success,
        },
        amountNegative: {
            color: colors.status.error,
        },
        timestampText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        secondaryText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },

        paginationButton: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.base,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
        },
        paginationText: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
        },
        paginationTextDisabled: {
            color: colors.text.tertiary,
        },
    })
);
