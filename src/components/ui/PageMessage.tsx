/**
 * All a page has to say: its words in the middle of what is left of it, as loading and an absent
 * feature read. Right under the page it fills the rest by itself; inside a scroll view, the view's
 * content takes `flexGrow: 1` for the middle to be found.
 */
import { StyleSheet, Text, View } from 'react-native';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function PageMessage({
    text,
    aside,
    alert = false,
    testID,
}: {
    text: string;
    /** A second, quieter line. */
    aside?: string;
    /** Said at once to VoiceOver: a page the user came for and cannot have. */
    alert?: boolean;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View
            style={s.page}
            accessibilityRole={alert ? 'alert' : undefined}
            accessibilityLiveRegion={alert ? 'polite' : 'none'}
            testID={testID}
        >
            <Text style={s.text}>{text}</Text>
            {aside ? <Text style={s.aside}>{aside}</Text> : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        page: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.xl,
        },
        text: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        aside: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
    })
);
