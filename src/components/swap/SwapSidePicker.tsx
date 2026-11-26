/**
 * Choosing what sits on one side of the swap.
 *
 * Available TAO is the first entry and stands apart from the list: it is the free balance,
 * not a subnet, and Root — which is a subnet, and where staked TAO actually lives — is an
 * ordinary row further down. Presenting them as two rows of the same list is how people
 * come to believe they are two names for one balance.
 *
 * A sheet over the form: the search and the sort stay pinned while the list scrolls.
 *
 * The app's one subnet picker: a form that chooses only among subnets (the lock form) opens
 * this same sheet without the free balance and with its own title.
 */
import { groupThousands } from '@/src/lib/group-thousands';
import { DeferredTail, FIRST_SCREEN_ROWS } from '@/src/components/ui/DeferredTail';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import React, { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BottomModal, sheetTitleGap } from '@/src/components/BottomModal';
import { SUBNET_LOGO_DIMENSIONS, SubnetLogo } from '@/src/components/SubnetLogo';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useSubnetWatchlist } from '@/src/hooks/useSubnetWatchlist';
import { searchSubnets } from '@/src/lib/subnet-search';
import { formatRaoDown } from '@/src/lib/swap/amount';
import { FREE_TAO_LABEL, FREE_TAO_SIDE, netuidSide } from '@/src/lib/swap/sides';
import { isTaoSide } from '@/src/lib/swap/tao-worth';
import type { SwapSide } from '@/src/lib/swap/types';
import type { SubnetTradeItem } from '@/src/lib/subnet-trade';
import {
    alpha,
    amountFigures,
    componentSizes,
    type ColorPalette,
    listRowHeight,
    type ModeLayout,
    spacing,
    textStyles,
    useTheme,
} from '@/src/theme';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import { Icon } from '@/src/components/icons';
import { StatusBadge, type BadgeVariant } from '@/src/components/ui/StatusBadge';

/** Below this much alpha in the pool, a trade of any size moves the price hard. */
const LOW_LIQUIDITY_ALPHA_IN_THRESHOLD = 100;

// Holdings is not a sort: what the account holds always comes first.
type SortMode = 'netuid' | 'price';

const SORT_CHIPS: { mode: SortMode; label: string; testID: string }[] = [
    { mode: 'netuid', label: 'SN#', testID: 'swap-picker-sort-netuid' },
    { mode: 'price', label: 'Price', testID: 'swap-picker-sort-price' },
];

function subnetDisplayName(subnet: SubnetTradeItem): string {
    return subnet.subnetName || `Subnet ${subnet.netuid}`;
}

interface SwapSidePickerProps {
    visible: boolean;
    onClose: () => void;
    /** The sheet's title; a swap's side is a token. */
    title?: string;
    subnets: SubnetTradeItem[];
    /** Null while nothing is chosen yet. */
    selected: SwapSide | null;
    /** A subnet this side cannot take here: picked, it would make a pair not on offer. */
    hiddenNetuid?: number | null;
    /**
     * Held amounts in rao: the picker shows them, rounded down, and never computes on floats.
     * Null: no free balance row — a form that picks among subnets only.
     */
    freeTaoRao: bigint | null;
    getStakeRaoForNetuid: (netuid: number) => bigint;
    /** The line under a holding: its worth in the page's money (see holdingWorthText). */
    holdingWorth: (side: SwapSide, rao: bigint) => string | null;
    /** The trade's own spot for a subnet — TAO rao per whole alpha — or undefined. */
    priceRaoFor: (netuid: number) => bigint | undefined;
    onSelect: (side: SwapSide) => void;
    /**
     * A form that does not trade (the lock form): a subnet's state in place of its price, and
     * no price sort. Null for a subnet with nothing to say.
     */
    statusFor?: (netuid: number) => { label: string; variant: BadgeVariant } | null;
    /** The sort and the favourites filter; off for a short list of the account's own subnets. */
    filters?: boolean;
}

