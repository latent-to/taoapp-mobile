/**
 * A sheet view's title (approved 2026-10-21): its name, the (?) that explains it —
 * the explanation lives in the topic, never as a paragraph under the title — and, for a view
 * pushed over a sheet already open, a back. A standalone sheet's way out is the ✕ every sheet
 * carries, so it passes no `onBack`.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { ScreenBackButton } from '@/src/components/ui/ScreenHeader';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function SheetTitle({
    title,
    help,
    onBack,
    backTestID,
}: {
    title: string;
    /** Its (?): none for a view whose name says all of it (Send's own accounts). */
    help?: HelpTopicId;
    onBack?: () => void;
    backTestID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.sheetTitle}>
            {onBack && <ScreenBackButton onPress={onBack} testID={backTestID} />}
            <Text style={s.sheetTitleText} accessibilityRole="header">
                {title}
            </Text>
            {help && <HelpHint topic={help} />}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        sheetTitle: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingRight: componentSizes.touchTarget,
        },
        sheetTitleText: {
            ...textStyles(colors).h2,
            color: colors.text.primary,
        },
    })
);
