/**
 * The corner badge that says which way something moved, worn on a list row's mark: in green
 * with the received arrow, out in red with the sent arrow. A trade wears it on its subnet's
 * logo, a transfer on its counterparty's identicon — one badge, never redrawn by a row.
 */
import { StyleSheet, View } from 'react-native';
import { Icon } from '@/src/components/icons';
import { spacing, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** The badge's side, in points: an `iconSizes.badge` arrow inside its ring. */
export const DIRECTION_BADGE_SIZE = 18;

export function DirectionBadge({ direction }: { direction: 'in' | 'out' }) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={[s.badge, direction === 'in' ? s.in : s.out]}>
            <Icon
                name={direction === 'in' ? 'received' : 'sent'}
                role="badge"
                color={colors.status.on}
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        badge: {
            position: 'absolute',
            bottom: -spacing.xxs,
            right: -spacing.xxs,
            width: DIRECTION_BADGE_SIZE,
            height: DIRECTION_BADGE_SIZE,
            borderRadius: DIRECTION_BADGE_SIZE / 2,
            alignItems: 'center',
            justifyContent: 'center',
            // The page's ground rings it off the mark it sits on.
            borderWidth: spacing.xxs,
            borderColor: colors.background.primary,
        },
        in: { backgroundColor: colors.status.success },
        out: { backgroundColor: colors.status.error },
    })
);
