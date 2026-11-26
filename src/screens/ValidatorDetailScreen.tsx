import { openLink } from '@/src/lib/open-link';
import { logChainFailure } from '@/src/lib/subtensor-ws-client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { IdentityHeader } from '@/src/components/ui/IdentityHeader';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { SUBNET_LOGO_DIMENSIONS } from '@/src/components/SubnetLogo';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { truncateAddress } from '@/src/lib/address-format';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { AmountText } from '@/src/components/ui/AmountText';
import { Divider } from '@/src/components/ui/Divider';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { ValidatorLogo } from '@/src/components/ui/ValidatorLogo';
import { useRootValidators } from '@/src/backendless/useRootValidators';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { formatCompactTaoUsdPresentation } from '@/src/lib/currency-preference';
import { positionLabel } from '@/src/lib/position-label';
import { NO_FIGURE } from '@/src/lib/format-utils';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { BasketCard } from '@/src/components/BasketCard';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { validatorDisplayName } from '@/src/lib/swap/validators';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import type { HotkeyAlphaRow } from '@/src/lib/my-validators';
import { useSubnetList } from '@/src/backendless/useSubnetList';
import { useToast } from '@/src/contexts/ToastContext';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { formatCompactNumber } from '@/src/lib/format-utils';
import { normalizeValidatorWebsite, openValidatorWebsite } from '@/src/lib/validator-website';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    borderRadius,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    listRowHeight,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const BACK_HIT_SLOP = {
    top: spacing.sm,
    bottom: spacing.sm,
    left: spacing.base,
    right: spacing.base,
} as const;

interface SubnetStakeRow {
    netuid: number;
    subnetName: string;
    /** The subnet's own token sign; alpha amounts are never shown bare. */
    symbol: string;
    stake: number;
}

