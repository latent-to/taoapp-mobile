/**
 * Bytes shown as they are — a message to sign, a call's encoding — in a card, selectable, in
 * the address face so every digit reads apart.
 */
import { StyleSheet, Text, View } from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function RawBytes({ hex, testID = 'raw-bytes' }: { hex: string; testID?: string }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.card}>
            <Text style={s.raw} selectable testID={testID}>
                {hex}
            </Text>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        card: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.md,
        },
        raw: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.address,
            color: colors.text.primary,
        },
    })
);
