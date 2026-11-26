/**
 * Choosing which position a sale or swap draws from.
 *
 * The same subnet can be held through several validators at once. This makes the choice
 * visible instead of picking silently for the user, and offers the alternative of draining
 * all of them in one atomic transaction.
 *
 * Every position here is tradeable: the list arrives already cleared of holdings below
 * the chain minimum, which the form reports on its own when a subnet holds nothing else.
 */
import { groupThousands } from '@/src/lib/group-thousands';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { isolateUnit, raoToTaoString } from '@/src/lib/swap/amount';
import { resolveValidatorName } from '@/src/lib/swap/execution';
import type { SwapPositionEntry } from '@/src/lib/swap/positions';
import { amountFigures, type ColorPalette, spacing, textStyles, useTheme } from '@/src/theme';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';

interface SwapPositionPickerProps {
    visible: boolean;
    onClose: () => void;
    positions: readonly SwapPositionEntry[];
    /** What the positions are counted in — the subnet's symbol, or τ on Root. */
    unit: string;
    /** The line under an amount: its worth in the page's money (see holdingWorthText). */
    worth: (rao: bigint) => string | null;
    /** Validator identity names by hotkey — the form's shared, cached map. */
    names: Map<string, string>;
    selectedHotkey: string;
    useAllPositions: boolean;
    onSelect: (hotkey: string) => void;
    onSelectAll: () => void;
}

export function SwapPositionPicker({
    visible,
    onClose,
    positions,
    unit,
    worth,
    names,
    selectedHotkey,
    useAllPositions,
    onSelect,
    onSelectAll,
}: SwapPositionPickerProps) {
    const { colors } = useTheme();
    const s = styles(colors);

    const total = positions.reduce((sum, position) => sum + position.alphaRao, 0n);
    // The amount, and under it its worth — the token picker's two lines, the same rule. A
    // plain function, not a component: a component declared in render would be a new type
    // every render, and React would remount these rows on every price tick.
    const figures = (rao: bigint) => {
        const worthText = worth(rao);
        return (
            <View style={s.figures}>
                <AmountText style={s.amount}>
                    {groupThousands(raoToTaoString(rao, 4))} {isolateUnit(unit)}
                </AmountText>
                {worthText !== null && <AmountText style={s.worth}>{worthText}</AmountText>}
            </View>
        );
    };

    return (
        <BottomModal visible={visible} onClose={onClose} title="Select validator">
            {positions.length > 1 && (
                <>
                    {/* The same row as the positions under it — one inset, one height, one
                        text column — with a mark for "all of them" where they wear an identicon. */}
                    <AccountListRow
                        label="All positions"
                        caption={`${positions.length} validators`}
                        avatar={<AccountListMark glyph="positions" />}
                        trailing={figures(total)}
                        selected={useAllPositions}
                        onPress={onSelectAll}
                        accessibilityState={{ selected: useAllPositions }}
                        testID="swap-position-row-all"
                    />
                    <AccountListDivider />
                </>
            )}
            <View>
                {positions.map((position, index) => (
                    <React.Fragment key={position.hotkey}>
                        {index > 0 && <AccountListDivider />}
                        <AccountListRow
                            address={position.hotkey}
                            label={resolveValidatorName(position.hotkey, names)}
                            caption={null}
                            trailing={figures(position.alphaRao)}
                            selected={!useAllPositions && position.hotkey === selectedHotkey}
                            onPress={() => onSelect(position.hotkey)}
                            testID={`swap-position-row-${position.hotkey}`}
                        />
                    </React.Fragment>
                ))}

                {positions.length === 0 && <Text style={s.empty}>No positions on this subnet</Text>}
            </View>
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        figures: {
            alignItems: 'flex-end',
            gap: spacing.xxs,
        },
        // Quieter than the amount it is the worth of.
        worth: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.tertiary,
            writingDirection: 'ltr',
        },
        // The unit may be a right-to-left subnet symbol; left to bidi it would lead the figure.
        amount: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.primary,
            writingDirection: 'ltr',
        },
        empty: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
            paddingVertical: spacing.xl,
        },
    })
);
