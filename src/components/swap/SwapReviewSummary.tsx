/**
 * What will be signed, read from the frozen snapshot and from nothing else.
 *
 * Every figure here comes off the snapshot rather than live state, so the numbers cannot
 * drift between being read and being signed. When the snapshot is refrozen under the
 * panel — a moved quote, a changed fee — the rows that changed flash, so the update is
 * seen rather than silently swapped in.
 *
 * Laid out by `SwapDetailsBlocks`, as the live sheet is: each side's block — what changes
 * hands (the receive side an estimate, since the chain guards a price, not an amount), how
 * far its pool moves, its price — then the guard, the fees and the delivery. Every money
 * figure is in τ, worked out exactly from rao; `full` (Advanced) adds the validators the
 * stake leaves and lands on, which there are choices.
 */
import { groupThousands } from '@/src/lib/group-thousands';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutAnimation, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { SwapDetailsBlocks } from '@/src/components/swap/SwapDetailsBlocks';
import { buildSwapExecution } from '@/src/lib/swap/execution';
import { feeBreakdownValue } from '@/src/lib/fee-breakdown';
import { swapCostRows, type SwapCostRow, type SwapFeePayerNames } from '@/src/lib/swap/fee-costs';
import type { SwapMevMode } from '@/src/lib/swap/mev-mode';
import { raoToExactTaoString, raoToTaoString } from '@/src/lib/swap/amount';
import type { Ratio } from '@/src/lib/swap/rational';
import { isTaoSide, taoRateAt, taoWorthText } from '@/src/lib/swap/tao-worth';
import { helpTopic } from '@/src/lib/help-topics';
import { protectionRows } from '@/src/lib/swap/limit-price';
import { priceImpactRows } from '@/src/lib/swap/price-impact';
import { buildQuotePlan } from '@/src/lib/swap/quote-plan';
import { getSwapRouteCapabilities } from '@/src/lib/swap/route';
import type { SwapSide, SwapSnapshot } from '@/src/lib/swap/types';
import { stackFontScale } from '@/src/theme';
import { useFontScale } from '@/src/hooks/useFontScale';

export type SwapReviewVariant = 'compact' | 'full';

interface SwapReviewSummaryProps {
    snapshot: SwapSnapshot;
    /** Each side's name, as the pair over the sheet reads it. */
    sourceName: string;
    destName: string;
    sourceUnit: string;
    destUnit: string;
    variant?: SwapReviewVariant;
    /** How the accounts paying the fee are named; the figures come off the snapshot. */
    payerNames: SwapFeePayerNames;
    /** The network's validator identity names, shared with the live sheet. */
    validatorNames: Map<string, string>;
    /**
     * Signed through a route: its plan's fees and the way it goes stand for the
     * snapshot's own, which were priced for the account signing for itself.
     */
    routed?: {
        readonly feeRows: readonly SwapCostRow[];
        /** Null while its plan is read: then nothing of the snapshot's own is shown. */
        readonly feeTotalRao: bigint | null;
        readonly mevMode: SwapMevMode | null;
        /** Without fees: whether its plan is still read, or the route refused it. */
        readonly loading?: boolean;
    } | null;
}

/** A short background flash when the value changes under an already-visible panel. */
function useFlashOnChange(value: string): Animated.Value {
    const anim = useRef(new Animated.Value(0)).current;
    const prev = useRef<string | null>(null);
    useEffect(() => {
        if (prev.current !== null && prev.current !== value) {
            anim.setValue(1);
            Animated.timing(anim, { toValue: 0, duration: 900, useNativeDriver: false }).start();
        }
        prev.current = value;
    }, [value, anim]);
    return anim;
}

