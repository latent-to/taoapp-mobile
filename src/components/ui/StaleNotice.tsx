/**
 * A page that keeps its last good figures while a refresh failed says so in one line, in the
 * app's notice, with the retry a finger can hit. Every such page uses this one line.
 */
import {
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { componentSizes, textStyles, typography, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function StaleNotice({
    what,
    onRetry,
    style,
    testID,
}: {
    /** What the page still shows: "figures", "list", "amounts"… */
    what: string;
    onRetry: () => void;
    /** Where the line sits on its page — the space under it, where the page has no gap. */
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={style}>
            <InlineNotice
                tone="warning"
                text={`Could not refresh — showing the last loaded ${what}.`}
                testID={testID}
                trailing={
                    <TouchableOpacity
                        style={s.retry}
                        onPress={onRetry}
                        accessibilityRole="button"
                        accessibilityLabel="Retry"
                        accessibilityHint="Tries the refresh again"
                    >
                        <Text style={s.retryText}>Retry</Text>
                    </TouchableOpacity>
                }
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // A finger's square: the word alone is smaller than a touch target.
        retry: {
            minHeight: componentSizes.touchTarget,
            minWidth: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        retryText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
    })
);
