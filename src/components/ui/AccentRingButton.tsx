/**
 * A round button in the folded Ask Savant field's dress: the chrome disc with the accent
 * gradient ring. The swap's flip control wears it between the two amount cards, so the
 * two circular buttons on the app's main surfaces read as one family.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { AccentRing } from '@/src/components/ui/AccentRing';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { componentSizes, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export const ACCENT_RING_BUTTON_SIZE = componentSizes.touchTarget;

export function AccentRingButton({
    onPress,
    accessibilityLabel,
    testID,
    children,
}: {
    onPress: () => void;
    accessibilityLabel: string;
    testID?: string;
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();

    return (
        <TouchableOpacity
            style={styles(colors, layout).disc}
            onPress={onPress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            testID={testID}
        >
            {children}
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <AccentRing width={ACCENT_RING_BUTTON_SIZE} stroke={1} />
            </View>
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        disc: {
            width: ACCENT_RING_BUTTON_SIZE,
            height: ACCENT_RING_BUTTON_SIZE,
            borderRadius: layout.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.background.chrome,
        },
    })
);
