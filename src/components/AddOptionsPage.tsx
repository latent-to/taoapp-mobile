import { ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { spacing, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * The page shell the Add pages share — Add account, Add Proxy, Add Multisig: a titled
 * scroll with one column of options. Each page stays its own screen and names its own
 * `AddAccountOptions` variant; only the chrome lives here.
 */
export function AddOptionsPage({
    title,
    testID,
    children,
}: {
    title: string;
    testID: string;
    children: React.ReactNode;
}) {
    const navigation = useNavigation();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
                <ScreenHeader title={title} testID={testID} onBack={() => navigation.goBack()} />
                {/* Apart from the title, so the column's gap starts under its first block. */}
                <View style={s.body}>{children}</View>
            </ScrollView>
        </ScreenWrapper>
    );
}

const styles = memoStyles((_colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            paddingBottom: spacing.xl,
        },
        body: { gap: layout.sectionGap },
    })
);
