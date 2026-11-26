import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { SettingsRow, SettingsSection, settingsSectionStyles } from '@/src/components/SettingsRow';
import { DeveloperNetworkSection } from '@/src/components/DeveloperNetworkSection';
import { DeveloperNetworkStatus } from '@/src/components/DeveloperNetworkStatus';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useDevAccountsShown } from '@/src/hooks/useDevAccounts';
import { useDeveloperMode } from '@/src/hooks/useDeveloperMode';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const NOT_SAVED = 'Could not save. Try again.';

/**
 * More → Developers: where the app is connected, the switch for the dev
 * networks, and — while it is on — the network choice. Shown to everyone; with the mode off
 * the controls give way to a list of what turning it on opens.
 */
export function DeveloperScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const insets = useSafeAreaInsets();
    const { colors } = useTheme();
    const s = styles(colors);
    const { profile } = useNetwork();
    const { enabled, loaded, enable, disable } = useDeveloperMode();
    const devAccountsShown = useDevAccountsShown();
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    const toggle = async () => {
        setBusy(true);
        setFailure(null);
        try {
            if (!enabled) {
                if (!(await enable())) setFailure(NOT_SAVED);
                return;
            }
            const result = await disable();
            if (!result.ok) setFailure(result.message ?? NOT_SAVED);
        } finally {
            setBusy(false);
        }
    };

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Developers"
                testID="DeveloperTitle"
                onBack={() => navigation.goBack()}
                help="developer-mode"
            />
            {loaded && (
                <ScrollView
                    contentContainerStyle={[
                        // A stack screen owns its bottom edge: the last field clears the
                        // home indicator instead of sliding under it.
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    automaticallyAdjustKeyboardInsets
                >
                    <DeveloperNetworkStatus />
                    <SettingsSection>
                        <SettingsRow
                            title="Developer mode"
                            // What the switch does from here, in either position.
                            description={
                                !enabled
                                    ? undefined
                                    : profile.id !== 'finney'
                                      ? 'Turning off returns to Finney'
                                      : 'Testnet and your own node are open'
                            }
                            trailing="switch"
                            value={enabled}
                            busy={busy}
                            onPress={() => void toggle()}
                            accessibilityLabel="Developer mode"
                            testID="developer-mode-switch"
                        />
                    </SettingsSection>
                    {failure && (
                        <Text style={s.failure} accessibilityRole="alert">
                            {failure}
                        </Text>
                    )}
                    {enabled ? <DeveloperNetworkSection /> : <DeveloperModeOffers />}
                    {devAccountsShown && (
                        <SettingsSection>
                            <SettingsRow
                                icon="dev-accounts"
                                title="Dev accounts"
                                description="Well-known accounts for testing"
                                trailing="chevron"
                                onPress={() =>
                                    navigation.navigate('SettingsPage', { page: 'DevAccounts' })
                                }
                                accessibilityLabel="Dev accounts"
                                testID="dev-accounts-door"
                            />
                        </SettingsSection>
                    )}
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

/** What switching the mode on opens, shown in place of the controls while it is off. */
const OFFERS: ReadonlyArray<{
    icon: IconName;
    title: string;
    caption: string;
}> = [
    { icon: 'testnet', title: 'Testnet', caption: 'Try anything with TAO that is worth nothing' },
    { icon: 'node', title: 'Your own node', caption: 'Connect the app to a custom RPC' },
    {
        icon: 'dev-relay',
        title: 'Dev MEV Shield Relay',
        caption: 'Send shielded swaps through your relay',
    },
    {
        icon: 'dev-icon',
        title: 'DEV app icon',
        caption: 'Shows on your home screen that it is on',
    },
];

function DeveloperModeOffers() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = settingsSectionStyles(colors, layout);
    return (
        <SettingsSection title="Turn on to get">
            {OFFERS.map(offer => (
                <View
                    key={offer.title}
                    style={s.row}
                    accessible
                    accessibilityLabel={`${offer.title}, ${offer.caption}`}
                >
                    <Icon name={offer.icon} role="mark" color={colors.text.primary} />
                    <View style={s.textContainer}>
                        <Text style={s.title}>{offer.title}</Text>
                        <Text style={s.description}>{offer.caption}</Text>
                    </View>
                </View>
            ))}
        </SettingsSection>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        failure: {
            ...textStyles(colors).caption,
            color: colors.status.error,

            marginBottom: spacing.base,
        },
    })
);
