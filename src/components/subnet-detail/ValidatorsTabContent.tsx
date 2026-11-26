import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Divider } from '@/src/components/ui/Divider';
import { LoadingSpinner } from '@/src/components/LoadingSpinner';
import { ListErrorState } from '@/src/components/ui/PaginatedListShell';
import {
    ValidatorRow,
    ValidatorSortTitles,
    useValidatorColumnWidths,
} from '@/src/components/ui/ValidatorRow';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { awaitsFirstData } from '@/src/lib/cached-feed';
import { formatCompactNumber } from '@/src/lib/format-utils';
import { isolateUnit } from '@/src/lib/swap/amount';
import { fetchLatestValidatorApy } from '@/src/lib/tao-api-service';
import { validatorApyFeed } from '@/src/lib/validator-feeds';
import {
    buildSubnetValidators,
    nextValidatorSort,
    sortValidatorRows,
    validatorListRows,
    type ValidatorSort,
} from '@/src/lib/validator-lists';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';
import { COPY_ADDRESS_HINT } from '@/src/components/ui/CopyGlyph';
import { useCopyValue } from '@/src/hooks/useCopyValue';

interface ValidatorsTabContentProps {
    netuid: number;
    /** The subnet's token, which its stake is counted in. */
    symbol: string;
    /** The sort lives with the page, so switching tabs does not forget it. */
    sort: ValidatorSort;
    onSort: (sort: ValidatorSort) => void;
}

/**
 * Who validates the subnet: everyone it currently pays, in the rows and the sortable titles
 * Root's list draws. The validator page is Root's, so a row opens nothing: a tap copies the
 * validator's whole hotkey.
 */
export function ValidatorsTabContent({ netuid, symbol, sort, onSort }: ValidatorsTabContentProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copyValue = useCopyValue();
    const widths = useValidatorColumnWidths();
    // Kept per subnet (see validator-feeds): a return to the tab shows the list at once and
    // refreshes it quietly when stale. A pull on the page refreshes it at its source
    // (refreshSubnetLists). The names and logos are the whole chain's directory.
    const apy = useCachedFeed(validatorApyFeed, netuid, fetchLatestValidatorApy);
    const names = useValidatorIdentities([]);
    const validators = useMemo(
        () => (apy.data === null ? [] : buildSubnetValidators(apy.data, names.identities ?? [])),
        [apy.data, names.identities]
    );
    const rows = useMemo(
        () => sortValidatorRows(validatorListRows(validators), sort),
        [validators, sort]
    );
    const loading = awaitsFirstData(apy);
    const error = apy.failed ? 'Could not load validators.' : null;
    const unit = isolateUnit(symbol.trim() || 'α');
    const retry = () => void apy.refresh();

    if (loading) {
        return (
            <View style={s.centerContainer}>
                <LoadingSpinner size={16} />
            </View>
        );
    }

    if (error && validators.length === 0) {
        return <ListErrorState error={error} onRetry={retry} />;
    }

    if (validators.length === 0) {
        return (
            <View style={s.centerContainer}>
                <Icon name="validators" role="mark" color={colors.text.tertiary} />
                <Text style={s.emptyText}>No validators on this subnet</Text>
            </View>
        );
    }

    return (
        <View>
            <View style={s.tableHeader}>
                <ValidatorSortTitles
                    sort={sort}
                    onSort={key => onSort(nextValidatorSort(sort, key))}
                    widths={widths}
                    testIDPrefix="SubnetValidatorsSort"
                />
            </View>

            {rows.map((validator, index) => {
                return (
                    <React.Fragment key={validator.hotkey}>
                        <ValidatorRow
                            hotkey={validator.hotkey}
                            name={validator.name}
                            named={validator.named}
                            logoUrl={validator.logoUrl}
                            apy={validator.apy}
                            stake={`${formatCompactNumber(validator.stake)} ${unit}`}
                            widths={widths}
                            onPress={() => void copyValue(validator.hotkey)}
                            pressHint={COPY_ADDRESS_HINT}
                            testID={`SubnetValidatorRow-${validator.hotkey}`}
                        />
                        {index < rows.length - 1 && <Divider />}
                    </React.Fragment>
                );
            })}

            {/* A failed refresh leaves the validators shown, and says so. */}
            {error && <ListErrorState error={error} onRetry={retry} retrying={apy.loading} />}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        centerContainer: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
            gap: spacing.sm,
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        // The titles carry their own touch-target height.
        tableHeader: {
            flexDirection: 'row',
            alignItems: 'center',
        },
    })
);
