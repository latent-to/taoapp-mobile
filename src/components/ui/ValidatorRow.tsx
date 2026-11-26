/**
 * One validator in a list — its logo, its name (or its address), what it pays a year and
 * what is staked on it — and the column titles over such a list. Root's list and a subnet's
 * list draw their rows here, so the two read as one table wherever they are opened.
 *
 * The stake arrives as the text to show: Root counts it in τ or the chosen fiat, a subnet in
 * its own token, and that choice is the host's.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AmountText } from '@/src/components/ui/AmountText';
import { SortHeaderLabel } from '@/src/components/ui/SortHeaderLabel';
import { ValidatorLogo } from '@/src/components/ui/ValidatorLogo';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { truncateAddress } from '@/src/lib/address-format';
import { sortAccessibility, sortArrow } from '@/src/hooks/useTableSort';
import {
    validatorApyText,
    validatorColumnWidths,
    type ValidatorSort,
    type ValidatorSortKey,
} from '@/src/lib/validator-lists';
import {
    componentSizes,
    dataListMark,
    dataListMarkSlot,
    figureFitProps,
    listRowHeight,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';

export interface ValidatorColumnWidths {
    readonly apy: { readonly width: number };
    readonly stake: { readonly width: number };
}

/**
 * The APY and stake columns hold figures that grow with the system font size; the columns
 * follow, and the flexed name column absorbs the loss — down to the strip and the floors
 * `validatorColumnWidths` keeps, past which the fitted figures shrink instead. One reading
 * for the titles and the rows, so the two always line up.
 */
export function useValidatorColumnWidths(): ValidatorColumnWidths {
    const layout = useModeLayout();
    const fontScale = useFontScale();
    const windowWidth = useWindowLayout().width;
    const widths = validatorColumnWidths({
        windowWidth,
        fontScale,
        screenPadding: layout.screenPadding,
        markSlot: dataListMark.slot + spacing.sm,
        touchTarget: componentSizes.touchTarget,
    });
    return { apy: { width: widths.apy }, stake: { width: widths.stake } };
}

interface ValidatorRowProps {
    hotkey: string;
    /** What the row is called: a name, or the address when the validator set none. */
    name: string;
    /** False when `name` is the address, so the row does not print it twice. */
    named: boolean;
    logoUrl: string;
    apy: number | null;
    /** The stake as shown, unit included. */
    stake: string;
    widths: ValidatorColumnWidths;
    /** Opens the validator or copies its address; a row without it is a line to read. */
    onPress?: () => void;
    /** What a pressable row is called for VoiceOver ("Open X details"); its reading when unset. */
    pressLabel?: string;
    /** What a pressable row does when its label is its reading ("Copies the address"). */
    pressHint?: string;
    testID?: string;
}

