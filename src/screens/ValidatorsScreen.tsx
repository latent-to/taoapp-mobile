import React, { useMemo, useState } from 'react';
import { Divider } from '@/src/components/ui/Divider';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { ActionSearchHeader } from '@/src/components/ui/ActionSearchHeader';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import {
    GroundFill,
    StickyGround,
    useStickyGroundY,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import {
    ValidatorRow,
    ValidatorSortTitles,
    useValidatorColumnWidths,
} from '@/src/components/ui/ValidatorRow';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { useRootValidators } from '@/src/backendless/useRootValidators';
import { formatCompactTaoUsdPresentation } from '@/src/lib/currency-preference';
import { useEstimatedRootApy } from '@/src/backendless/useEstimatedRootApy';
import { NO_FIGURE } from '@/src/lib/format-utils';
import { matchesQuery } from '@/src/lib/text-search';
import {
    DEFAULT_VALIDATOR_SORT,
    nextValidatorSort,
    sortValidatorRows,
    validatorListRows,
    type ValidatorSort,
    type ValidatorSortKey,
} from '@/src/lib/validator-lists';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** Rows rendered initially and appended per scroll-to-end. */
export const VALIDATORS_PAGE_SIZE = 30;

export function ValidatorsScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'Validators'>>();
    const { colors } = useTheme();
    // The ground under the pinned column header, which rests at the top of the list.
    const validatorsGround = useStickyGroundY();
    const s = styles(colors);
    const widths = useValidatorColumnWidths();

    // Root's own validators: the 64 hotkeys registered on netuid 0, with what they hold
    // there and what they pay. Kept by the feeds, so a second visit opens on them.
    const { validators, loading, failed, refresh } = useRootValidators();
    // Null while the figure is still on its way; once the read has settled without one —
    // or the network has none — the card says so instead of shimmering.
    const estimatedRootApy = useEstimatedRootApy();
    const { isUsdMode } = useUsdToggle();
    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxNumber, meta: fiat } = useFiatCurrency();

    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<ValidatorSort>(DEFAULT_VALIDATOR_SORT);
    const [visibleCount, setVisibleCount] = useState(VALIDATORS_PAGE_SIZE);

    const allRows = useMemo(() => {
        const built = validatorListRows(
            validators.map(validator => ({ ...validator, stake: validator.stakeTao }))
        );
        const filtered = built.filter(row => matchesQuery(query, row.name, row.hotkey));
        return sortValidatorRows(filtered, sort);
    }, [validators, query, sort]);

    // Only a window of rows is mounted; scrolling near the end extends it.
    const visibleRows = useMemo(() => allRows.slice(0, visibleCount), [allRows, visibleCount]);
    const hasMore = visibleCount < allRows.length;

    const handleEndReached = () => {
        if (hasMore) {
            setVisibleCount(current => Math.min(current + VALIDATORS_PAGE_SIZE, allRows.length));
        }
    };

    const handleSort = (key: ValidatorSortKey) => {
        setVisibleCount(VALIDATORS_PAGE_SIZE);
        setSort(current => nextValidatorSort(current, key));
    };

    const handleQueryChange = (text: string) => {
        setVisibleCount(VALIDATORS_PAGE_SIZE);
        setQuery(text);
    };

    const listHeader = (
        // The whole list header pins, at the top of the list: its slice of the wash follows.
        <View style={s.columnHeader}>
            <GroundFill sticky />
            <ValidatorSortTitles
                sort={sort}
                onSort={handleSort}
                widths={widths}
                testIDPrefix="ValidatorsSort"
            />
            <SeparatorLine />
        </View>
    );

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <View style={s.header}>
                <ActionSearchHeader
                    title="Validators"
                    placeholder="Search by name or hotkey..."
                    query={query}
                    onQueryChange={handleQueryChange}
                    actions={[]}
                    onBack={() => navigation.goBack()}
                    searchTestID="ValidatorsSearchInput"
                    clearTestID="ValidatorsClearSearch"
                />

                <View style={s.apyCard} testID="RootApyRow">
                    <View style={s.apyLabelRow}>
                        <Text style={s.apyLabel}>Est. Root APY</Text>
                        <HelpHint topic={estimatedRootApy.help} />
                    </View>
                    {estimatedRootApy.value === null && !estimatedRootApy.settled ? (
                        <SkeletonBox width={64} height={typography.fontSize.xxl} />
                    ) : (
                        <Text style={[s.apyValue, estimatedRootApy.value === null && s.noFigure]}>
                            {estimatedRootApy.value !== null
                                ? `${estimatedRootApy.value.toFixed(2)}%`
                                : NO_FIGURE}
                        </Text>
                    )}
                </View>
            </View>

            {/* Nothing kept yet: the page waits. A kept list stays on screen while it
             * refreshes, and only an empty one that failed asks to try again. */}
            {loading ? (
                <LoadingState status="loading" loadingLabel="Loading validators..." />
            ) : failed ? (
                <LoadingState
                    status="failed"
                    failedLabel="Could not load validators."
                    onRetry={() => void refresh()}
                />
            ) : (
                <StickyGround source={validatorsGround.source}>
                    <Animated.FlatList
                        ref={validatorsGround.listRef}
                        onScroll={validatorsGround.onScroll}
                        StickyHeaderComponent={StickyGroundHeader}
                        onLayout={validatorsGround.onListLayout}
                        scrollEventThrottle={scrollEventThrottleMs}
                        data={visibleRows}
                        keyExtractor={item => item.hotkey}
                        style={s.list}
                        ListHeaderComponent={listHeader}
                        stickyHeaderIndices={[0]}
                        ItemSeparatorComponent={Divider}
                        onEndReached={handleEndReached}
                        onEndReachedThreshold={0.5}
                        initialNumToRender={15}
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={s.listContent}
                        renderItem={({ item }) => (
                            <ValidatorRow
                                hotkey={item.hotkey}
                                name={item.name}
                                named={item.named}
                                logoUrl={item.logoUrl}
                                apy={item.apy}
                                stake={formatCompactTaoUsdPresentation({
                                    taoAmount: item.stake,
                                    taoUsdPrice,
                                    isUsdMode,
                                    fiat,
                                    fxNumber,
                                })}
                                widths={widths}
                                onPress={() =>
                                    navigation.navigate('ValidatorDetail', {
                                        hotkey: item.hotkey,
                                        name: item.name,
                                    })
                                }
                                pressLabel={`Open ${item.name} details`}
                                testID={`ValidatorRow-${item.hotkey}`}
                            />
                        )}
                        ListEmptyComponent={
                            <View style={s.emptyState}>
                                <Text style={s.emptyText}>No validators found</Text>
                            </View>
                        }
                        ListFooterComponent={
                            hasMore ? (
                                <Text style={s.footerHint}>
                                    {visibleRows.length} of {allRows.length}
                                </Text>
                            ) : undefined
                        }
                    />
                </StickyGround>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        header: {
            paddingBottom: spacing.xs,
        },
        apyCard: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: spacing.xs,
        },
        apyLabelRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        apyLabel: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        apyValue: {
            fontSize: typography.fontSize.xxl,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.status.success,
        },
        list: {
            flex: 1,
        },
        listContent: {
            paddingBottom: spacing.xl,
        },
        columnHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            // The titles carry their own touch-target height; this is the strip the edge
            // line (SeparatorLine) is drawn in.
            paddingBottom: SEPARATOR_WIDTH,
            backgroundColor: colors.background.primary,
        },
        /**
         * No figure is not a good figure. A rate is painted as a yield; the dash that stands
         * in for a missing one takes the colour the theme keeps for placeholders, the way a
         * missing cell reads in the subnets table.
         */
        noFigure: {
            color: colors.text.secondary,
        },
        emptyState: {
            paddingVertical: spacing.xxl,
            alignItems: 'center',
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
        },
        footerHint: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
            paddingVertical: spacing.md,
        },
    })
);
