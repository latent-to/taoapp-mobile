/**
 * Connect to site: choose to scan a QR code or paste a link; connected sites are one row away.
 * The camera opens only after choosing Scan QR code. Once the site is reached the screen
 * steps back; its proposal is shown by `DappRequestHost`.
 */
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { QRScanner } from '@/src/components/QRScanner';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { PAIRING_QR_REJECTED, useSitePairing } from '@/src/hooks/useSitePairing';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { useConnectedSitesLine } from '@/src/settings/items';
import { spacing, useTheme, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function ConnectSiteScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'ConnectSite'>>();
    const { colors } = useTheme();
    const s = styles(useModeLayout());
    const { capabilities } = useNetwork();
    const available = offers(capabilities, 'dappConnect');
    const [scanning, setScanning] = useState(false);
    // The camera runs only while this screen is the one shown: a page pushed over it (the
    // connected sites) closes it, and coming back opens it again.
    const focused = useIsFocused();

    // Stepped back only from here: a site reached after the screen was left moves nothing.
    const leave = useCallback(() => {
        if (navigation.isFocused()) navigation.goBack();
    }, [navigation]);
    const { pair, paste, pairing, accept } = useSitePairing(leave);

    const connected = useConnectedSitesLine();

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Connect to site"
                testID="ConnectSiteTitle"
                onBack={() => navigation.goBack()}
            />
            {available ? (
                <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
                    {scanning && focused ? (
                        <View style={s.scanner}>
                            <QRScanner
                                colors={colors}
                                accept={accept}
                                rejectMessage={PAIRING_QR_REJECTED}
                                onScanned={uri => {
                                    setScanning(false);
                                    pair(uri);
                                }}
                                onCancel={() => setScanning(false)}
                            />
                        </View>
                    ) : null}
                    <SettingsSection>
                        {/* The camera closed — cancelled, or a code that did not reach a
                            site — opens again from here. */}
                        {scanning ? null : (
                            <SettingsRow
                                testID="connect-site-scan"
                                icon="scan-qr"
                                title="Scan QR code"
                                description="A code shown on a site"
                                busy={pairing}
                                onPress={() => setScanning(true)}
                                accessibilityLabel="Scan a site's QR code"
                            />
                        )}
                        <SettingsRow
                            testID="connect-site-paste"
                            icon="paste"
                            title="Paste link"
                            description="A link copied from a site"
                            busy={pairing}
                            onPress={() => {
                                // A link pasted while the camera is open is the way in: the
                                // camera closes, so no code read meanwhile pairs beside it.
                                setScanning(false);
                                void paste();
                            }}
                            accessibilityLabel="Paste a link copied from a site"
                        />
                        <SettingsRow
                            testID="connect-site-connected"
                            icon="site"
                            title="Connected sites"
                            description={connected}
                            help="dapp-connected-sites"
                            trailing="chevron"
                            // Back to the page when it is what opened this screen, never a
                            // second copy of it above.
                            onPress={() =>
                                navigation.navigate(
                                    'SettingsPage',
                                    { page: 'ConnectedSites' },
                                    { pop: true }
                                )
                            }
                            accessibilityLabel={`Connected sites, ${connected}`}
                        />
                    </SettingsSection>
                </ScrollView>
            ) : (
                // Reached by a route left open across a network switch.
                <NetworkUnavailable feature="dappConnect" />
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({
        content: { paddingBottom: spacing.xl },
        scanner: {
            marginBottom: layout.sectionGap,
        },
    })
);
