/**
 * The first-start list: where "Add an account first" lands from Welcome.
 *
 * A full page, not a sheet, on purpose — behind it there is only a Main the
 * person has never seen, the exit ("Explore without an account") must be a
 * deliberate button rather than an accidental swipe-dismiss, and every path
 * leads into the full-screen, PIN-gated WalletSetup, which a sheet could not
 * carry a back-chain through.
 */
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { AddAccountOptions } from '@/src/components/AddAccountOptions';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { markWelcomeCompleted } from '@/src/lib/launch-reveal';
import { notificationNavigationQueue } from '@/src/lib/notification-navigation';
import { welcomePreferenceRepository } from '@/src/lib/welcome-preference';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, textStyles, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function StartOptionsScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'StartOptions'>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [isEntering, setIsEntering] = useState(false);

    // Exploring IS entering: Welcome completes here (it deliberately did not
    // when this list was merely opened, so that back still lands on it).
    const exploreWithoutAccount = async () => {
        if (isEntering) return;
        setIsEntering(true);
        const result = await welcomePreferenceRepository.complete();
        if (!result.ok) {
            setIsEntering(false);
            Alert.alert(
                'Welcome progress not saved',
                'TAOApp could not save this choice. Try again before continuing.'
            );
            return;
        }
        markWelcomeCompleted();
        notificationNavigationQueue.setWelcomeReady(true);
        navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
    };

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
                <ScreenHeader
                    title="How do you want to start?"
                    testID="StartOptionsTitle"
                    onBack={() => navigation.goBack()}
                />
                {/* Apart from the title, so the column's gap starts under its first block. */}
                <View style={s.body}>
                    <AddAccountOptions
                        variant="start"
                        entry="welcome"
                        onNavigate={destination => {
                            // The first-start list offers the setup flow only.
                            if (destination.name === 'WalletSetup') {
                                navigation.navigate('WalletSetup', destination.params);
                            }
                        }}
                    />
                    <TouchableOpacity
                        style={s.explore}
                        onPress={() => void exploreWithoutAccount()}
                        disabled={isEntering}
                        accessibilityRole="button"
                        accessibilityLabel="Explore without an account"
                        accessibilityState={{ disabled: isEntering, busy: isEntering }}
                    >
                        <Text style={s.exploreText}>Explore without an account</Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            paddingBottom: spacing.xl,
        },
        body: { gap: layout.sectionGap },
        explore: { paddingVertical: spacing.md, alignItems: 'center' },
        exploreText: { ...textStyles(colors).caption },
    })
);
