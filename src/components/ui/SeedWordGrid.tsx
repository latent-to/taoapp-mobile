/**
 * A seed phrase as a numbered grid of words.
 *
 * Shared by the create-account and reveal screens, so a phrase always looks the same
 * wherever the app shows one. A seed word is compared
 * letter by letter against paper — it must never wrap or truncate, so at larger
 * system font sizes the grid gives up columns instead of letters.
 */
import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';

export function SeedWordGrid({
    words,
    testID,
    cellStyle,
}: {
    words: string[];
    testID?: string;
    cellStyle?: StyleProp<ViewStyle>;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const fontScale = useFontScale();
    const wordCellBasis = fontScale >= 1.8 ? '100%' : fontScale >= 1.3 ? '46%' : '30%';

    return (
        <View style={s.wordGrid} testID={testID}>
            {words.map((word, index) => (
                <View
                    key={`${word}-${index}`}
                    style={[s.wordCell, { minWidth: wordCellBasis }, cellStyle]}
                >
                    <Text style={s.wordIndex}>{index + 1}</Text>
                    <Text style={s.word}>{word}</Text>
                </View>
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        wordGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
        // A minimum leaves room for each word's natural width, including its insets;
        // larger text reduces the column count without wrapping or cutting words.
        wordCell: {
            flexGrow: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: componentSizes.touchTarget,
            paddingHorizontal: spacing.sm,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        wordIndex: { ...textStyles(colors).label, color: colors.text.tertiary },
        // The mono face: the word is read letter by letter, and its glyphs must be
        // unmistakable.
        word: {
            ...textStyles(colors).address,
            fontSize: typography.fontSize.base,
        },
    })
);
