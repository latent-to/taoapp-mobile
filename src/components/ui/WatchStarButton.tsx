/**
 * The watchlist star beside a subnet row — one gesture, one look, in Pro's
 * Subnets table and both Lite Discover lists. The button is the full 44pt
 * star column, the icon centred in it.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { SUBNET_TABLE_STAR_WIDTH } from '@/src/components/ui/subnetTableColumns';
import { componentSizes, useTheme } from '@/src/theme';
import { Icon } from '@/src/components/icons';

export function WatchStarButton({
    subnetName,
    netuid,
    watched,
    onPress,
}: {
    /** Read aloud in the action; an unnamed subnet is read by its number. */
    subnetName: string | null | undefined;
    netuid: number;
    watched: boolean;
    onPress: () => void;
}) {
    const { colors } = useTheme();
    return (
        <TouchableOpacity
            style={styles.star}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={
                watched
                    ? `Remove ${subnetName || `SN${netuid}`} from watchlist`
                    : `Add ${subnetName || `SN${netuid}`} to watchlist`
            }
            accessibilityState={{ selected: watched }}
        >
            <Icon
                name="favorite"
                selected={watched}
                role="control"
                color={watched ? colors.accent.primary : colors.text.tertiary}
            />
        </TouchableOpacity>
    );
}

// No palette reads — a static sheet.
const styles = StyleSheet.create({
    star: {
        width: SUBNET_TABLE_STAR_WIDTH,
        height: componentSizes.touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
    },
});
