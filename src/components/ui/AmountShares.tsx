/**
 * 25% · 50% · 75% · MAX: a share of what the form can spend, one tap into its amount.
 *
 * The host says what 100 means — its maximum, after whatever it must hold back — and puts
 * the share in (`shareOfRao`); this row only offers the four. It waits, veiled like the
 * token pills, until the balance it takes a share of is the chain's.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
    commandDress,
    componentSizes,
    spacing,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';

const AMOUNT_SHARES = [25, 50, 75, 100] as const;
export type AmountShare = (typeof AMOUNT_SHARES)[number];

export function AmountShares({
    ready,
    onFill,
    verb,
    height,
    testIDPrefix,
}: {
    /** The balance a share is taken of is live: until then the chips wait. */
    ready: boolean;
    onFill: (percent: AmountShare) => void;
    /** What the amount does, for the chips' spoken names: "Pay 25% of the balance". */
    verb: string;
    /** The row's height: the slot it shares with the slider. */
    height?: number;
    testIDPrefix: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <View style={[s.shares, height !== undefined && { height }]}>
            {AMOUNT_SHARES.map(percent => (
                <TouchableOpacity
                    key={percent}
                    style={[s.share, !ready && s.shareWaiting]}
                    disabled={!ready}
                    onPress={() => onFill(percent)}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !ready, busy: !ready }}
                    accessibilityLabel={
                        percent === 100
                            ? `${verb} the maximum`
                            : `${verb} ${percent}% of the balance`
                    }
                    testID={`${testIDPrefix}-share-${percent}`}
                >
                    <Text style={s.shareText}>{percent === 100 ? 'MAX' : `${percent}%`}</Text>
                </TouchableOpacity>
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        shares: {
            flexDirection: 'row',
            gap: spacing.sm,
        },
        // The MAX chip's dress, as the card wears it, at a key's height.
        share: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.pill,
            ...commandDress(colors).fill,
        },
        // The veil the token pills wear while the holdings are read: the same wait, the
        // same look.
        shareWaiting: {
            opacity: 0.4,
        },
        shareText: commandDress(colors).label,
    })
);
