/**
 * Everything about a swap that has a sensible default — what is behind the gear.
 *
 * Each control is hidden rather than disabled when the route cannot honour it — a partial
 * fill on Root, or a limit price on a call that carries none, are not choices being
 * withheld, they are choices that do not exist. Which controls exist at all is the control
 * level's call (`swapGearControls`): Simple leaves the price guard to the user, Advanced
 * every control the route honours.
 *
 * MEV Shield's switch and relay live here as well as in Settings — in Advanced, control of
 * the trade belongs in the trade. Both write one stored preference, and the mode a trade
 * will actually execute under is stated right below the switch and again in the review.
 */
import { fiatMeta } from '@/src/lib/fiat-currencies';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { SliderControl } from '@/src/components/ui/SliderControl';
import { ChoiceToggleRow, ToggleRow } from '@/src/components/ui/ToggleRow';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import type { StoredWallet } from '@/src/types/wallet';
import { TaoAppRelayAvatar } from '@/src/components/RelayAccountList';
import { RELAY_TOGGLE_LABEL } from '@/src/lib/swap/mev-selection';
import type { SwapGearControls } from '@/src/lib/swap/level-policy';
import { formatSwapAmount } from '@/src/lib/swap/amount';
import {
    deviationPercentToRate,
    MIN_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
    SLIPPAGE_DECIMALS,
    SLIPPAGE_PRESETS,
    type LimitPriceDescriptor,
} from '@/src/lib/swap/slippage';
import {
    amountFigures,
    figureMinimumFontScale,
    type ColorPalette,
    spacing,
    textStyles,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface SwapAdvancedPanelProps {
    /** The app-wide money presentation; always present even when this route has no knobs. */
    usdMode: boolean;
    usdAvailable: boolean;
    /** The fiat the toggle offers beside TAO, named by its code. */
    fiatCode: string;
    onUsdModeChange: (value: boolean) => void;
    /** How far the price may move against the trade, in percent. */
    slippage: number;
    onSlippageChange: (percent: number) => void;
    descriptor: LimitPriceDescriptor;
    /**
     * The limit price this trade is signed with at a given slippage, as the review writes
     * it — or null while no amount has been priced. Without it the figure is the guard of
     * a trade too small to move the pool: spot, moved by the percentage.
     */
    guardAt?: (percent: number) => string | null;
    /** Which of the controls below this level and route offer. */
    controls: SwapGearControls;

    allowPartial: boolean;
    onAllowPartialChange: (value: boolean) => void;

    useRecommendedValidator: boolean;
    onUseRecommendedValidatorChange: (value: boolean) => void;

    useAllPositions: boolean;
    onUseAllPositionsChange: (value: boolean) => void;

    mevShieldEnabled: boolean;
    onMevShieldChange: (value: boolean) => void;
    /** Whether the encrypted swap goes through a relay, and the switch that decides it. */
    relayEnabled: boolean;
    onRelayChange: (value: boolean) => void;
    /** The relay as chosen: the TAOApp relay, or an account of the user's with its address. */
    relay: {
        label: string;
        address: string;
        caption?: string;
        isTaoApp: boolean;
        /** The account behind a relay of the user's own, for its badge. */
        wallet?: Pick<StoredWallet, 'source' | 'ledger'>;
    };
    onOpenRelay: () => void;
}

export function SwapAdvancedPanel({
    usdMode,
    usdAvailable,
    fiatCode,
    onUsdModeChange,
    slippage,
    onSlippageChange,
    descriptor,
    guardAt,
    controls,
    allowPartial,
    onAllowPartialChange,
    useRecommendedValidator,
    onUseRecommendedValidatorChange,
    useAllPositions,
    onUseAllPositionsChange,
    mevShieldEnabled,
    onMevShieldChange,
    relayEnabled,
    onRelayChange,
    relay,
    onOpenRelay,
}: SwapAdvancedPanelProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const proxyMarks = useProxyMarks();

    const rateKnown = descriptor.currentRate !== null && descriptor.currentRate > 0;

    // While the finger rides the slider the readouts follow it; the setting itself is
    // written once, on release — a live drag must not re-run quotes and fees.
    const [livePercent, setLivePercent] = React.useState<number | null>(null);
    const shownPercent = livePercent ?? slippage;
    const commitPercent = (percent: number) => {
        setLivePercent(null);
        onSlippageChange(percent);
    };

    // The guard price the percentage becomes on the chain, moving with the finger: the
    // signed limit itself once an amount is priced — it corrects for how far the trade
    // moves the pool, so it sits beyond spot by more than the percentage alone.
    const guardFigure =
        guardAt?.(shownPercent) ??
        (rateKnown
            ? formatSwapAmount(
                  deviationPercentToRate(
                      shownPercent,
                      descriptor.currentRate!,
                      descriptor.direction
                  )
              )
            : null);

    return (
        <View style={s.container}>
            {/* A unit is chosen, not switched on — TAO | the fiat, as Settings shows it. */}
            <ChoiceToggleRow<'tao' | 'usd'>
                label="Currency"
                options={[
                    { value: 'tao', label: 'TAO', testID: 'swap-currency-TAO' },
                    {
                        value: 'usd',
                        label: fiatCode.toUpperCase(),
                        accessibilityLabel: fiatMeta(fiatCode).name,
                        testID: 'swap-currency-USD',
                    },
                ]}
                value={usdMode ? 'usd' : 'tao'}
                onValueChange={unit => onUsdModeChange(unit === 'usd')}
                disabled={!usdAvailable}
                testID="swap-usd-toggle"
            />

            {controls.slippage && (
                <View style={s.block}>
                    {/* One lever, two speeds: detents for the quick answers, the track
                     * between them for anything else. The figure on the right is what
                     * the percentage becomes — the guard price itself. */}
                    <View style={s.guardHeader}>
                        <View style={s.guardLabelRow}>
                            <Text style={s.guardLabel}>Price protection</Text>
                            {/* The size every toggle row below gives its hint. */}
                            <HelpHint topic="swap-slippage" />
                        </View>
                        {/* One line, always: the joiners are non-breaking, and a tight
                         * fit shrinks the figure instead of folding the unit onto the
                         * percent in a heap. */}
                        <Text
                            style={s.guardPercent}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={figureMinimumFontScale}
                            testID="swap-slippage-percent"
                        >
                            {guardFigure !== null && (
                                // The unit arrives bidi-fenced from the descriptor; the
                                // joiners are non-breaking so the line never folds.
                                <Text style={s.guardRate}>
                                    {`${guardFigure}\u00A0${descriptor.unitLabel}\u00A0\u00B7\u00A0`}
                                </Text>
                            )}
                            {`${shownPercent}%`}
                        </Text>
                    </View>
                    <SliderControl
                        value={Math.min(
                            MAX_SLIPPAGE_PERCENT,
                            Math.max(MIN_SLIPPAGE_PERCENT, slippage)
                        )}
                        min={MIN_SLIPPAGE_PERCENT}
                        max={MAX_SLIPPAGE_PERCENT}
                        scale="anchored"
                        detents={SLIPPAGE_PRESETS}
                        precision={SLIPPAGE_DECIMALS}
                        formatDetent={percent => `${percent}%`}
                        onSlidingChange={setLivePercent}
                        onCommit={commitPercent}
                        accessibilityLabel="Maximum slippage"
                        accessibilityValueText={`${shownPercent} percent`}
                        testID="swap-slippage-slider"
                    />
                </View>
            )}

            {/* The sale's own choices sit together: what funds it, then where it lands. */}
            {controls.allPositions && (
                <ToggleRow
                    label="Use all positions"
                    value={useAllPositions}
                    onValueChange={onUseAllPositionsChange}
                    help="swap-all-positions"
                    testID="swap-all-positions-toggle"
                />
            )}

            {controls.recommendedValidator && (
                <ToggleRow
                    label="Recommended validator"
                    value={useRecommendedValidator}
                    onValueChange={onUseRecommendedValidatorChange}
                    help="swap-recommended-validator"
                    testID="swap-recommended-validator-toggle"
                />
            )}

            {controls.mevShield && (
                <View style={s.block}>
                    <ToggleRow
                        label="MEV Shield"
                        value={mevShieldEnabled}
                        onValueChange={onMevShieldChange}
                        help="swap-mev-shield"
                        testID="swap-mev-shield-toggle"
                    />
                    {/* The same switch Settings shows: off is a direct send, on hands the
                     * envelope to a relay — and only then is there a relay to choose. */}
                    {mevShieldEnabled && (
                        <ToggleRow
                            label={RELAY_TOGGLE_LABEL}
                            value={relayEnabled}
                            onValueChange={onRelayChange}
                            testID="swap-relay-toggle"
                        />
                    )}
                    {controls.relay && (
                        <AccountListRow
                            address={relay.address}
                            label={relay.label}
                            caption={relay.caption}
                            avatar={relay.isTaoApp ? <TaoAppRelayAvatar /> : undefined}
                            badge={
                                relay.wallet ? (
                                    <AccountBadge
                                        wallet={relay.wallet}
                                        proxyMark={proxyMarks({
                                            ...relay.wallet,
                                            address: relay.address,
                                        })}
                                    />
                                ) : undefined
                            }
                            trailing={
                                <Icon name="open" role="control" color={colors.text.tertiary} />
                            }
                            onPress={onOpenRelay}
                            accessibilityState={{}}
                            testID="swap-relay-account-row"
                        />
                    )}
                </View>
            )}

            {controls.allowPartial && (
                <ToggleRow
                    label="Allow partial fill"
                    value={allowPartial}
                    onValueChange={onAllowPartialChange}
                    help="swap-allow-partial"
                    testID="swap-allow-partial-toggle"
                />
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: {
            gap: spacing.sm,
        },
        block: {
            gap: spacing.sm,
        },
        guardHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
        },
        guardLabelRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            flexShrink: 0,
        },
        /** The same dress every row's name below wears — this is a row, not a caption. */
        guardLabel: {
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        /** The value the slider is setting, live under the finger. */
        guardPercent: {
            ...textStyles(colors).body,
            ...amountFigures,
            color: colors.text.primary,
            writingDirection: 'ltr',
            flexShrink: 1,
            marginLeft: spacing.sm,
        },
        /** The guard price the percentage becomes — context, a step quieter. */
        guardRate: {
            color: colors.text.secondary,
        },
    })
);
