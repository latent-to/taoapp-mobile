/**
 * A headline figure — a balance, a price, an index value — drawn one way everywhere.
 *
 * The digits use the shared figure style at whatever size the place needs. The unit is
 * drawn apart from them, at half size in a quieter colour, so it reads as a unit and never
 * competes with the number: "$" in the UI face, which draws it well, and τ, α or a subnet
 * token in the mono face, the only loaded face that has those glyphs. One Text holds both,
 * so baselines align and shrink-to-fit scales the whole statement together.
 */
import React from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { needsSymbolFace, splitFigure, type FigureParts } from '@/src/lib/format-utils';
import { figureStyle, typography, useTheme } from '@/src/theme';

interface FigureTextProps {
    /** Ready-made parts, or formatted text such as "$1,234.56", "0.0944 τ" or "—". */
    value: FigureParts | string;
    fontSize: number;
    /** The digits' colour; the unit always takes the secondary text colour. */
    color?: string;
    /** Shrinks the whole figure onto one line instead of wrapping or clipping. */
    fit?: boolean;
    style?: StyleProp<TextStyle>;
    testID?: string;
}

export function FigureText({
    value,
    fontSize,
    color,
    fit = false,
    style,
    testID,
}: FigureTextProps) {
    const { colors } = useTheme();
    const parts = typeof value === 'string' ? splitFigure(value) : value;
    const { symbol, symbolFirst } = parts;
    // A leading sign is preceded by the minus, never followed by it: "-€1.23".
    const minus = symbolFirst && symbol && parts.digits.startsWith('-') ? '-' : '';
    const digits = minus ? parts.digits.slice(1) : parts.digits;
    const unitSize = Math.max(typography.fontSize.xs, Math.round(fontSize / 2));
    const unit = symbol ? (
        <Text
            style={[
                styles.unit,
                {
                    // Half the figure, never under the smallest size the app sets: a
                    // lettered unit (KWD, CHF) must stay readable beside a small figure.
                    fontSize: unitSize,
                    color: colors.text.secondary,
                    // The one rule AmountText draws by: τ, α and other Greek go to the face
                    // that carries them; Latin and the currency signs stay in the UI face —
                    // its light cut at display sizes, the regular one where light goes thin.
                    fontFamily: [...symbol].some(ch => needsSymbolFace(ch.codePointAt(0) ?? 0))
                        ? typography.fontFamily.symbol
                        : // Under the section-header step a light cut reads too thin.
                          unitSize < typography.fontSize.lg
                          ? typography.fontFamily.body
                          : typography.fontFamily.display,
                },
            ]}
        >
            {symbol}
        </Text>
    ) : null;

    return (
        <Text
            testID={testID}
            style={[figureStyle(fontSize), { color: color ?? colors.text.primary }, style]}
            numberOfLines={fit ? 1 : undefined}
            adjustsFontSizeToFit={fit}
            minimumFontScale={fit ? 0.5 : undefined}
        >
            {minus}
            {symbolFirst ? unit : null}
            {/* A narrow no-break space: room between figure and unit that never wraps. */}
            {symbolFirst && unit ? ' ' : ''}
            {digits}
            {!symbolFirst && unit ? ' ' : ''}
            {!symbolFirst ? unit : null}
        </Text>
    );
}

const styles = StyleSheet.create({
    unit: {
        fontVariant: [],
    },
});
