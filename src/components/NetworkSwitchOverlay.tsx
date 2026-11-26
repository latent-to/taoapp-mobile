import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { OrbitSpinner } from '@/src/components/ui/OrbitSpinner';
import { useDeveloperNetworkSwitch } from '@/src/contexts/DeveloperNetworkSwitchContext';
import { CHAIN_SETUP_LABELS, getNetworkDisplayName } from '@/src/lib/network-ux';
import {
    cinematicColors,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';

export function NetworkSwitchOverlay() {
    const { progress, dismissFailure } = useDeveloperNetworkSwitch();
    const { colors } = useTheme();
    const layout = useModeLayout();
    if (!progress) return null;
    const networkName = getNetworkDisplayName(progress.target);
    const failed = progress.phase === 'failed';

    return (
        <View
            style={styles(colors, layout).overlay}
            accessibilityViewIsModal
            accessibilityRole="alert"
            accessibilityLabel={
                failed
                    ? `Could not finish switching TAOApp to ${networkName}`
                    : `Switching TAOApp to ${networkName}`
            }
        >
            {!failed && <OrbitSpinner />}
            <Text style={styles(colors, layout).title} accessibilityLiveRegion="polite">
                {failed
                    ? `Could not finish switching to ${networkName}`
                    : `Switching TAOApp to ${networkName}…`}
            </Text>
            <Text style={styles(colors, layout).description}>
                {failed
                    ? progress.message
                    : progress.phase === 'switching'
                      ? CHAIN_SETUP_LABELS.connecting
                      : CHAIN_SETUP_LABELS.loading}
            </Text>
            {failed && (
                <TouchableOpacity
                    style={styles(colors, layout).dismissButton}
                    onPress={dismissFailure}
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss network switch error"
                >
                    <Text style={styles(colors, layout).dismissButtonText}>Dismiss</Text>
                </TouchableOpacity>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        overlay: {
            ...StyleSheet.absoluteFill,
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.md,
            paddingVertical: spacing.xl,
            paddingHorizontal: layout.screenPadding,
            backgroundColor: cinematicColors.background,
        },
        title: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.semiBold,
            color: cinematicColors.foreground,
            textAlign: 'center',
        },
        description: {
            ...textStyles(colors).caption,
            color: cinematicColors.foregroundMuted,
            textAlign: 'center',
        },
        dismissButton: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.xl,
            borderRadius: layout.radius.control,
            backgroundColor: cinematicColors.accent,
        },
        dismissButtonText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: cinematicColors.background,
        },
    })
);
