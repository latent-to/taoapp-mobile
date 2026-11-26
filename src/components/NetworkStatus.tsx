import { useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LAUNCH_NETWORK_GENERATION, useNetwork } from '@/src/contexts/NetworkContext';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import {
    getCustomFinneyWarning,
    getNetworkDisplayName,
    getNetworkIdentityLabel,
} from '@/src/lib/network-ux';
import { alpha, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * The mark of a network that is not Finney: the status-bar strip tinted, and nothing else on the
 * screen. It sits over the app, takes no room in it and is no part of what a screen reader finds,
 * so no screen moves when the network changes. The network's name is on the Developer screen;
 * VoiceOver hears it when the switch lands, and the network the app launched on, once it is known,
 * is said once if it is a dev network: keyed to the launch generation rather than to the first
 * render, so it does not depend on when the stored network arrives.
 */
export function NetworkStatusTint() {
    const { profile, generation } = useNetwork();
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const label = getNetworkIdentityLabel(profile);
    const launchSaid = useRef(false);
    useEffect(() => {
        // Before the stored network is read there is nothing to say yet; after a switch
        // the switch announces itself.
        if (launchSaid.current) return;
        if (generation < LAUNCH_NETWORK_GENERATION) return;
        launchSaid.current = true;
        if (generation === LAUNCH_NETWORK_GENERATION && label !== null) {
            AccessibilityInfo.announceForAccessibility(
                `${getNetworkDisplayName(profile.id)} active`
            );
        }
    }, [generation, label, profile.id]);
    if (label === null) return null;
    return (
        <View
            style={[styles(colors).tint, { height: insets.top }]}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        />
    );
}

export function CustomFinneyAssetWarning() {
    const { profile } = useNetwork();
    const warning = getCustomFinneyWarning(profile);
    if (!warning) return null;
    return <InlineNotice tone="warning" text={warning} />;
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        tint: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            backgroundColor: colors.status.warning + alpha.soft,
        },
    })
);
