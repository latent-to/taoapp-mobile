/**
 * The one column engine for subnet tables — Pro Subnets and Lite Discover read
 * these exact specs for BOTH their headers and their rows, so the two can
 * never drift apart.
 *
 * Only the name column grows. The number columns hold a floor sized to their
 * widest resident — a sorted header (its caret and PRICE), a four-digit percent — and
 * stop there: any point beyond that is dead air on their left, taken from the
 * subnet description. Floors, not fixed widths, so an
 * over-long value or a future type-scale pass widens the cell instead of
 * clipping it.
 */
import { StyleSheet } from 'react-native';
import { componentSizes, spacing } from '@/src/theme';

export const subnetTableColumns = StyleSheet.create({
    subnet: {
        flex: 1,
        flexBasis: 0,
        minWidth: componentSizes.touchTarget * 2 + spacing.sm,
        // The logo keeps the same air from the column's start as the gap to the
        // name on its right — and because the header's SUBNET button reads this
        // very spec, the title moves with the rows and cannot drift off them.
    },
    price: {
        minWidth: componentSizes.touchTarget + spacing.base,
    },
    change: {
        minWidth: componentSizes.touchTarget + spacing.base,
    },
});

/** The star cell beside the columns — one width for the row's button and the header's spacer. */
export const SUBNET_TABLE_STAR_WIDTH = componentSizes.touchTarget;
