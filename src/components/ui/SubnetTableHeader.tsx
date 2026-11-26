/**
 * The column header over a subnet list — Pro's Subnets Simple view and both Lite
 * Discover lists. One recipe for the titles, the sort arrow and what VoiceOver
 * says about it; the two densities keep their own spacing, because Pro and Lite
 * are deliberately different shapes and the header must sit over its own rows.
 *
 * The widths come from the same column specs the rows use, so a title can never
 * drift from the cells beneath it.
 */
import React from 'react';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { SUBNET_LOGO_DIMENSIONS } from '@/src/components/SubnetLogo';
import type { SortMark } from '@/src/hooks/useTableSort';
import { SortHeaderLabel } from '@/src/components/ui/SortHeaderLabel';
import {
    SUBNET_TABLE_STAR_WIDTH,
    subnetTableColumns,
} from '@/src/components/ui/subnetTableColumns';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export interface SubnetTableHeaderColumn {
    key: string;
    title: string;
    /** Which column spec it sits over; `subnet` reads left, the figures right. */
    column: 'subnet' | 'price' | 'change';
    accessibilityLabel: string;
    /** The arrow shown ('' when unsorted) and what is read aloud about it. */
    sort: { indicator: SortMark; selected: boolean; valueText: string };
    onPress: () => void;
}

export function SubnetTableHeader({ columns }: { columns: SubnetTableHeaderColumn[] }) {
    const { colors } = useTheme();
    const s = styles(colors);

    return (
        <View style={s.header}>
            {/* Pinned over the list: the screen's wash follows it as it pins. */}
            <GroundFill sticky />
            <View style={s.body}>
                {columns.map(column => {
                    const left = column.column === 'subnet';
                    return (
                        <TouchableOpacity
                            key={column.key}
                            style={[
                                s.button,
                                left ? s.buttonLeft : s.buttonRight,
                                subnetTableColumns[column.column],
                            ]}
                            onPress={column.onPress}
                            accessibilityRole="button"
                            accessibilityLabel={column.accessibilityLabel}
                            accessibilityState={{ selected: column.sort.selected }}
                            accessibilityValue={{ text: column.sort.valueText }}
                        >
                            <SortHeaderLabel
                                title={column.title}
                                indicator={column.sort.indicator}
                                selected={column.sort.selected}
                                align={left ? 'left' : 'right'}
                                titleStyle={left ? s.titleLeft : s.titleRight}
                            />
                        </TouchableOpacity>
                    );
                })}
            </View>
            <View style={s.starSpacer} />
            <SeparatorLine />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
            // Pinned over the list, the row needs its own opaque ground.
            backgroundColor: colors.background.primary,
            // The strip its edge line (SeparatorLine) is drawn in.
            paddingBottom: SEPARATOR_WIDTH,
        },
        // The same inter-column air the rows carry — headers sit over their columns.
        body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        // Each button carries the 44pt itself, since the band centers its content.
        button: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        buttonLeft: { justifyContent: 'flex-start' },
        buttonRight: { justifyContent: 'flex-end' },
        titleLeft: {
            ...textStyles(colors).overline,
            textAlign: 'left',
            // Starts where the row's subnet NAME starts: past the logo and its gap.
            marginLeft: SUBNET_LOGO_DIMENSIONS.md.width + spacing.sm,
        },
        titleRight: { ...textStyles(colors).overline, textAlign: 'right' },
        starSpacer: { width: SUBNET_TABLE_STAR_WIDTH },
    })
);
