/**
 * The trade's details: the row under the pair (`TransactionDetailsRow`, Send's too) and the
 * sheet it opens, every figure of the trade on its named line.
 */
import React, { useEffect, useState } from 'react';
import { LayoutAnimation, StyleSheet, Text, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { SwapDetailsBlocks } from '@/src/components/swap/SwapDetailsBlocks';
import type { SwapExecution } from '@/src/lib/swap/execution';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import {
    TransactionDetailsRow,
    TransactionDetailsTitle,
    type DetailsNote,
} from '@/src/components/ui/TransactionDetailsRow';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { feeBreakdownValue, type FeeBreakdownState } from '@/src/lib/fee-breakdown';
import type { Ratio } from '@/src/lib/swap/rational';
import type { SwapCostRow } from '@/src/lib/swap/fee-costs';
import type { ProtectionRow } from '@/src/lib/swap/limit-price';
import type { PriceImpactRow, SwapPriceRow } from '@/src/lib/swap/price-impact';
import type { HelpTopicId } from '@/src/lib/help-topics';
import type { SwapSide } from '@/src/lib/swap/types';
import {
    type ColorPalette,
    type ModeLayout,
    spacing,
    stackFontScale,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useReducedMotion } from 'react-native-reanimated';
import { Icon } from '@/src/components/icons';
import { useFontScale } from '@/src/hooks/useFontScale';

/** A price this trade is figured from is not the pool's, read now. */
const PRICE_NOT_LIVE = { topic: 'swap-price-not-live', spoken: 'price not live' } as const;

/** A sentence the swap's sheet says (`DetailsNote`); a price warning when no tone is given. */
export type SwapWarning = Omit<DetailsNote, 'tone'> & { readonly tone?: DetailsNote['tone'] };

export interface SwapTransactionDetailsProps {
    /**
     * A price this trade is figured from is not the pool's, read now. The closed row wears
     * the (!) too, so the warning is seen by someone who never opens the sheet.
     */
    priceWarning?: boolean;
    /** The pair the sheet is about, drawn at its head so the figures have a face. */
    source: SwapSide;
    dest: SwapSide;
    sourceName: string;
    destName: string;
    state: FeeBreakdownState;
    /** The sum of `costs`, in rao; null while unknown. */
    totalRao: bigint | null;
    costs: readonly SwapCostRow[];
    /** Which validators the stake leaves and lands on, and how it travels. */
    execution: SwapExecution;
    /** τ per source token, for the positions a sale draws from; null where it is not read. */
    sourceTaoRate: Ratio | null;
    /** The source token's own sign, for a position while its price is not read. */
    sourceUnit: string;
    /** Advanced names the validators; Simple's are its policy. */
    showValidators: boolean;
    /** Where the MEV Shield row points for its explanation — Simple sets it in Settings. */
    mevHelp?: HelpTopicId;
    /** Asks for the fee again when it could not be established. */
    onRetry?: () => void;
    /** Each traded token's price in τ — the ecosystem's own quote, never a ratio. */
    prices: readonly SwapPriceRow[];
    /** Price impact per traded pool, already labelled per side. */
    impact: readonly PriceImpactRow[];
    /** The slippage allowed and the limit price it becomes. */
    protection: readonly ProtectionRow[];
    /** The notices the sheet lists — less what a frozen review already says itself. */
    warnings: readonly SwapWarning[];
    /**
     * The frozen trade's own summary. While a review is up its figures are the
     * binding ones, so the sheet shows it instead of the live rows.
     */
    review?: React.ReactNode;
    testID?: string;
    /** The one live control on a held page: a hairline of accent says so. */
    highlighted?: boolean;
    /** True while the page overlay blocks interactions beneath it. */
    blocked?: boolean;
}

export function SwapTransactionDetails({
    priceWarning = false,
    source,
    dest,
    sourceName,
    destName,
    state,
    totalRao,
    prices,
    costs,
    execution,
    sourceTaoRate,
    sourceUnit,
    showValidators,
    mevHelp,
    onRetry,
    impact,
    protection,
    warnings,
    review,
    testID,
    highlighted = false,
    blocked = false,
}: SwapTransactionDetailsProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [open, setOpen] = useState(false);
    // The sheet opens on the decision and unfolds the inventory on request; a fresh
    // open starts folded again — the next look deserves the same order.
    const [expanded, setExpanded] = useState(false);
    const reducedMotion = useReducedMotion();
    // At large type each row stacks, exactly as the frozen review's rows do — one
    // sheet, one behaviour, whichever branch of it is rendering.
    const stacked = useFontScale() >= stackFontScale;
    const toggleExpanded = () => {
        if (!reducedMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setExpanded(current => !current);
    };
    const close = () => {
        setOpen(false);
        setExpanded(false);
    };
    useEffect(() => {
        if (!blocked) return;
        setOpen(false);
        setExpanded(false);
    }, [blocked]);

    // The sheet's own sum line, in τ — the row itself carries no figure.
    const totalFees = feeBreakdownValue(state, totalRao);

    return (
        <>
            <TransactionDetailsRow
                state={state}
                onPress={() => setOpen(true)}
                onRetry={onRetry}
                warning={priceWarning ? PRICE_NOT_LIVE : undefined}
                highlighted={highlighted}
                blocked={blocked}
                hasNote={warnings.some(warning => warning.key === 'slider')}
                testID={testID}
            />

            <BottomModal
                visible={open && !blocked}
                onClose={close}
                title={<TransactionDetailsTitle />}
            >
                {/* What this transaction is, before what it measures: the pair's own
                 * marks and its direction, the way an exchange names a trade. */}
                <View style={s.pair}>
                    <View style={s.pairLogos}>
                        <View style={s.pairLogo}>
                            <SubnetLogo
                                netuid={source.kind === 'netuid' ? source.netuid : 0}
                                size="md"
                            />
                        </View>
                        <Icon name="next" role="control" color={colors.text.tertiary} />
                        <View style={s.pairLogo}>
                            <SubnetLogo
                                netuid={dest.kind === 'netuid' ? dest.netuid : 0}
                                size="md"
                            />
                        </View>
                    </View>
                    <Text style={s.pairLabel}>
                        {sourceName} → {destName}
                    </Text>
                </View>
                {review ?? (
                    <SwapDetailsBlocks
                        source={{ side: source, name: sourceName }}
                        dest={{ side: dest, name: destName }}
                        impact={impact}
                        prices={prices}
                        protection={protection}
                        costs={costs}
                        totalFees={totalFees}
                        execution={execution}
                        sourceTaoRate={sourceTaoRate}
                        sourceUnit={sourceUnit}
                        showValidators={showValidators}
                        mevHelp={mevHelp}
                        expanded={expanded}
                        onToggle={toggleExpanded}
                        stacked={stacked}
                        idPrefix="swap-details"
                    />
                )}
                {warnings.length > 0 && (
                    <View style={s.warnings}>
                        {warnings.map(warning => (
                            <InlineNotice
                                key={warning.key}
                                tone={warning.tone ?? 'warning'}
                                text={warning.text}
                                {...(warning.helpTopic ? { helpTopic: warning.helpTopic } : {})}
                            />
                        ))}
                    </View>
                )}
            </BottomModal>
        </>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The transaction's face: centred, quiet, above every figure.
        pair: {
            alignItems: 'center',
            gap: spacing.xs,
            paddingBottom: spacing.base,
        },
        // A hairline round each mark: a white logo — τ, or a subnet's own — otherwise
        // dissolves into the light sheet and leaves its glyph floating.
        pairLogo: {
            borderRadius: layout.radius.pill,
            borderWidth: 1,
            borderColor: colors.background.tertiary,
        },
        pairLogos: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        pairLabel: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        warnings: {
            marginTop: spacing.base,
            gap: spacing.sm,
        },
    })
);
