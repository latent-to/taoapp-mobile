/**
 * The figures about TAO itself, under its price chart: what the market values it at, what it
 * would at all 21M, what traded in a day and how much is out. Laid as the Metrics page lays
 * its figures: two cells a row, dots between them, no ground.
 *
 * Each figure stands only on a real number of its own (`taoMarketFigures`).
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AmountText } from '@/src/components/ui/AmountText';
import { Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { taoMarketFigures } from '@/src/lib/market/tao-market-figures';
import {
    amountFigures,
    borderRadius,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import type { TaoMetrics } from '@/src/types';

export function TaoMarketStats({ metrics }: { metrics: TaoMetrics }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    const s = styles(colors, layout);
    const figures = taoMarketFigures(metrics, fxNumber, fiat);

    return (
        <View style={s.container} testID="TaoMarketStats">
            <GroupTitle title="Market" help="tao-market-stats" />
            <View>
                <View style={s.row}>
                    <Cell label="Market cap" value={figures.marketCap} />
                    <Divider vertical inset="top" />
                    <Cell label="Fully diluted" value={figures.fullyDiluted} />
                </View>
                <Divider />
                <View style={s.row}>
                    <Cell
                        label="Volume 24h"
                        value={figures.volume24h}
                        caption={figures.volumeChange?.text}
                        captionColor={
                            figures.volumeChange
                                ? figures.volumeChange.up
                                    ? colors.trend.upText
                                    : colors.trend.downText
                                : undefined
                        }
                    />
                    <Divider vertical inset="bottom" />
                    <Cell
                        label="Circulating"
                        value={figures.circulating}
                        caption={figures.supplyCaption ?? undefined}
                    >
                        {figures.supplyBps !== null && (
                            // Drawn only: the cell reads its share aloud in its caption.
                            <View style={s.track}>
                                <View style={[s.fill, { width: `${figures.supplyBps / 100}%` }]} />
                            </View>
                        )}
                    </Cell>
                </View>
            </View>
        </View>
    );
}

function Cell({
    label,
    value,
    caption,
    captionColor,
    children,
}: {
    label: string;
    value: string;
    caption?: string;
    captionColor?: string;
    children?: React.ReactNode;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <View
            style={s.cell}
            accessible
            accessibilityLabel={[label, value, caption].filter(Boolean).join(', ')}
        >
            <Text style={s.label} numberOfLines={1}>
                {label}
            </Text>
            <AmountText style={s.value} {...figureFitProps}>
                {value}
            </AmountText>
            {caption ? (
                <Text
                    style={[s.caption, captionColor ? { color: captionColor } : null]}
                    numberOfLines={1}
                >
                    {caption}
                </Text>
            ) : null}
            {children}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            marginTop: layout.sectionGap,
            gap: layout.titleGap,
        },
        row: {
            flexDirection: 'row',
            gap: spacing.md,
        },
        // Each figure stands in its cell's middle: two figures side by side, not a list.
        cell: {
            flex: 1,
            minWidth: 0,
            paddingVertical: spacing.md,
            gap: spacing.xs,
            alignItems: 'center',
        },
        label: textStyles(colors).label,
        value: {
            ...amountFigures,
            fontSize: typography.fontSize.md,
            color: colors.text.primary,
        },
        caption: textStyles(colors).label,
        // The Halvings bar's own track and fill: one bar for one idea, how much of the cap is out.
        // It runs the cell's full width under the centred words.
        track: {
            alignSelf: 'stretch',
            height: spacing.xs,
            borderRadius: borderRadius.full,
            backgroundColor: colors.border.light,
            overflow: 'hidden',
        },
        fill: {
            height: '100%',
            borderRadius: borderRadius.full,
            backgroundColor: colors.accent.primary,
        },
    })
);
