/**
 * The one row under a form that stands for the whole transaction — a door, not a readout —
 * Swap's and Send's alike, so the two cannot drift. While there is nothing behind it the name
 * sits quiet; the moment the transaction is priced, the name takes the full ink and the chevron
 * appears. No figure rides the row: a number without a name is a riddle, and every figure has
 * its named line in the sheet.
 *
 * The row never leaves the form. An estimate that could not be made offers a Retry.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { Icon } from '@/src/components/icons';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { FeeBreakdownState } from '@/src/lib/fee-breakdown';
import type { HelpTopicId } from '@/src/lib/help-topics';
import {
    alpha,
    type ColorPalette,
    componentSizes,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * A sentence the sheet says beside its figures: the slider's one sentence first (an outcome
 * that may still land, a failure, an account held), then how the route signs. Information is
 * `info`; the slider's sentence wears its own weight.
 */
export interface DetailsNote {
    readonly key: string;
    readonly text: string;
    readonly tone: 'info' | 'warning' | 'error';
    readonly helpTopic?: HelpTopicId;
}

export interface TransactionDetailsRowProps {
    state: FeeBreakdownState;
    onPress: () => void;
    /** Asks for the estimate again when it could not be established. */
    onRetry?: () => void;
    /**
     * Something the priced transaction is figured from is not to be trusted as it stands: the
     * closed row wears the (!) too, so it is seen by someone who never opens the sheet.
     */
    warning?: { readonly topic: HelpTopicId; readonly spoken: string };
    /** The one live control on a held page: a hairline of accent says so. */
    highlighted?: boolean;
    /** True while the page overlay blocks interactions beneath it. */
    blocked?: boolean;
    /**
     * The sheet says a sentence of its own — the slider's (an account held, a failure, an
     * outcome that may still land): the row opens for it before the figures are priced too.
     */
    hasNote?: boolean;
    testID?: string;
}

export function TransactionDetailsRow({
    state,
    onPress,
    onRetry,
    warning,
    highlighted = false,
    blocked = false,
    hasNote = false,
    testID,
}: TransactionDetailsRowProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // A settled figure opens the sheet, and so does a sentence it says.
    const priced = state === 'ready';
    const settled = priced || hasNote;
    // An estimate that could not be established is the one stuck state: nothing changes
    // until someone asks again, so the row offers exactly that instead of a dead end.
    const failed = state === 'error' && onRetry !== undefined;
    return (
        <TouchableOpacity
            style={[s.row, highlighted && s.rowLive]}
            onPress={onPress}
            disabled={!settled || blocked}
            // On iOS an accessible row is one element and hides what it holds. Stuck,
            // the row has nothing to open and Retry is its only action — so the row
            // steps aside and the title and Retry are reached one by one.
            accessible={!failed}
            accessibilityRole="button"
            accessibilityLabel={
                warning && priced ? `Transaction details, ${warning.spoken}` : 'Transaction details'
            }
            accessibilityState={{ disabled: !settled || blocked }}
            testID={testID}
        >
            {/* Shut, the CONTENT recedes — never the frame: a half-faded hairline
             * next to the cards' full ones read as two different edges. Open for
             * business, the name wakes to the full ink — the row's whole state
             * is the ink it wears. */}
            <View style={s.labelWithHint}>
                <Text style={[s.label, settled && s.labelLive, !settled && !failed && s.rowIdle]}>
                    Transaction details
                </Text>
                {/* Only on a priced transaction: a row with nothing behind it has nothing
                 * to warn about, and the first seconds of every visit would otherwise
                 * flash it before the figures land. */}
                {warning && priced && <HelpHint topic={warning.topic} />}
            </View>
            <View style={s.side}>
                {failed && (
                    <TouchableOpacity
                        onPress={onRetry}
                        hitSlop={{ top: spacing.sm, bottom: spacing.sm, left: spacing.sm }}
                        accessibilityRole="button"
                        accessibilityLabel="Retry estimating the fee"
                        testID={testID ? `${testID}-retry` : undefined}
                    >
                        <Text style={s.retry}>Retry</Text>
                    </TouchableOpacity>
                )}
                {settled && <Icon name="open" role="control" color={colors.text.tertiary} />}
            </View>
        </TouchableOpacity>
    );
}

/** The sheet's title, centred over what it names, not flush left like a settings list. */
export function TransactionDetailsTitle() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <Text style={s.sheetTitle} accessibilityRole="header">
            Transaction details
        </Text>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The (!) right after the name, as every status mark sits.
        labelWithHint: {
            flexShrink: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            // The full touch height the share chips already keep; the gear beside
            // the row stretches to match, so the pair grows together.
            minHeight: componentSizes.touchTarget,
            // A quiet surface, not a third outline: the cards own the page's lines,
            // and this service row sits on the half-step fill that is barely off
            // the page. The border slot below stays reserved for the live tint.
            backgroundColor: colors.background.chosen,
            borderRadius: layout.radius.card,
            // The chevron hugs the right edge at the same distance it keeps from the
            // top and bottom; the label keeps the fuller left inset text asks for.
            paddingLeft: spacing.base,
            paddingRight: spacing.md,
            paddingVertical: spacing.md,
            borderWidth: 1,
            borderColor: 'transparent',
        },
        rowLive: {
            borderColor: colors.accent.primary + alpha.border,
        },
        // Shut: the ink recedes and the chevron goes with the figure - a door with
        // nothing behind it does not offer a handle.
        rowIdle: {
            opacity: 0.5,
        },
        side: {
            flexDirection: 'row',
            alignItems: 'center',
            // The figure and the chevron are different things; a hair of air was
            // reading as one glued token.
            gap: spacing.sm,
        },
        label: {
            ...textStyles(colors).label,
            flexShrink: 1,
            color: colors.text.tertiary,
            writingDirection: 'ltr',
        },
        /**
         * A priced transaction behind the door: the name takes the full ink, the way every
         * other row wakes — never the accent, which belongs to the CTA. On a page
         * whose CTA is dead (a watch-only account) an accent door would be the
         * brightest thing on the form, calling the eye to a transaction it cannot sign.
         */
        labelLive: {
            color: colors.text.primary,
        },
        retry: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        sheetTitle: {
            ...textStyles(colors).h2,
            color: colors.text.primary,
            textAlign: 'center',
        },
    })
);
