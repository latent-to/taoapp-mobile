/**
 * The balance a wallet leads with — the one figure both modes are built around, and both
 * render it through here so it reads the same in each.
 *
 * The number is also the control: tapping the amount is the shorter way to ask "in what?",
 * and a separate TAO/USD toggle beside it would say the same thing twice. Where there is no USD price to switch to, no handler is passed and the
 * figure is plain text rather than a control that does nothing.
 */
import React from 'react';
import { TouchableOpacity } from 'react-native';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { currencySwitchLabel } from '@/src/lib/fiat-currencies';
import { formatBalanceParts, type BalanceParts } from '@/src/lib/format-utils';
import { FigureText } from '@/src/components/ui/FigureText';
import { pressedOpacity, spacing, typography } from '@/src/theme';

interface HeroBalanceProps {
    /**
     * The figure split for drawing, or null when there is nothing to state yet. The pinned
     * header states the same parts through `formatBalanceParts`, so the two cannot disagree.
     */
    parts: BalanceParts | null;
    /** Fiat when true, TAO when false: what a tap switches away from. */
    isUsd: boolean;
    /** Switches currency. Omit where the network has no USD price. */
    onToggleCurrency?: () => void;
    testID?: string;
}

export function HeroBalance({ parts, isUsd, onToggleCurrency, testID }: HeroBalanceProps) {
    const { meta } = useFiatCurrency();
    const figure = (
        <FigureText
            value={parts ?? '—'}
            fontSize={typography.fontSize.hero}
            // Fixed on purpose: the face is taller than its point size, and a fixed line
            // keeps the card's height still while the font scales.
            style={heroLine}
            // A balance too wide for the card shrinks in place instead of pushing the
            // chart beside it — the chart's size is the fixed one.
            fit
            testID={onToggleCurrency ? undefined : testID}
        />
    );

    if (!onToggleCurrency) return figure;

    return (
        <TouchableOpacity
            onPress={onToggleCurrency}
            activeOpacity={pressedOpacity}
            accessibilityRole="button"
            accessibilityLabel={currencySwitchLabel(isUsd, meta)}
            // The figure itself, read out: the label names the control, the value is the balance.
            accessibilityValue={{ text: formatBalanceParts(parts) }}
            // The figure is short when the balance is small, and a tap that misses reads as
            // the app ignoring you. The slop keeps the target honest without a visible frame.
            hitSlop={{ top: spacing.sm, bottom: spacing.sm, left: spacing.sm, right: spacing.sm }}
            testID={testID}
        >
            {figure}
        </TouchableOpacity>
    );
}

const heroLine = { lineHeight: Math.round(typography.fontSize.hero * typography.lineHeight.tight) };
