/**
 * Portfolio: the portfolio across every account shown in it, each valued exactly as the
 * wallet values its own (the accounts overview), and their sum. Tapping an account makes it
 * the active one and returns to the Wallet tab. The sum and the line under it stay pinned
 * while the accounts scroll; dust accounts wait under one folded row at the bottom of the list,
 * and are in the sum all the same.
 */
import { useMemo, useState } from 'react';
import { useChainLoadingLabel } from '@/src/hooks/useChainLoadingLabel';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountBadge, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AmountText } from '@/src/components/ui/AmountText';
import { AppButton } from '@/src/components/ui/AppButton';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { HeroBalance } from '@/src/components/ui/HeroBalance';
import { CurrencyToggleButton } from '@/src/components/ui/CurrencyToggleButton';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { BalanceSkeleton } from '@/src/components/ui/SkeletonBox';
import { useAccountsOverview, type OverviewAccount } from '@/src/contexts/AccountsOverviewContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { useAsAccount } from '@/src/hooks/useAsAccount';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { truncateAddress } from '@/src/lib/address-format';
import { effectiveUsdMode } from '@/src/lib/currency-preference';
import { offers } from '@/src/backendless/features';
import { usdPerTao } from '@/src/lib/swap/usd-mode';
import { accountMetricFigures, walletBalanceReadings } from '@/src/lib/wallet/holding-figures';
import { portfolioPageReady } from '@/src/lib/accounts-overview';
import { portfolioListItems } from '@/src/lib/portfolio-dust';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    figureFitProps,
    rowTrailingShare,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export function PortfolioScreen() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const proxyMarks = useProxyMarks();
    const { capabilities } = useNetwork();
    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxRatio: fx, meta: fiat } = useFiatCurrency();
    const { isUsdMode: usdModePreference, setUsdMode } = useUsdToggle();
    const isUsdMode = effectiveUsdMode(usdModePreference, offers(capabilities, 'usd'));
    const { accounts, total, minStakeRao, retry } = useAccountsOverview({
        enabled: useIsFocused(),
    });
    // Folded whenever the page opens: a look at the dust is for this visit only.
    const [dustOpen, setDustOpen] = useState(false);
    const listItems = useMemo(
        () => portfolioListItems(accounts, minStakeRao, dustOpen),
        [accounts, minStakeRao, dustOpen]
    );
    const toggleCurrency = offers(capabilities, 'usd')
        ? () => void setUsdMode(!isUsdMode)
        : undefined;
    const [pending, setPending] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const asAccount = useAsAccount(setError);

    const taoUsdRate = useMemo(() => usdPerTao(taoUsdPrice, fx), [taoUsdPrice, fx]);
    const readings = walletBalanceReadings({
        totalRao: total.kind === 'ready' ? total.totalRao : null,
        knownRao: total.kind === 'ready' ? total.knownRao : 0n,
        snapshotCurrent: total.kind === 'ready',
        moment: null,
        taoUsdRate,
        isUsd: isUsdMode,
        fiat,
    });

    const select = async (account: OverviewAccount) => {
        setPending(account.wallet.id);
        setError(null);
        try {
            // Only after the switch succeeded: a failure stays here and says so on its line.
            await asAccount(account.wallet.id, () =>
                navigation.popTo('Main', { screen: 'Wallet' })
            );
        } finally {
            setPending(null);
        }
    };

    const header =
        accounts.length === 0 ? null : (
            <View style={s.totalCard}>
                {total.kind === 'loading' ? (
                    <BalanceSkeleton />
                ) : (
                    <HeroBalance
                        parts={readings.headline}
                        isUsd={isUsdMode}
                        onToggleCurrency={toggleCurrency}
                        testID="portfolio-total"
                    />
                )}
                {total.kind === 'ready' && (
                    <View style={s.secondRow}>
                        <Text style={s.secondary}>{readings.second}</Text>
                        {readings.unpriced && <HelpHint topic="portfolio-known" />}
                    </View>
                )}
                {error && <InlineNotice tone="error" text={error} />}
            </View>
        );
    const pageReady = portfolioPageReady(accounts.map(item => item.row));
    const coldLoadingLabel = useChainLoadingLabel('Loading accounts…');

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Portfolio"
                testID="PortfolioTitle"
                onBack={() => navigation.goBack()}
                actions={
                    toggleCurrency && (
                        <CurrencyToggleButton
                            isUsd={isUsdMode}
                            fiat={fiat}
                            onPress={toggleCurrency}
                            testID="portfolio-currency-toggle"
                        />
                    )
                }
            />
            {!pageReady ? (
                <LoadingState status="loading" loadingLabel={coldLoadingLabel} />
            ) : (
                <>
                    {header && <View style={s.listHeader}>{header}</View>}
                    <FlatList
                        data={listItems}
                        keyExtractor={entry =>
                            entry.kind === 'account' ? entry.account.wallet.id : 'dust-group'
                        }
                        contentContainerStyle={s.list}
                        ItemSeparatorComponent={AccountListDivider}
                        ListEmptyComponent={
                            <Text style={s.empty}>Every account is hidden from the portfolio.</Text>
                        }
                        renderItem={({ item: entry }) => {
                            if (entry.kind === 'dust-group') {
                                return (
                                    <AccountListRow
                                        label={`Dust accounts (${entry.count})`}
                                        caption={null}
                                        avatar={<AccountListMark glyph="more" />}
                                        onPress={() => setDustOpen(open => !open)}
                                        accessibilityLabel={`Dust accounts, ${entry.count}`}
                                        accessibilityState={{ expanded: dustOpen }}
                                        testID="portfolio-dust-group"
                                        trailing={
                                            <Icon
                                                name={dustOpen ? 'collapse' : 'expand'}
                                                role="control"
                                                color={colors.text.tertiary}
                                            />
                                        }
                                    />
                                );
                            }
                            const item = entry.account;
                            const disabled = pending !== null;
                            const figures = accountMetricFigures(
                                item.row,
                                taoUsdRate,
                                isUsdMode,
                                fiat
                            );
                            return (
                                <View style={s.rowBlock}>
                                    <AccountListRow
                                        address={item.wallet.address}
                                        label={item.wallet.label}
                                        caption={truncateAddress(item.wallet.address)}
                                        badge={
                                            <AccountBadge
                                                wallet={item.wallet}
                                                proxyMark={proxyMarks(item.wallet)}
                                            />
                                        }
                                        // No fill for the active account: the portfolio is the
                                        // sum of every account, none stands above the others.
                                        disabled={disabled}
                                        onPress={() => void select(item)}
                                        accessibilityLabel={[
                                            item.wallet.label,
                                            accountBadgeSpeech({
                                                wallet: item.wallet,
                                                form: 'icon',
                                                proxyMark: proxyMarks(item.wallet),
                                            }),
                                            figures
                                                ? `balance ${figures.balance}, stake ${figures.stake}`
                                                : item.row.kind === 'failed'
                                                  ? 'Not read'
                                                  : 'Loading',
                                        ]
                                            .filter(Boolean)
                                            .join(', ')}
                                        accessibilityState={{ selected: item.isActive, disabled }}
                                        testID={'portfolio-row-' + item.wallet.address}
                                        trailing={
                                            figures !== null ? (
                                                // Two lines, as the browser extension shows an
                                                // account: its free balance, and its stake.
                                                <View style={s.valueSlot}>
                                                    <View style={s.figureLine}>
                                                        <Text style={s.figureLabel}>Balance</Text>
                                                        <AmountText
                                                            style={s.value}
                                                            {...figureFitProps}
                                                        >
                                                            {figures.balance}
                                                        </AmountText>
                                                    </View>
                                                    <View style={s.figureLine}>
                                                        <Text style={s.figureLabel}>Stake</Text>
                                                        <AmountText
                                                            style={s.value}
                                                            {...figureFitProps}
                                                        >
                                                            {figures.stake}
                                                        </AmountText>
                                                    </View>
                                                </View>
                                            ) : item.row.kind === 'loading' ? (
                                                <BalanceSkeleton />
                                            ) : null
                                        }
                                    />
                                    {/* Outside the row's own tap target, so it is a control of its own. */}
                                    {item.row.kind === 'failed' && (
                                        <AppButton
                                            variant="neutral"
                                            label="Retry"
                                            onPress={() => retry(item.wallet.address)}
                                            accessibilityLabel={
                                                'Retry reading ' + item.wallet.label
                                            }
                                            testID={'portfolio-retry-' + item.wallet.address}
                                        />
                                    )}
                                </View>
                            );
                        }}
                    />
                </>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        list: {
            paddingBottom: layout.sectionGap,
        },
        listHeader: { marginBottom: layout.titleGap },
        // Lined up with the rows' icons below it. No top padding: the header's inset is the
        // gap above the total, and the pinned block's own margin the one gap below it.
        totalCard: {
            gap: spacing.xs,
            paddingHorizontal: spacing.md,
        },
        secondRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        secondary: { ...textStyles(colors).caption, color: colors.text.secondary },
        empty: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
            paddingVertical: layout.sectionGap,
        },
        rowBlock: { gap: spacing.sm },
        // A figure too wide for its slot shrinks (figureFitProps); it never pushes the name out.
        valueSlot: {
            flexShrink: 1,
            maxWidth: rowTrailingShare.figures,
            alignItems: 'flex-end',
            gap: spacing.xs,
        },
        figureLine: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs },
        figureLabel: { ...textStyles(colors).label, color: colors.text.tertiary },
        value: { ...textStyles(colors).body, ...amountFigures, color: colors.text.primary },
    })
);