export function SwapReviewSummary({
    snapshot,
    sourceName,
    destName,
    sourceUnit,
    destUnit,
    variant = 'full',
    payerNames,
    validatorNames,
    routed = null,
}: SwapReviewSummaryProps) {
    const full = variant === 'full';
    // At large text each row stacks: the label above, the figure below at full width.
    const stacked = useFontScale() >= stackFontScale;
    // The review leads with what is being agreed to; the fee's parts and the routing
    // unfold on request, same gesture as the live sheet's.
    const [expanded, setExpanded] = useState(false);
    const reducedMotion = useReducedMotion();
    const toggleExpanded = () => {
        if (!reducedMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setExpanded(current => !current);
    };

    const overshoot = snapshot.actualTotalRao > snapshot.amountRao;
    // Read off the frozen route like every other figure here — the same builders the live
    // sheet uses, so the two cannot name or group a figure differently.
    const impactRows = useMemo(
        () =>
            priceImpactRows({
                plan: buildQuotePlan(snapshot.route),
                source: snapshot.sourceImpact,
                dest: snapshot.destImpact,
                settled: true,
            }),
        [snapshot]
    );
    const guardRows = useMemo(
        () =>
            protectionRows({
                priceProtection: getSwapRouteCapabilities(snapshot.route).priceProtection,
                slippagePercent: snapshot.slippagePercent,
                limitPriceRao: snapshot.limitPriceRao,
                unit: snapshot.limitPriceUnit,
                settled: true,
            }),
        [snapshot]
    );
    const execution = useMemo(
        () =>
            buildSwapExecution({
                batchEntries: snapshot.batchEntries,
                destHotkey: snapshot.destHotkey,
                allowPartial: snapshot.allowPartial,
                mevMode: routed?.mevMode ?? snapshot.mevMode,
                relayAccountName: payerNames.relayAccount,
                names: validatorNames,
            }),
        [snapshot, routed?.mevMode, payerNames.relayAccount, validatorNames]
    );

    // In τ, from rao, at the spot the trade froze with — a later tick moves no figure here. A τ
    // side is the amount itself (down), an alpha side its worth at that spot, an estimate
    // (nearest); in the side's own token where no spot was read (or an older journal's).
    const sourceTaoRate = taoRateAt(snapshot.source, snapshot.sourcePriceRao);
    const destTaoRate = taoRateAt(snapshot.dest, snapshot.destPriceRao);
    const sideValue = (rao: bigint, side: SwapSide, rate: Ratio | null, unit: string) =>
        rate
            ? taoWorthText(rao, rate, isTaoSide(side) ? 'down' : 'nearest')
            : `${groupThousands(raoToTaoString(rao, 6))} ${unit}`;
    const payValue = sideValue(snapshot.actualTotalRao, snapshot.source, sourceTaoRate, sourceUnit);
    const fullExitHelp = useMemo(
        () =>
            overshoot
                ? {
                      ...helpTopic('swap-full-exit'),
                      rows: [
                          {
                              label: 'Requested',
                              value: `${groupThousands(raoToExactTaoString(snapshot.amountRao))} ${sourceUnit}`,
                          },
                          {
                              label: 'Selling',
                              value: `${groupThousands(raoToExactTaoString(snapshot.actualTotalRao))} ${sourceUnit}`,
                          },
                      ],
                  }
                : undefined,
        [overshoot, snapshot.amountRao, snapshot.actualTotalRao, sourceUnit]
    );
    const receiveValue =
        snapshot.outputRao === null
            ? '—'
            : sideValue(snapshot.outputRao, snapshot.dest, destTaoRate, destUnit);
    // The prices as the live sheet showed them when the trade froze — recorded strings,
    // so a review reopened later still states what was reviewed, not what spot does now.
    const priceRows = snapshot.priceRows ?? [];
    // The flash marks a refrozen trade, not a moved spot: it follows the frozen rao alone.
    const payFlash = useFlashOnChange(String(snapshot.actualTotalRao));
    // Derived alongside the figures above, so it moves with a refreeze the same way.
    const priceFlash = useFlashOnChange(priceRows.map(row => row.value).join('|'));
    const receiveFlash = useFlashOnChange(String(snapshot.outputRao));

    // The fee as it was frozen with the trade: the total, its parts, and who pays
    // each — spelled out in the card, since this sheet is exactly the place for it.
    // What carries the trade is the "How it's sent" group's story, not repeated here.
    const totalFeeRao = routed ? routed.feeTotalRao : snapshot.feeRao;
    const nativeFeeValue = feeBreakdownValue(
        totalFeeRao !== null ? 'ready' : routed?.loading ? 'loading' : 'error',
        totalFeeRao
    );
    const feeFlash = useFlashOnChange(nativeFeeValue);
    const feeRows = useMemo(
        () => (routed ? routed.feeRows : swapCostRows(snapshot.feeComponents, payerNames)),
        [routed, snapshot.feeComponents, payerNames]
    );

    return (
        <View testID="swap-review-summary">
            <SwapDetailsBlocks
                source={{
                    side: snapshot.source,
                    name: sourceName,
                    // A sale that would leave dust takes the whole position: the (?) says why
                    // the figure is more than was asked, with both figures in it.
                    amount: {
                        label: 'You pay',
                        value: payValue,
                        flash: payFlash,
                        ...(fullExitHelp ? { help: fullExitHelp } : {}),
                    },
                }}
                dest={{
                    side: snapshot.dest,
                    name: destName,
                    amount: {
                        label: 'You receive (estimated)',
                        value: receiveValue,
                        flash: receiveFlash,
                    },
                }}
                impact={impactRows}
                prices={priceRows}
                priceFlash={priceFlash}
                protection={guardRows}
                costs={feeRows}
                totalFees={nativeFeeValue}
                feeFlash={feeFlash}
                execution={execution}
                sourceTaoRate={sourceTaoRate}
                sourceUnit={sourceUnit}
                showValidators={full}
                mevHelp={routed ? 'swap-route-mev' : full ? undefined : 'swap-mev-in-settings'}
                expanded={expanded}
                onToggle={toggleExpanded}
                stacked={stacked}
                idPrefix="swap-review"
            />
        </View>
    );
}