export function ValidatorRow({
    hotkey,
    name,
    named,
    logoUrl,
    apy,
    stake,
    widths,
    onPress,
    pressLabel,
    pressHint,
    testID,
}: ValidatorRowProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const reading = `${name}, APY ${validatorApyText(apy)}, stake ${stake}`;
    const content = (
        <>
            <View style={s.markSlot}>
                <ValidatorLogo hotkey={hotkey} url={logoUrl} />
            </View>
            <View style={s.nameColumn}>
                <Text style={s.name} numberOfLines={1}>
                    {name}
                </Text>
                {/* A row already led by an address does not repeat it. */}
                {named && (
                    <Text style={s.hotkey} numberOfLines={1}>
                        {truncateAddress(hotkey)}
                    </Text>
                )}
            </View>
            <View style={[s.apyColumn, widths.apy]}>
                <Text style={[s.apy, apy === null && s.noFigure]} {...figureFitProps}>
                    {validatorApyText(apy)}
                </Text>
            </View>
            <View style={[s.stakeColumn, widths.stake]}>
                <AmountText style={s.stake} {...figureFitProps}>
                    {stake}
                </AmountText>
            </View>
        </>
    );

    if (!onPress) {
        return (
            <View style={s.row} testID={testID} accessible accessibilityLabel={reading}>
                {content}
            </View>
        );
    }
    return (
        <TouchableOpacity
            style={s.row}
            testID={testID}
            onPress={onPress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={pressLabel ?? reading}
            accessibilityHint={pressHint}
        >
            {content}
        </TouchableOpacity>
    );
}

const SORT_COLUMNS: readonly { key: ValidatorSortKey; title: string; align: 'left' | 'right' }[] = [
    { key: 'name', title: 'Name', align: 'left' },
    { key: 'apy', title: 'APY', align: 'right' },
    { key: 'stake', title: 'Stake', align: 'right' },
];

/**
 * The column titles over a validator list, each a sort: written as every table head in the
 * app is (`overline`, through `SortHeaderLabel`), each over its own column, each a touch
 * target tall. The host draws the row they sit in — its ground and its edge.
 */
export function ValidatorSortTitles({
    sort,
    onSort,
    widths,
    testIDPrefix,
}: {
    sort: ValidatorSort;
    onSort: (key: ValidatorSortKey) => void;
    widths: ValidatorColumnWidths;
    testIDPrefix: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <>
            {SORT_COLUMNS.map(column => {
                const active = column.key === sort.key;
                const speech = sortAccessibility(active, sort.direction);
                const left = column.align === 'left';
                return (
                    <TouchableOpacity
                        key={column.key}
                        style={[
                            s.titleButton,
                            left
                                ? validatorColumnStyles.nameCell
                                : [
                                      validatorColumnStyles.figureCell,
                                      column.key === 'apy' ? widths.apy : widths.stake,
                                  ],
                        ]}
                        onPress={() => onSort(column.key)}
                        accessibilityRole="button"
                        accessibilityLabel={`Sort by ${column.title}`}
                        accessibilityState={{ selected: speech.selected }}
                        accessibilityValue={{ text: speech.valueText }}
                        testID={`${testIDPrefix}-${column.key}`}
                    >
                        <View style={[s.titleContent, !left && s.titleContentRight]}>
                            <SortHeaderLabel
                                title={column.title}
                                indicator={active ? sortArrow(sort.direction) : ''}
                                selected={active}
                                align={column.align}
                                titleStyle={left ? s.titleLeft : s.title}
                            />
                        </View>
                    </TouchableOpacity>
                );
            })}
        </>
    );
}

/** The cells the titles sit in, laid out as the rows' columns are. */
const validatorColumnStyles = StyleSheet.create({
    nameCell: {
        flex: 1,
        justifyContent: 'center',
    },
    // Widths come from `useValidatorColumnWidths`, scaled to the system font size.
    figureCell: {
        justifyContent: 'center',
        alignItems: 'flex-end',
    },
});

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: spacing.sm,
            minHeight: listRowHeight,
        },
        // The mark every data list draws its rows around, so the logo here sits where
        // the token logo sits in the wallet's own lists.
        markSlot: {
            ...dataListMarkSlot,
            marginRight: spacing.sm,
        },
        nameColumn: {
            flex: 1,
            gap: spacing.xs,
            paddingRight: spacing.sm,
        },
        name: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
        hotkey: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        apyColumn: {
            alignItems: 'flex-end',
        },
        apy: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.status.success,
            // The same guard the stake carries: a fitted figure on a row at a fractional
            // offset must not read its box as too short and shrink to a speck.
            minHeight: textStyles(colors).body.lineHeight + StyleSheet.hairlineWidth,
        },
        /**
         * No figure is not a good figure. A rate is painted as a yield; the dash that stands
         * in for a missing one takes the colour the theme keeps for placeholders, the way a
         * missing cell reads in the subnets table.
         */
        noFigure: {
            color: colors.text.secondary,
        },
        stakeColumn: {
            alignItems: 'flex-end',
        },
        // A pixel taller than its line: a row at a fractional offset rounds its figure's box
        // down by up to one pixel, and a figure that fits by size then reads as too tall and
        // is shrunk to a speck (measured: 20.99994 for a 21pt line).
        stake: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.body,
            color: colors.text.primary,
            minHeight: textStyles(colors).body.lineHeight + StyleSheet.hairlineWidth,
        },
        // Each title carries the 44pt itself, as the subnet table's do.
        titleButton: { minHeight: componentSizes.touchTarget },
        titleContent: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        titleContentRight: { justifyContent: 'flex-end' },
        title: textStyles(colors).overline,
        // Starts where the rows' names start: past the logo and its gap.
        titleLeft: {
            ...textStyles(colors).overline,
            marginLeft: dataListMark.slot + spacing.sm,
        },
    })
);