export function ValidatorDetailScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'ValidatorDetail'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'ValidatorDetail'>>();
    const { hotkey, name: fallbackName } = route.params;
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { showToast } = useToast();
    const subnets = useSubnetList();
    const { getDelegateTake, getHotkeyAlphaByNetuid } = useSubtensor();
    const s = styles(colors, layout);

    const [take, setTake] = useState<number | null>(null);
    // This validator's alpha per subnet, read from the chain itself: the backend's
    // stake table only knows validators with an identity, the chain knows them all —
    // two round trips about this one hotkey instead of the whole table.
    const [chainStakes, setChainStakes] = useState<readonly HotkeyAlphaRow[] | null>(null);
    const [chainStakesFailed, setChainStakesFailed] = useState(false);
    const [chainStakesNonce, setChainStakesNonce] = useState(0);
    // Refresh the basket when returning from its buy page.
    const [basketReads, setBasketReads] = useState(0);
    useFocusEffect(
        useCallback(() => {
            setBasketReads(count => count + 1);
        }, [])
    );

    // Root tells what the validator is and what it pays; the chain tells where else
    // it holds alpha. Each read kept and refreshed on its own.
    const root = useRootValidators();
    // The same names the list reads — from the backend, or from the chain without one.
    const names = useValidatorIdentities([hotkey]);
    const { isUsdMode } = useUsdToggle();
    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxNumber, meta: fiat } = useFiatCurrency();

    const validator = useMemo(
        () => root.validators.find(entry => entry.hotkey === hotkey) ?? null,
        [root.validators, hotkey]
    );
    const identity = useMemo(
        () => (names.identities ?? []).find(entry => entry.hotkey === hotkey) ?? null,
        [names.identities, hotkey]
    );
    // Root lives among the stats above; the list below is the other subnets.
    const stakes = useMemo(
        () => (chainStakes ?? []).filter(row => row.netuid !== 0),
        [chainStakes]
    );

    // Take (commission) comes from chain state — one cheap storage read, loaded
    // independently so a slow chain connection never blocks the REST content.
    useEffect(() => {
        let active = true;
        void (async () => {
            try {
                const value = await getDelegateTake(hotkey);
                if (active) setTake(value);
            } catch (err) {
                logChainFailure('Error loading delegate take:', err);
            }
        })();
        return () => {
            active = false;
        };
    }, [getDelegateTake, hotkey]);

    useEffect(() => {
        let active = true;
        setChainStakes(null);
        setChainStakesFailed(false);
        void (async () => {
            try {
                const rows = await getHotkeyAlphaByNetuid(hotkey);
                if (!active) return;
                setChainStakes(rows);
            } catch (err) {
                logChainFailure('Error loading validator subnet stakes:', err);
                if (active) setChainStakesFailed(true);
            }
        })();
        return () => {
            active = false;
        };
    }, [getHotkeyAlphaByNetuid, hotkey, chainStakesNonce]);

    // Named by this network's own subnet list: the screener on Finney, the chain elsewhere.
    const subnetNameByNetuid = useMemo(
        () => new Map(subnets.map(subnet => [subnet.netuid, subnet.subnetName])),
        [subnets]
    );

    const subnetSymbolByNetuid = useMemo(
        () => new Map(subnets.map(subnet => [subnet.netuid, subnet.tokenSymbol])),
        [subnets]
    );

    // By subnet, not by size: an alpha of one subnet and an alpha of another are different
    // tokens, so ordering them against each other would compare nothing.
    const subnetRows = useMemo<SubnetStakeRow[]>(
        () =>
            stakes
                .map(row => ({
                    netuid: row.netuid,
                    subnetName: subnetNameByNetuid.get(row.netuid) ?? `Subnet ${row.netuid}`,
                    symbol: positionLabel(row.netuid, {
                        subnetName: subnetNameByNetuid.get(row.netuid),
                        tokenSymbol: subnetSymbolByNetuid.get(row.netuid),
                    }).symbol,
                    // Display only: the exact figure stays rao in the row above.
                    stake: Number(BigInt(row.stakeAlphaRao)) / 1e9,
                }))
                .sort((a, b) => a.netuid - b.netuid),
        [stakes, subnetNameByNetuid, subnetSymbolByNetuid]
    );

    const displayName =
        validatorDisplayName(hotkey, identity?.name || fallbackName || '') ||
        truncateAddress(hotkey);

    // The page waits only while it has nothing at all, and asks to try again only when
    // both halves are empty and their reads failed. One half missing is a dash, not a wall.
    const stakesLoading = chainStakes === null && !chainStakesFailed;
    const pageLoading = root.loading && stakesLoading;
    const pageFailed = root.failed && chainStakes === null && chainStakesFailed;
    /** The chain has not answered for this validator yet. */
    const subnetsPending = stakesLoading && subnetRows.length === 0;
    // The section recovers on its own: Root may be fine while this one read
    // failed, and the full-page retry only exists when Root failed too.
    const subnetsFailed = chainStakesFailed && subnetRows.length === 0;
    // The group keeps its caption through a failed read; what went wrong is said under it.
    const subnetSectionTitle =
        subnetsPending || subnetsFailed ? 'Subnet stake' : `Subnets · ${subnetRows.length}`;
    const website = normalizeValidatorWebsite(identity?.website);

    const copyHotkey = async () => {
        await Clipboard.setStringAsync(hotkey);
        showToast('Hotkey copied', { type: 'success' });
    };

    const openWebsite = async () => {
        if (!website) return;
        try {
            await openValidatorWebsite(website, {
                canOpenURL: url => Linking.canOpenURL(url),
                openURL: url => openLink(url, colors),
            });
        } catch (err) {
            console.error('Failed to open validator website:', err);
        }
    };

    // Four figures about Root, where this validator's TAO stake lives. vTrust is not
    // among them: the backend reports a constant 0 for Root, which would read as a score.
    const stats: Array<{
        label: string;
        value: string;
        /** No figure to show: it is written as a dash, and never dressed as a figure. */
        missing?: boolean;
        accent?: boolean;
        help?: HelpTopicId;
    }> = [
        {
            label: 'Root APY',
            value: validator?.apy != null ? `${validator.apy.toFixed(2)}%` : NO_FIGURE,
            missing: validator?.apy == null,
            accent: true,
            help: root.apyHelp,
        },
        {
            label: 'Take',
            value: take !== null ? `${take.toFixed(2)}%` : NO_FIGURE,
            missing: take === null,
        },
        {
            label: 'Root stake',
            value:
                validator === null
                    ? NO_FIGURE
                    : formatCompactTaoUsdPresentation({
                          taoAmount: validator.stakeTao,
                          taoUsdPrice,
                          isUsdMode,
                          fiat,
                          fxNumber,
                      }),
            missing: validator === null,
        },
        {
            label: 'Dividends',
            value:
                validator?.dividendsPerDay != null
                    ? `${formatCompactNumber(validator.dividendsPerDay)} τ`
                    : NO_FIGURE,
            missing: validator?.dividendsPerDay == null,
            help: root.dividendsHelp,
        },
    ];

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            {/* Everything above the subnet list is pinned; only the list scrolls */}
            <View style={s.container}>
                <View style={s.header}>
                    <IdentityHeader
                        onBack={() => navigation.goBack()}
                        mark={
                            <ValidatorLogo
                                hotkey={hotkey}
                                url={identity?.image}
                                size={SUBNET_LOGO_DIMENSIONS.md.width}
                            />
                        }
                        title={displayName}
                        titleTestID="ValidatorDetailTitle"
                        subtitle={truncateAddress(hotkey)}
                        subtitleAction={{
                            icon: 'copy',
                            onPress: () => void copyHotkey(),
                            accessibilityLabel: 'Copy hotkey',
                            testID: 'ValidatorDetailHotkey',
                        }}
                    />
                </View>

                <View style={s.body}>
                    {pageLoading ? (
                        <LoadingState status="loading" loadingLabel="Loading validator..." />
                    ) : pageFailed ? (
                        <LoadingState
                            status="failed"
                            failedLabel="Could not load this validator."
                            onRetry={() => {
                                void root.refresh();
                                setChainStakesNonce(nonce => nonce + 1);
                            }}
                        />
                    ) : (
                        <>
                            <View style={s.pinnedSection}>
                                {identity?.description ? (
                                    <Text style={s.description}>{identity.description}</Text>
                                ) : null}

                                {website ? (
                                    <TouchableOpacity
                                        style={s.websiteRow}
                                        onPress={() => void openWebsite()}
                                        accessibilityRole="link"
                                        accessibilityLabel="Open validator website"
                                        testID="ValidatorDetailWebsite"
                                    >
                                        <Icon
                                            name="website"
                                            role="inline"
                                            color={colors.accent.primary}
                                        />
                                        <Text style={s.websiteText} numberOfLines={1}>
                                            {website.replace(/^https?:\/\//, '')}
                                        </Text>
                                    </TouchableOpacity>
                                ) : null}

                                <View style={s.statsGrid} testID="ValidatorDetailStats">
                                    {stats.map(stat => (
                                        <View key={stat.label} style={s.statCell}>
                                            <View style={s.statLabelRow}>
                                                <Text style={s.statLabel}>{stat.label}</Text>
                                                {stat.help && <HelpHint topic={stat.help} />}
                                            </View>
                                            <AmountText
                                                style={[
                                                    s.statValue,
                                                    stat.accent &&
                                                        !stat.missing &&
                                                        s.statValueAccent,
                                                    stat.missing && s.statValueNoFigure,
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {stat.value}
                                            </AmountText>
                                        </View>
                                    ))}
                                </View>

                                {/* The chain says whether this validator has a basket to buy into. */}
                                <BasketCard
                                    hotkey={hotkey}
                                    refreshToken={basketReads}
                                    onBuy={() =>
                                        navigation.navigate('BasketBuy', {
                                            hotkey,
                                            validatorName: displayName,
                                        })
                                    }
                                />

                                <GroupTitle
                                    title={subnetSectionTitle}
                                    trailing={
                                        subnetsFailed && (
                                            <TouchableOpacity
                                                onPress={() =>
                                                    setChainStakesNonce(nonce => nonce + 1)
                                                }
                                                accessibilityRole="button"
                                                accessibilityLabel="Retry loading subnet stake"
                                                hitSlop={BACK_HIT_SLOP}
                                                testID="ValidatorSubnetsRetry"
                                            >
                                                <Text style={s.sectionRetry}>Retry</Text>
                                            </TouchableOpacity>
                                        )
                                    }
                                />
                                {subnetsFailed && (
                                    <Text style={s.sectionFailed}>
                                        Could not load subnet stake.
                                    </Text>
                                )}
                            </View>

                            {/* The table is the page's slowest read, so its rows fill in under
                             * a heading that is already there. */}
                            {subnetsPending && (
                                <View style={s.subnetList}>
                                    {Array.from({ length: 4 }).map((_, index) => (
                                        <React.Fragment key={index}>
                                            {index > 0 && <Divider />}
                                            <View style={s.subnetRow}>
                                                <SkeletonBox
                                                    width={24}
                                                    height={24}
                                                    borderRadius={borderRadius.full}
                                                />
                                                <View style={s.subnetNameColumn}>
                                                    <SkeletonBox
                                                        width={'50%'}
                                                        height={typography.fontSize.base}
                                                    />
                                                </View>
                                                <SkeletonBox
                                                    width={72}
                                                    height={typography.fontSize.base}
                                                />
                                            </View>
                                        </React.Fragment>
                                    ))}
                                </View>
                            )}

                            {!subnetsPending && (
                                <FlatList
                                    data={subnetRows}
                                    keyExtractor={row => String(row.netuid)}
                                    showsVerticalScrollIndicator={false}
                                    style={s.subnetList}
                                    contentContainerStyle={s.subnetListContent}
                                    ItemSeparatorComponent={Divider}
                                    renderItem={({ item: row }) => (
                                        <View
                                            style={s.subnetRow}
                                            testID={`ValidatorSubnet-${row.netuid}`}
                                        >
                                            <SubnetLogo netuid={row.netuid} size="md" />
                                            <View style={s.subnetNameColumn}>
                                                <Text style={s.subnetName} numberOfLines={1}>
                                                    {row.subnetName}
                                                </Text>
                                                <Text style={s.subnetNetuid}>SN {row.netuid}</Text>
                                            </View>
                                            <AmountText style={s.subnetStake} numberOfLines={1}>
                                                {`${formatCompactNumber(row.stake)} ${row.symbol}`}
                                            </AmountText>
                                        </View>
                                    )}
                                />
                            )}
                        </>
                    )}
                </View>
            </View>
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        body: { flex: 1 },
        container: {
            flex: 1,
        },
        pinnedSection: {
            gap: spacing.base,
            paddingBottom: spacing.sm,
        },
        subnetListContent: {
            paddingBottom: spacing.xl,
        },
        // The header row's own air: as the screen title's above it, and the gap the
        // address line kept from the content below.
        header: {
            paddingTop: spacing.sm,
            paddingBottom: spacing.base,
        },
        section: {
            gap: spacing.base,
        },
        description: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        websiteRow: {
            flexDirection: 'row',
            alignItems: 'center',
            alignSelf: 'flex-start',
            gap: spacing.sm,
        },
        websiteText: {
            ...textStyles(colors).body,
            color: colors.accent.primary,
        },
        statsGrid: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: spacing.md,
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            paddingVertical: spacing.sm,
        },
        statCell: {
            flexBasis: '45%',
            flexGrow: 1,
            gap: spacing.xs,
            paddingHorizontal: spacing.base,
        },
        statLabelRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        statLabel: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        statValue: {
            ...amountFigures,
            fontSize: typography.fontSize.md,
            color: colors.text.primary,
        },
        statValueAccent: {
            fontFamily: typography.fontFamily.semiBold,
            color: colors.status.success,
        },
        /**
         * A dash is not a figure, so it is not dressed as one — accent or plain, a value the
         * screen does not have reads in the colour the theme keeps for placeholders.
         */
        statValueNoFigure: {
            color: colors.text.secondary,
        },
        sectionRetry: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        sectionFailed: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        subnetList: {
            flex: 1,
        },
        subnetRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            paddingVertical: spacing.sm,
            minHeight: listRowHeight,
        },
        subnetNameColumn: {
            flex: 1,
            gap: spacing.xs,
        },
        subnetName: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
        subnetNetuid: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        subnetStake: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.body,
            color: colors.text.primary,
            // A subnet's sign is often a right-to-left glyph; the figure keeps its order.
            writingDirection: 'ltr',
        },
    })
);
