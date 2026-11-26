import React, { useEffect, useState } from 'react';
import { Divider } from '@/src/components/ui/Divider';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import { PositionHistoryChart } from '@/src/components/PositionHistoryChart';
import { HistoricalStakeCache } from '@/src/lib/historical-stake-cache';
import { useWallet } from '@/src/hooks/useWallet';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { useLockSnapshot } from '@/src/hooks/useLockSnapshot';
import { subnetHeldParts } from '@/src/lib/stake-locks';
import { formatRaoFixedUp } from '@/src/lib/swap/amount';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { BalanceSkeleton } from '@/src/components/ui/SkeletonBox';
import { fiatPerTaoNumber } from '@/src/lib/currency-preference';
import { positionSheetAmounts, positionSheetFigures } from '@/src/lib/position-sheet-values';
import { selectAssetDetail } from '@/src/lib/lite-asset-detail';
import { useMinStakeRao } from '@/src/hooks/useMinStakeRao';
import { loadValidatorIdentityNames } from '@/src/backendless/identities';
import { truncateAddress } from '@/src/lib/address-format';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    networkCacheKey,
} from '@/src/lib/network-cache-scope';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { TRADE_ACTION_LABELS, type TradeDirection } from '@/src/lib/swap/sides';
import type { HoldingSubnet } from '@/src/lib/holdings-valuation';
import {
    amountFigures,
    type ColorPalette,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { offers } from '@/src/backendless/features';
import { Icon } from '@/src/components/icons';

/** No names yet: rows fall back to their hotkeys. */
const NO_NAMES: ReadonlyMap<string, string> = new Map();

interface PositionSheetProps {
    visible: boolean;
    onClose: () => void;
    /** Fires after the sheet is gone — the safe moment to open the swap. */
    onCloseComplete: () => void;
    netuid: number;
    subnetName: string;
    /** TAO rao per whole alpha: the very spot the list values with. */
    priceRao: bigint | undefined;
    /** The holding exactly as the list's row values it; null when there is none. */
    holding: HoldingSubnet | null;
    /** The subnet's own token glyph (α, β, γ…), exactly as the Assets row prints it. */
    unitSymbol: string;
    canTrade: boolean;
    onTrade: (netuid: number, direction: TradeDirection) => void;
    /** Set when the subnet page has the data to open; the header then links to it. */
    onOpenSubnet?: () => void;
    /** Opens this subnet's lock on Locked stake; the Locked row links only where a lock stands. */
    onOpenLock?: () => void;
}

/**
 * The one position sheet. A position is two questions — who holds it, and how it
 * moved — and both are answered here for everyone: knowing which validators carry
 * a stake is how it is managed at all, not an advanced flourish. Everything but the
 * validator names comes straight from the chain, so the sheet survives without the
 * backend; names fall back to hotkeys.
 */
export function PositionSheet({
    visible,
    onClose,
    onCloseComplete,
    netuid,
    subnetName,
    priceRao,
    holding,
    unitSymbol,
    canTrade,
    onTrade,
    onOpenSubnet,
    onOpenLock,
}: PositionSheetProps) {
    const { colors } = useTheme();
    const { address } = useWallet();
    const lockFeed = useLockSnapshot(address ?? null);
    const held = subnetHeldParts(lockFeed.data, netuid);
    const heldRao = held.heldRao;
    // A lock to open: read from the same snapshot Locked stake lists, so the row links only
    // where that page will find it. Collateral alone has nothing to open.
    const lockLink =
        onOpenLock !== undefined &&
        lockFeed.data !== null &&
        lockFeed.data.kind === 'data' &&
        lockFeed.data.locks.some(lock => lock.netuid === netuid)
            ? onOpenLock
            : undefined;
    const heldLabel = held.label;
    const heldTopic = held.topic;
    // Rounded up — a blocked amount never reads smaller than it is.
    const heldFigure = formatRaoFixedUp(heldRao, 4);
    const portfolio = usePortfolio();
    const { capabilities, generation } = useNetwork();
    const minStakeRao = useMinStakeRao();
    const { taoUsdPrice, readyGeneration, errorGeneration } = useTaoUsdPrice();
    const { fxRatio: fx, fxNumber, meta: fiat } = useFiatCurrency();
    const s = styles(colors);

    const [tab, setTab] = useState<'positions' | 'chart'>('chart');
    // The names with the network they were read on: another network's are never shown,
    // not even for the moment before this one's arrive.
    const [read, setRead] = useState<{ scope: string; names: ReadonlyMap<string, string> }>({
        scope: '',
        names: new Map(),
    });
    // The loader's own cache key, read at render: a network switch changes it, so the
    // effect below reads this network's names, and the old ones stop being shown at once.
    const identityScopeKey = networkCacheKey(
        captureNetworkCacheScope(),
        'validator-identities',
        'v1'
    );

    // The validators this holding stakes to: their names, from the backend or the chain.
    const positionHotkeys = (holding?.positions ?? []).map(position => position.hotkey);
    const positionHotkeysKey = [...new Set(positionHotkeys)].sort().join(',');
    useEffect(() => {
        if (!visible) return;
        let active = true;
        const scope = captureNetworkCacheScope();
        loadValidatorIdentityNames(positionHotkeysKey === '' ? [] : positionHotkeysKey.split(','))
            .then(loaded => {
                if (active && isNetworkCacheScopeActive(scope)) {
                    setRead({ scope: identityScopeKey, names: loaded });
                }
            })
            .catch(() => {
                // Names are decoration; the hotkeys below already identify every row.
            });
        return () => {
            active = false;
        };
    }, [visible, identityScopeKey, positionHotkeysKey]);

    const detail = selectAssetDetail({
        positions: holding?.positions ?? [],
        netuid,
        nameByHotkey: read.scope === identityScopeKey ? read.names : NO_NAMES,
        minStakeRao,
    });
    const amounts = positionSheetAmounts({
        netuid,
        holding,
        priceRao,
        taoUsdPrice,
        fx,
        fiat,
    });
    const unit = detail.isRoot ? 'τ' : unitSymbol;
    // Three answers, never a fake zero: still loading (skeleton), known (value),
    // unknowable right now (an em dash, the same one the holdings table shows).
    const figures = positionSheetFigures({
        portfolioLoading: portfolio.isLoading,
        totalAlphaRao: holding?.alphaRao ?? 0n,
        isRoot: detail.isRoot,
        priceRao,
        networkHasUsd: offers(capabilities, 'usd'),
        usdSettled: readyGeneration === generation || errorGeneration === generation,
        usdUsable: fiatPerTaoNumber(taoUsdPrice, fxNumber) !== null,
    });
    const unavailable = (
        <Text style={s.valueText} accessibilityLabel="Not available">
            —
        </Text>
    );

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onCloseComplete={onCloseComplete}
            title="Position"
            header={
                <>
                    {/* The subject, then the three figures the sheet leads with — flat, as every
                     * details block is (2026-10-27). */}
                    <View style={s.summary}>
                        {/* The subject leads as a row, so the chevron sits where a row's
                         * chevron belongs — at the row's end, not in the sheet's corner,
                         * which the ✕ owns. */}
                        <TouchableOpacity
                            testID="open-subnet-button"
                            style={s.subjectRow}
                            onPress={onOpenSubnet}
                            disabled={!onOpenSubnet}
                            accessibilityRole="button"
                            accessibilityLabel={`Open ${subnetName}`}
                        >
                            <SubnetLogo netuid={netuid} size="lg" />
                            <View style={s.subjectText}>
                                <Text style={s.subjectName}>{subnetName}</Text>
                                <Text style={s.subnetTag}>SN {netuid}</Text>
                            </View>
                            {onOpenSubnet && (
                                <Icon name="open" role="control" color={colors.text.tertiary} />
                            )}
                        </TouchableOpacity>
                        <Divider />
                        <View>
                            <View style={s.valueRow}>
                                <Text style={s.valueLabel}>Stake</Text>
                                {figures.stake === 'loading' ? (
                                    <BalanceSkeleton />
                                ) : (
                                    <Text style={s.valueText}>
                                        {amounts.stake}
                                        <Text style={s.valueUnit}> {unit}</Text>
                                    </Text>
                                )}
                            </View>
                            <View style={s.valueRow}>
                                <Text style={s.valueLabel}>TAO Value</Text>
                                {figures.tao === 'loading' ? (
                                    <BalanceSkeleton />
                                ) : figures.tao === 'value' ? (
                                    <Text style={s.valueText}>
                                        {amounts.tao}
                                        <Text style={s.valueUnit}> τ</Text>
                                    </Text>
                                ) : (
                                    unavailable
                                )}
                            </View>
                            {figures.usd !== 'hidden' && (
                                <View style={s.valueRow}>
                                    <Text style={s.valueLabel}>
                                        {fiat.code.toUpperCase()} Value
                                    </Text>
                                    {figures.usd === 'loading' ? (
                                        <BalanceSkeleton />
                                    ) : figures.usd === 'value' ? (
                                        <Text style={s.valueText}>{amounts.usd}</Text>
                                    ) : (
                                        unavailable
                                    )}
                                </View>
                            )}
                            {/* Held by a conviction lock or miner collateral: still owned,
                             * still earning, but it cannot leave this subnet. The label names
                             * the cause the position actually has, and the hint explains that
                             * cause. Rounded up — a blocked amount never reads smaller than
                             * it is. */}
                            {heldRao > 0n && (
                                <View style={s.valueRow} testID="position-locked-row">
                                    <View style={s.lockedLabelGroup}>
                                        <Text style={s.valueLabel}>{heldLabel}</Text>
                                        <HelpHint topic={heldTopic} quiet />
                                    </View>
                                    {/* The figure is the link where a lock stands: no button
                                     * inside a button, so the (?) keeps its own (DetailsRow). */}
                                    <TouchableOpacity
                                        style={[s.lockedValueGroup, lockLink && s.lockedValueLink]}
                                        onPress={lockLink}
                                        disabled={!lockLink}
                                        activeOpacity={lockLink ? undefined : 1}
                                        accessibilityRole={lockLink ? 'button' : 'text'}
                                        accessibilityLabel={`${heldLabel}, ${heldFigure} ${unit}`}
                                        accessibilityHint={lockLink ? 'Opens the lock' : undefined}
                                        testID="position-locked-link"
                                    >
                                        <Text style={s.valueText}>
                                            {heldFigure}
                                            <Text style={s.valueUnit}> {unit}</Text>
                                        </Text>
                                        {lockLink && (
                                            <Icon
                                                name="open"
                                                role="control"
                                                color={colors.text.tertiary}
                                            />
                                        )}
                                    </TouchableOpacity>
                                </View>
                            )}
                        </View>
                    </View>

                    {/* The split the position knows two ways: who holds it, and how it moved. */}
                    <SegmentedControl<'positions' | 'chart'>
                        tabs={[
                            { label: 'Chart', value: 'chart' },
                            { label: 'Validators', value: 'positions' },
                        ]}
                        activeValue={tab}
                        onValueChange={setTab}
                    />

                    {/* Pinned with the rest: the columns stay named while the rows scroll. */}
                    {tab === 'positions' && (
                        <View style={s.columnHeader}>
                            <Text style={s.columnTitle}>Validator</Text>
                            <Text style={s.columnTitle}>Stake</Text>
                        </View>
                    )}
                </>
            }
            footer={
                canTrade ? (
                    <View style={s.tradeRow}>
                        <AppButton
                            testID="lite-asset-buy-button"
                            label={TRADE_ACTION_LABELS.buy}
                            variant="buy"
                            style={s.tradeAction}
                            accessibilityLabel={`${TRADE_ACTION_LABELS.buy} ${subnetName}`}
                            onPress={() => onTrade(netuid, 'buy')}
                        />
                        <AppButton
                            testID="lite-asset-sell-button"
                            label={TRADE_ACTION_LABELS.sell}
                            variant="sell"
                            style={s.tradeAction}
                            accessibilityLabel={`${TRADE_ACTION_LABELS.sell} ${subnetName}`}
                            onPress={() => onTrade(netuid, 'sell')}
                        />
                    </View>
                ) : undefined
            }
        >
            {tab === 'chart' ? (
                <PositionHistoryChart
                    historicalData={HistoricalStakeCache.getByNetuid(address ?? '', netuid)}
                    currentStakeText={amounts.stake}
                    currentTaoText={amounts.tao}
                    currentUsdText={figures.usd === 'value' ? amounts.usd : null}
                    usdAvailable={figures.usd === 'value'}
                    valuationAvailable={figures.valuationAvailable}
                    stakeUnit={unit}
                    isRoot={detail.isRoot}
                    fiat={fiat}
                    fxNumber={fxNumber}
                />
            ) : (
                <View>
                    {detail.validators.map((validator, index) => (
                        <React.Fragment key={validator.hotkey}>
                            {index > 0 && <Divider />}
                            {/* Flush: its mark and its figures stand on the edges of the content
                             * above. */}
                            <AccountListRow
                                flush="both"
                                address={validator.hotkey}
                                label={validator.name || truncateAddress(validator.hotkey)}
                                // An unnamed validator is its short hotkey already: said once.
                                {...(validator.name === '' ? { caption: null } : {})}
                                trailing={
                                    <View style={s.validatorValues}>
                                        <AmountText style={s.validatorAmount}>
                                            {formatRaoFixedDown(validator.alphaRao, 4)} {unit}
                                        </AmountText>
                                        {!detail.isRoot && (
                                            <AmountText style={s.validatorTao}>
                                                {/* Without a price the value is unknown, not
                                                zero; the header above says the same. */}
                                                {validator.taoValueRao !== null
                                                    ? `${formatRaoFixedDown(validator.taoValueRao, 4)} τ`
                                                    : '—'}
                                            </AmountText>
                                        )}
                                    </View>
                                }
                            />
                        </React.Fragment>
                    ))}
                </View>
            )}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        tradeRow: {
            flexDirection: 'row',
            gap: spacing.sm,
        },
        tradeAction: {
            flex: 1,
        },
        subjectRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        subjectText: {
            flex: 1,
            gap: spacing.xs,
        },
        subjectName: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
        },
        subnetTag: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        // The subject, a line, the figures: spaced as a details sheet's blocks are.
        summary: {
            gap: spacing.base,
            marginBottom: spacing.lg,
        },
        // A details row's rhythm (`DetailsRow`).
        valueRow: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingVertical: spacing.xs,
        },
        valueLabel: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        lockedLabelGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        lockedValueGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        // The link reaches a finger's height; the figure and its chevron stay together.
        lockedValueLink: { minHeight: componentSizes.touchTarget },
        valueText: {
            ...textStyles(colors).body,
            ...amountFigures,
            color: colors.text.primary,
            // Some subnet glyphs are RTL script (SN62's ز): pin the line's direction so
            // the unit stays after the number instead of jumping to its left.
            writingDirection: 'ltr',
        },
        /* Onest outside its regular cut fakes the Greek — α reads as a plain "a". The
         * amount face carries the real glyphs, so units always wear it. */
        valueUnit: {
            fontFamily: typography.fontFamily.symbol,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
        },
        /* On the content's edges, as the rows under it are. */
        columnHeader: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: spacing.lg,
        },
        columnTitle: {
            ...textStyles(colors).overline,
            color: colors.text.tertiary,
        },
        validatorValues: {
            alignItems: 'flex-end',
            gap: spacing.xs,
        },
        validatorAmount: {
            ...amountFigures,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
            writingDirection: 'ltr',
        },
        validatorTao: {
            ...textStyles(colors).caption,
            ...amountFigures,
            color: colors.text.secondary,
        },
    })
);