export function SwapSidePicker({
    visible,
    onClose,
    title = 'Select token',
    subnets,
    selected,
    hiddenNetuid = null,
    freeTaoRao,
    getStakeRaoForNetuid,
    holdingWorth,
    priceRaoFor,
    onSelect,
    statusFor,
    filters = true,
}: SwapSidePickerProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    const [search, setSearch] = useState('');
    const freeTaoWorth =
        freeTaoRao !== null && freeTaoRao > 0n ? holdingWorth(FREE_TAO_SIDE, freeTaoRao) : null;
    const [sortMode, setSortMode] = useState<SortMode>('netuid');
    const [descending, setDescending] = useState(false);
    // The stars set on the Subnets page, read from the same store they are written to.
    const [favoritesOnly, setFavoritesOnly] = useState(false);
    const { watchlist } = useSubnetWatchlist({
        alertOnLoadError: false,
    });

    // Each opening starts from the whole list; the sort, a preference, is kept.
    useEffect(() => {
        if (visible) setSearch('');
    }, [visible]);

    const filtered = useMemo(
        () =>
            searchSubnets(
                subnets.filter(
                    subnet =>
                        subnet.netuid !== hiddenNetuid &&
                        (!favoritesOnly || watchlist.includes(subnet.netuid))
                ),
                search
            ),
        [subnets, search, hiddenNetuid, favoritesOnly, watchlist]
    );

    // The holdings, asked for once per subnet: the callback walks the positions on
    // every call, and the sort below would otherwise walk them n·log n times.
    const stakeByNetuid = useMemo(() => {
        const stakes = new Map<number, bigint>();
        for (const subnet of subnets)
            stakes.set(subnet.netuid, getStakeRaoForNetuid(subnet.netuid));
        return stakes;
    }, [subnets, getStakeRaoForNetuid]);

    const sorted = useMemo(() => {
        const within = (a: SubnetTradeItem, b: SubnetTradeItem) => {
            const direction = descending ? -1 : 1;
            if (sortMode === 'netuid') return (a.netuid - b.netuid) * direction;
            // By the price the column shows — the trade's own spot.
            const pa = priceRaoFor(a.netuid) ?? 0n;
            const pb = priceRaoFor(b.netuid) ?? 0n;
            const byPrice = pa === pb ? 0 : pa < pb ? -1 : 1;
            return byPrice * direction || a.netuid - b.netuid;
        };

        // What the account already holds comes first, whichever sort is chosen. The list
        // runs to a hundred subnets; the handful with a position are the ones being
        // looked for, and they should never be buried among the rest.
        return [...filtered].sort((a, b) => {
            const held =
                Number((stakeByNetuid.get(b.netuid) ?? 0n) > 0n) -
                Number((stakeByNetuid.get(a.netuid) ?? 0n) > 0n);
            return held !== 0 ? held : within(a, b);
        });
    }, [filtered, sortMode, descending, stakeByNetuid, priceRaoFor]);

    // The active chip turns the order over; another chip starts on its natural one —
    // subnets from the first, prices from the dearest.
    const onSortPress = useCallback(
        (mode: SortMode) => {
            if (mode === sortMode) {
                setDescending(current => !current);
                return;
            }
            setSortMode(mode);
            setDescending(mode === 'price');
        },
        [sortMode]
    );

    const header = (
        <View style={s.sortRow}>
            {/* The sort is a selection, so it IS the selection control — the same
             * SegmentedControl every exclusive choice wears, not a lookalike. A tap
             * on the chosen one turns its order over; its caret rides the label. */}
            <View style={s.sortControl}>
                <SegmentedControl<SortMode>
                    tabs={SORT_CHIPS.map(chip => ({
                        label: chip.label,
                        ...(sortMode === chip.mode
                            ? {
                                  trailingIcon: descending ? 'sorted-down' : 'sorted-up',
                                  accessibilityLabel: `${chip.label}, sorted ${descending ? 'descending' : 'ascending'}`,
                              }
                            : {}),
                        value: chip.mode,
                        testID: chip.testID,
                    }))}
                    activeValue={sortMode}
                    onValueChange={onSortPress}
                    role="radio"
                />
            </View>
            {/* A filter, not a sort: an on/off of its own, in the same dress —
             * lit, it wears the selection's accent fill. */}
            <TouchableOpacity
                style={[s.favoritesChip, favoritesOnly && s.favoritesChipActive]}
                onPress={() => setFavoritesOnly(on => !on)}
                accessibilityRole="button"
                accessibilityLabel="Favorites only"
                accessibilityState={{ selected: favoritesOnly }}
                testID="swap-picker-filter-favorites"
            >
                <Icon
                    name="favorite"
                    role="inline"
                    selected={favoritesOnly}
                    color={favoritesOnly ? colors.background.primary : colors.text.secondary}
                />
                <Text style={[s.favoritesText, favoritesOnly && s.favoritesTextActive]}>
                    Favorites
                </Text>
            </TouchableOpacity>
        </View>
    );

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            title={title}
            // The app's one search: folded into a loupe beside the ✕.
            titleSearch={{
                query: search,
                onQueryChange: setSearch,
                placeholder: 'Search subnets',
                loupeLabel: 'Search subnets',
                loupeTestID: 'swap-picker-search',
                fieldTestID: 'swap-picker-search-field',
                clearTestID: 'swap-picker-search-close',
            }}
            {...(filters ? { header, headerGap: sheetTitleGap } : {})}
            keyboardAvoiding
        >
            {/* Pinned, never filtered. It is not one of the subnets being searched — it is
             * the balance the whole form spends from, so no search may hide it. */}
            {freeTaoRao !== null && (
                <TouchableOpacity
                    style={[s.row, selected?.kind === 'freeTao' && s.rowSelected]}
                    onPress={() => onSelect(FREE_TAO_SIDE)}
                    accessibilityRole="button"
                    testID="swap-picker-row-free-tao"
                >
                    <View style={s.taoMark}>
                        <Text style={s.taoMarkText}>τ</Text>
                    </View>
                    <View style={s.rowBody}>
                        <Text style={s.rowTitle}>{FREE_TAO_LABEL}</Text>
                        <Text style={s.rowSubtitle}>Free balance</Text>
                    </View>
                    <View style={s.priceCell} />
                    <View style={s.holdingCell}>
                        {freeTaoRao > 0n && (
                            <>
                                <AmountText
                                    style={s.rowAmount}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                >
                                    {formatRaoDown(freeTaoRao)} {TAO_SYMBOL}
                                </AmountText>
                                {freeTaoWorth !== null && (
                                    <AmountText
                                        style={s.rowHolding}
                                        numberOfLines={1}
                                        adjustsFontSizeToFit
                                    >
                                        {freeTaoWorth}
                                    </AmountText>
                                )}
                            </>
                        )}
                    </View>
                </TouchableOpacity>
            )}

            {sorted.slice(0, FIRST_SCREEN_ROWS).map((subnet, at) => renderRow(subnet, at))}
            {/* Below the fold, once the sheet settles: their mount never delays its slide. */}
            {sorted.length > FIRST_SCREEN_ROWS && (
                <DeferredTail>
                    {sorted
                        .slice(FIRST_SCREEN_ROWS)
                        .map((subnet, at) => renderRow(subnet, FIRST_SCREEN_ROWS + at))}
                </DeferredTail>
            )}

            {sorted.length === 0 && (
                <Text style={s.empty}>
                    {favoritesOnly && watchlist.length === 0
                        ? 'No favorites yet. Star subnets on the Subnets page.'
                        : 'No subnets found'}
                </Text>
            )}
        </BottomModal>
    );

    function renderRow(subnet: SubnetTradeItem, at: number) {
        const isSelected = selected?.kind === 'netuid' && selected.netuid === subnet.netuid;
        const holding = stakeByNetuid.get(subnet.netuid) ?? 0n;
        const worth = holding > 0n ? holdingWorth(netuidSide(subnet.netuid), holding) : null;
        const priceRao = priceRaoFor(subnet.netuid);
        const status = statusFor?.(subnet.netuid) ?? null;
        const lowLiquidity =
            subnet.netuid !== 0 &&
            (!Number.isFinite(subnet.alphaLiquidity) ||
                subnet.alphaLiquidity < LOW_LIQUIDITY_ALPHA_IN_THRESHOLD);

        return (
            <Fragment key={subnet.netuid}>
                {/* Ends where a selected row's rounded fill straightens, as in the account lists.
                    A line between rows: none over the first when no free balance stands above. */}
                {(freeTaoRao !== null || at > 0) && <AccountListDivider />}
                <TouchableOpacity
                    style={[s.row, isSelected && s.rowSelected]}
                    onPress={() => onSelect(netuidSide(subnet.netuid))}
                    accessibilityRole="button"
                    testID={
                        lowLiquidity
                            ? `swap-picker-row-low-liq-${subnet.netuid}`
                            : `swap-picker-row-${subnet.netuid}`
                    }
                >
                    <SubnetLogo netuid={subnet.netuid} size="md" />
                    <View style={s.rowBody}>
                        <Text style={s.rowTitle} numberOfLines={1}>
                            {subnetDisplayName(subnet)}
                        </Text>
                        <Text style={s.rowSubtitle} numberOfLines={1}>
                            SN {subnet.netuid}
                            {lowLiquidity ? ' · low liquidity' : ''}
                        </Text>
                    </View>
                    {statusFor ? (
                        // Where the form does not trade, the subnet's state stands where its
                        // price would.
                        // The price's own column, right-aligned: the rows stay lined up.
                        <View style={s.statusCell}>
                            {status !== null && (
                                <StatusBadge label={status.label} variant={status.variant} />
                            )}
                        </View>
                    ) : (
                        /* The trade's own spot — what the quote and the details price against:
                         * τ per token, four places. */
                        <AmountText style={[s.priceCell, s.rowPrice]} numberOfLines={1}>
                            {priceRao !== undefined && priceRao > 0n
                                ? `${groupThousands((Number(priceRao) / 1e9).toFixed(4))} τ`
                                : '—'}
                        </AmountText>
                    )}
                    {/* What the account holds here, and what it is worth at this
                     * subnet's own rate. A holding of nothing is not information,
                     * so the column stays blank on rows with no position. */}
                    <View style={s.holdingCell}>
                        {holding > 0n && (
                            <>
                                <AmountText
                                    style={s.rowAmount}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                >
                                    {/* Root's stake is τ itself, as its price beside it says. */}
                                    {formatRaoDown(holding)}{' '}
                                    {isTaoSide(netuidSide(subnet.netuid))
                                        ? TAO_SYMBOL
                                        : subnet.tokenSymbol}
                                </AmountText>
                                <AmountText
                                    style={s.rowHolding}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                >
                                    {worth}
                                </AmountText>
                            </>
                        )}
                    </View>
                </TouchableOpacity>
            </Fragment>
        );
    }
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The first row under the filters holds its words `spacing.md` inside its own top; the
        // same air over the filters, so they sit midway between the title and the list.
        sortRow: {
            flexDirection: 'row',
            alignItems: 'stretch',
            gap: spacing.sm,
            marginTop: spacing.md,
        },
        sortControl: {
            flex: 1,
        },
        // The toggle beside the segments, cut to their cloth: same inset, same
        // corner, same tertiary ground, the selection's accent fill when lit.
        favoritesChip: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        favoritesChipActive: {
            backgroundColor: colors.accent.primary,
        },
        favoritesText: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
        },
        favoritesTextActive: {
            color: colors.background.primary,
        },
        // The account row's geometry (`AccountListRow`): the inset inside, so the selection
        // fill stays within the page gutter.
        row: {
            paddingHorizontal: spacing.md,
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingVertical: spacing.sm,

            borderRadius: layout.radius.control,
        },
        rowSelected: {
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        priceCell: {
            width: componentSizes.pickerColumns.price,
        },
        // A badge is wider than a price: its own column, never cut by a larger text size.
        statusCell: {
            minWidth: componentSizes.pickerColumns.status,
            alignItems: 'flex-end',
        },
        holdingCell: {
            width: componentSizes.pickerColumns.holding,
            alignItems: 'flex-end',
            gap: spacing.xxs,
        },
        rowBody: {
            flex: 1,
            gap: spacing.xxs,
        },
        taoMark: {
            width: SUBNET_LOGO_DIMENSIONS.md.width,
            height: SUBNET_LOGO_DIMENSIONS.md.height,
            borderRadius: layout.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.accent.primary + alpha.soft,
        },
        taoMarkText: {
            ...textStyles(colors).body,
            color: colors.accent.primary,
        },
        rowTitle: {
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        rowSubtitle: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        rowPrice: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.secondary,
            textAlign: 'right',
            writingDirection: 'ltr',
        },
        // A subnet's symbol can be an RTL character — ی, for one — and bidi reordering
        // then renders it before the figure. Same fix as the Wallet asset rows.
        rowAmount: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.primary,
            writingDirection: 'ltr',
        },
        rowHolding: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.tertiary,
            writingDirection: 'ltr',
        },
        empty: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
            paddingVertical: spacing.xl,
        },
    })
);
