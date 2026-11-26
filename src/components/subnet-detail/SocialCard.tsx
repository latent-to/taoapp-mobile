/**
 * One row of social talk, the same wherever it is shown — a subnet's latest discussion in
 * Metrics, a day of its Discord and a post on X on its page: a top line (a small round mark
 * and who or when), then the text, then what it was drawn from. A flat row of a list: it
 * stands on the content edges with no ground of its own, and the list puts the dots between.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
    alpha,
    chromeMaxFontMultiplier,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const CHIP_LINE = Math.round(typography.fontSize.xs * typography.lineHeight.normal);

/** Every source's mark, one size: as tall as the top line beside it. */
export const SOCIAL_MARK_SIZE = Math.round(typography.fontSize.sm * typography.lineHeight.normal);

export function SocialCard({
    mark,
    top,
    footer,
    children,
}: {
    mark: React.ReactNode;
    /** Beside the mark: who wrote it, or when. */
    top: React.ReactNode;
    /** Under the text, in a quieter ink: what it was drawn from. */
    footer?: string;
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.card}>
            <View style={s.top}>
                {mark}
                <View style={s.topText}>{top}</View>
            </View>
            {children}
            {footer ? <Text style={[s.meta, s.footer]}>{footer}</Text> : null}
        </View>
    );
}

/** The quiet line a card's top or footer reads in. */
export function SocialMeta({
    children,
    keep = false,
}: {
    children: React.ReactNode;
    /** Never shortened: what it says (a day, a time) must stay whole beside a long name. */
    keep?: boolean;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <Text style={[s.meta, keep ? s.metaKept : s.metaShrinks]} numberOfLines={1}>
            {children}
        </Text>
    );
}

/** The round ground a mark without a picture of its own stands on. */
export function SocialMarkDisc({ children }: { children: React.ReactNode }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return <View style={styles(colors, layout).disc}>{children}</View>;
}

/**
 * Where a row leads out of the app: the source's mark and an arrow pointing out, worn in the
 * accent like every other way out on the subnet page, "+N" when more messages back it. A
 * label, not a button: the card or point it sits in is the control.
 */
export function OpenChip({ source, more = 0 }: { source: 'discord' | 'x'; more?: number }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.chip}>
            <Icon name={source} role="inline" color={colors.accent.subtle} />
            <Icon name="external" role="inline" color={colors.accent.subtle} />
            {more > 0 && (
                <Text style={s.chipLabel} maxFontSizeMultiplier={chromeMaxFontMultiplier}>
                    +{more}
                </Text>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        card: {
            paddingVertical: spacing.md,
            gap: spacing.xs,
        },
        top: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        topText: {
            flex: 1,
            minWidth: 0,
        },
        meta: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        metaShrinks: {
            flexShrink: 1,
        },
        metaKept: {
            flexShrink: 0,
        },
        // Set apart from the text: what the card was drawn from, not more of it.
        footer: {
            marginTop: spacing.xs,
        },
        chip: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            // One height whether or not "+N" is there: the label's own line.
            minHeight: CHIP_LINE,
            paddingHorizontal: spacing.sm,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        chipLabel: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            // The accent as text on its own tint: the fill colour does not clear AA there.
            color: colors.accent.subtle,
        },
        disc: {
            width: SOCIAL_MARK_SIZE,
            height: SOCIAL_MARK_SIZE,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.tertiary,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
