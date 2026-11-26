import { useEffect, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { initializeSupportIdentity } from '@/src/lib/support-id';
import { useToast } from '@/src/contexts/ToastContext';
import { openLink } from '@/src/lib/open-link';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import Constants from 'expo-constants';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { ABOUT_DESCRIPTION, ABOUT_LINKS } from '@/src/lib/about-links';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, textStyles, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function AppAboutScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'AppAbout'>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { showToast } = useToast();
    const [supportId, setSupportId] = useState<string | null>(null);
    const [supportIdFailed, setSupportIdFailed] = useState(false);

    useEffect(() => {
        let active = true;
        void initializeSupportIdentity().then(
            id => {
                if (active) setSupportId(id);
            },
            () => {
                if (active) setSupportIdFailed(true);
            }
        );
        return () => {
            active = false;
        };
    }, []);

    const copySupportId = async () => {
        try {
            const id = supportId ?? (await initializeSupportIdentity());
            setSupportId(id);
            setSupportIdFailed(false);
            await Clipboard.setStringAsync(id);
            showToast('Support ID copied');
        } catch {
            showToast('Could not copy Support ID. Try again.', { type: 'error' });
        }
    };
    const appVersion = Constants.expoConfig?.version ?? '1.0.0';

    const handleOpenLink = (url: string) => {
        openLink(url, colors).catch(error => console.error('Failed to open URL:', error));
    };

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            {/* Held above the list, as every Settings screen holds its title. */}
            <ScreenHeader title="About" testID="AppAboutTitle" onBack={() => navigation.goBack()} />
            <ScrollView contentContainerStyle={s.container} showsVerticalScrollIndicator={false}>
                <Text style={s.description}>{ABOUT_DESCRIPTION}</Text>

                <SettingsSection title="Links">
                    {ABOUT_LINKS.map(link => (
                        <SettingsRow
                            key={link.url}
                            icon={link.icon}
                            title={link.label}
                            trailing="external"
                            onPress={() => handleOpenLink(link.url)}
                            accessibilityLabel={link.accessibilityLabel}
                        />
                    ))}
                </SettingsSection>

                <Text testID="AppAboutVersion" style={s.version}>
                    Version {appVersion}
                </Text>
                <SettingsSection>
                    <SettingsRow
                        title="Support ID"
                        help="support-id"
                        description={
                            supportId
                                ? `${supportId.slice(0, 8)}…${supportId.slice(-12)}`
                                : supportIdFailed
                                  ? 'Unavailable. Tap to retry.'
                                  : 'Loading…'
                        }
                        trailing="copy"
                        onPress={() => {
                            void copySupportId();
                        }}
                        busy={!supportId && !supportIdFailed}
                        accessibilityLabel="Copy Support ID"
                        testID="AppAboutSupportId"
                    />
                </SettingsSection>
            </ScrollView>
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            paddingBottom: spacing.xl,
        },
        // On the rows' own edge, so the text and the links below it start in one line.
        description: {
            ...textStyles(colors).body,
            color: colors.text.secondary,

            // The one step between the text and the links; the section keeps its own below.
            marginBottom: layout.sectionGap,
        },
        version: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
    })
);
