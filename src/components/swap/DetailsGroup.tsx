/**
 * The details language of every sheet and page: a captioned group, its rows flat on the
 * ground they sit on, no line between them — label and figure aligned are the row
 * (2026-10-22: no filled cards, no rule under every row), so the details read as the product
 * and not as a printout. A line sets one group off from the next, drawn by the page.
 *
 * `DetailsRow` is one line of it: label left, figure right, the figure wrapping at
 * large type instead of losing digits, with the review's change-flash when asked.
 */
import React, { useEffect, useId, useState } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { HelpHint, HelpHintButton } from '@/src/components/ui/HelpHint';
import { useHelp } from '@/src/contexts/HelpContext';
import type { HelpContent, HelpTopicId } from '@/src/lib/help-topics';
import { costCardShape } from '@/src/lib/route-cost-rows';
import type { SwapCostRow } from '@/src/lib/swap/fee-costs';
import type { PriceImpactSeverity } from '@/src/lib/swap/price-impact';
import {
    alpha,
    amountFigures,
    type ColorPalette,
    componentSizes,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { AmountText } from '@/src/components/ui/AmountText';
import { COPY_ADDRESS_HINT, COPY_VALUE_HINT, CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { AccountInline } from '@/src/components/ui/AccountInline';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { accountSs58 } from '@/src/lib/proxy-relations';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export function DetailsGroup({
    title,
    mark,
    children,
    touchTarget = false,
}: {
    title: string;
    /** What the group is about, before its caption: a subnet's logo, say. */
    mark?: React.ReactNode;
    children: React.ReactNode;
    /**
     * Every row a touch target tall: where some rows copy, the plain ones beside them keep
     * the same rhythm.
     */
    touchTarget?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const rows = React.Children.toArray(children);
    if (rows.length === 0) return null;
    return (
        <View style={s.group}>
            <GroupTitle title={title} mark={mark} />
            <TallRows.Provider value={touchTarget}>
                <View>
                    {/* The sum rule is a relation, not a dress: a total row that opens the
                     * group has nothing above it to sum, so the group tells its first row it
                     * stands first and the rule stays down. Told through context, never by
                     * reaching into the element — a hot reload or a wrapper cannot lose it. */}
                    {rows.map((row, at) => (
                        <FirstRow.Provider
                            key={React.isValidElement(row) && row.key !== null ? row.key : at}
                            value={at === 0}
                        >
                            {row}
                        </FirstRow.Provider>
                    ))}
                </View>
            </TallRows.Provider>
        </View>
    );
}

/** Every row of the group a touch target tall (`DetailsGroup` `touchTarget`). */
const TallRows = React.createContext(false);
/** The row that opens its group. */
const FirstRow = React.createContext(false);

/** The whole value behind a shortened one — an address, a hash, call data. */
interface CopiedValue {
    readonly value: string;
    /** The toast's words once copied. */
    readonly copied: string;
}

type DetailsRowProps = {
    label: string;
    value: string;
    /** The review's flash when the figure changes under an open panel. */
    flash?: Animated.Value;
    stacked?: boolean;
    /** The line the card sums to: full ink, so the eye lands on it first. */
    total?: boolean;
    /** The row opens its rows (`DetailsGroup` says so itself); a total that opens draws no rule. */
    first?: boolean;
    /** A quiet second line under the label — who pays a fee, say. */
    note?: string;
    /** The figure's own band, in the status inks — a price impact, say. */
    tone?: PriceImpactSeverity;
    /** A touch target tall outside a group (in one, `DetailsGroup` `touchTarget` sets it). */
    touchTarget?: boolean;
    testID?: string;
} & (
    | {
          /** A topic's explanation, or one built from this trade's own figures. */
          help?: HelpTopicId | HelpContent;
          /**
           * A money-at-risk note on this very figure — a price not read from the pool now. The
           * (!) in the warning ink, right of the label; its topic says what it means.
           */
          warning?: HelpTopicId;
          copy?: undefined;
      }
    | {
          /**
           * The row copies `copy.value` when tapped: the row is the one control, so it
           * carries no (?) or (!) of its own — no button inside a button.
           */
          copy: CopiedValue;
          help?: undefined;
          warning?: undefined;
      }
);

export function DetailsRow({
    label,
    value,
    help,
    flash,
    stacked = false,
    total = false,
    first = false,
    note,
    tone,
    warning,
    copy,
    touchTarget = false,
    testID,
}: DetailsRowProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copyValue = useCopyValue();
    const tall = React.useContext(TallRows) || touchTarget;
    const opening = React.useContext(FirstRow) || first;
    const background =
        flash === undefined
            ? undefined
            : {
                  backgroundColor: flash.interpolate({
                      inputRange: [0, 1],
                      outputRange: ['transparent', colors.accent.primary + alpha.tint],
                  }),
              };
    const labelColumn = (
        <View style={s.labelColumn}>
            <View style={s.labelGroup}>
                <Text style={[s.label, total && s.labelTotal]}>{label}</Text>
                {/* A door, not a status: the row explains, the notice warns — so the
                 * hint keeps the question glyph whatever tone its topic carries. */}
                {typeof help === 'string' ? (
                    <HelpHint topic={help} glyph="question" quiet />
                ) : help !== undefined ? (
                    <LiveHelpHint content={help} />
                ) : null}
                {warning !== undefined && <HelpHint topic={warning} />}
            </View>
            {note !== undefined && <Text style={s.note}>{note}</Text>}
        </View>
    );
    // Never truncated: these are the figures being confirmed.
    const figure = (
        <AmountText
            style={[s.value, stacked && s.valueStacked, tone !== undefined && s[tone]]}
            {...(!stacked && figureFitProps)}
        >
            {value}
        </AmountText>
    );
    if (copy !== undefined) {
        return (
            <TouchableOpacity
                // The whole row is the target, and a touch target tall (AGENTS.md).
                style={[s.row, s.touchTarget, stacked && s.rowStacked]}
                onPress={() => void copyValue(copy.value, copy.copied)}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityHint={COPY_VALUE_HINT}
                testID={testID}
            >
                {labelColumn}
                <View style={s.valueGroup}>
                    {figure}
                    <CopyGlyph />
                </View>
            </TouchableOpacity>
        );
    }
    return (
        <Animated.View
            style={[
                s.row,
                tall && s.touchTarget,
                total && !opening && s.totalRow,
                stacked && s.rowStacked,
                background,
            ]}
            testID={testID}
        >
            {labelColumn}
            {figure}
        </Animated.View>
    );
}

/**
 * A details row whose figure is an account: its role on the left, the account on the
 * right as every account in a line is drawn — identicon, its name here, else its short address —
 * and a tap copies it whole. A list of accounts under one role (a multisig's signatories) gives
 * the role to its first row only, the rest standing on the same column.
 */
export function DetailsAccountRow({
    label,
    address,
    name,
    spokenRole,
    testID,
}: {
    /** The role, shown on the first row of a list; empty on the rows under it. */
    label: string;
    address: string;
    /** Its name on this phone, or its short address (`accountLabelOf`). */
    name: string;
    /** What a screen reader says the role is, where the row shows none. */
    spokenRole?: string;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copyValue = useCopyValue();
    return (
        <TouchableOpacity
            style={[s.row, s.touchTarget]}
            onPress={() => void copyValue(address)}
            accessibilityRole="button"
            accessibilityLabel={`${spokenRole ?? label} ${name}`}
            accessibilityHint={COPY_ADDRESS_HINT}
            testID={testID}
        >
            <Text style={s.label}>{label}</Text>
            <View style={s.valueGroup}>
                <AccountInline address={address} label={name} style={s.value} />
                <CopyGlyph />
            </View>
        </TouchableOpacity>
    );
}

/**
 * One line of what a signature costs (`routeCostRows`), drawn the same in every host: a payer
 * row names its account as an account — identicon and name, a tap copies it — the rest are
 * figures.
 */
export function CostRowLine({
    row,
    label = row.label,
    first = false,
    stacked = false,
    flash,
}: {
    row: SwapCostRow;
    /** Opens its rows outside a group (a group says so itself). */
    first?: boolean;
    /** The host's own word for the row, where it differs ("Paid by" a consent's fee). */
    label?: string;
    stacked?: boolean;
    flash?: Animated.Value;
}) {
    if (row.kind === 'payer' && row.account !== undefined) {
        return (
            <DetailsAccountRow label={label} address={accountSs58(row.account)} name={row.value} />
        );
    }
    return (
        <DetailsRow
            label={label}
            value={row.value}
            {...(row.help ? { help: row.help } : {})}
            {...(row.warning ? { warning: row.warning } : {})}
            {...(row.note ? { note: row.note } : {})}
            {...(row.kind === 'total' ? { total: true } : {})}
            first={first}
            stacked={stacked}
            {...(flash ? { flash } : {})}
        />
    );
}

/**
 * The Fees card, the live sheet's and the frozen review's alike, so the two cannot
 * lay one trade's costs out differently. Folded it is the total alone; unfolded, the
 * parts — and a total only where there is more than one fee to sum, the extension's
 * own rule: one fee restated as its own total is the same figure twice. A route's
 * deposits and refunds sit among the parts and then the card is "Costs";
 * they are never part of the total, which the card frames itself.
 */
export function SwapFeesGroup({
    costs,
    totalValue,
    expanded,
    stacked = false,
    flash,
}: {
    costs: readonly SwapCostRow[];
    /** The sum of the fees as the sheet states it — "Unavailable" included, never a bare zero. */
    totalValue: string;
    expanded: boolean;
    stacked?: boolean;
    flash?: Animated.Value;
}) {
    const shape = costCardShape(costs, expanded);
    return (
        <DetailsGroup title={shape.title}>
            {shape.parts.map(row => (
                <CostRowLine key={`${row.label}:${row.value}`} row={row} stacked={stacked} />
            ))}
            {shape.total && (
                <DetailsRow
                    label="Total fees"
                    value={totalValue}
                    total
                    stacked={stacked}
                    flash={flash}
                />
            )}
            {shape.payer.map(row => (
                <CostRowLine key={`${row.label}:${row.value}`} row={row} stacked={stacked} />
            ))}
        </DetailsGroup>
    );
}

/**
 * The sheet's one unfold, shared by the live details and the frozen review so "more"
 * always looks and lands the same: quiet caption ink and a chevron, centred, no surface
 * of its own — an offer, not a control competing with the figures above it.
 */
export function DetailsDisclosure({
    expanded,
    onToggle,
    testID,
}: {
    expanded: boolean;
    onToggle: () => void;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <TouchableOpacity
            style={s.disclosure}
            onPress={onToggle}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel={expanded ? 'Less details' : 'More details'}
            testID={testID}
        >
            <Text style={s.disclosureText}>{expanded ? 'Less details' : 'More details'}</Text>
            <Icon
                name={expanded ? 'collapse' : 'expand'}
                role="control"
                color={colors.text.tertiary}
            />
        </TouchableOpacity>
    );
}

/**
 * The (?) for an explanation carrying the row's own figures. The panel belongs to this
 * row: it closes when those figures change under it or the row goes, so it never goes on
 * showing numbers that are no longer the trade's.
 */
export function LiveHelpHint({ content }: { content: HelpContent }) {
    const { showHelpContent, hideHelpFor } = useHelp();
    const owner = `details-row-${useId()}`;
    const figures = JSON.stringify(content.rows ?? []);
    useEffect(() => () => hideHelpFor(owner), [figures, hideHelpFor, owner]);
    return (
        <HelpHintButton
            tone={content.tone}
            title={content.title}
            glyph="question"
            quiet
            onPress={() => showHelpContent(owner, content)}
        />
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        group: {
            gap: spacing.xs,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
            paddingVertical: spacing.xs,
        },
        touchTarget: { minHeight: componentSizes.touchTarget },
        rowStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 0 },
        labelColumn: {
            flexShrink: 1,
        },
        labelGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        note: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        label: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        labelTotal: {
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        // The sum rule: one hairline over the total, in the border step that stays
        // visible on every ground in both themes.
        totalRow: {
            borderTopWidth: 1,
            borderTopColor: colors.border.medium,
            marginTop: spacing.xs,
            paddingTop: spacing.sm,
        },
        // Amounts here end in a side label that may be an RTL subnet symbol.
        value: {
            ...textStyles(colors).body,
            ...amountFigures,
            // The guard `ValidatorRow` carries: a fitted figure at a fractional offset must not
            // read its box as too short and shrink to a speck.
            minHeight: textStyles(colors).body.lineHeight + StyleSheet.hairlineWidth,
            color: colors.text.primary,
            flexShrink: 1,
            textAlign: 'right',
            writingDirection: 'ltr',
        },
        valueStacked: { textAlign: 'left' },
        valueGroup: {
            flexDirection: 'row',
            alignItems: 'center',
            flexShrink: 1,
            gap: spacing.sm,
        },
        // A figure's own band, in the status inks.
        success: { color: colors.status.success },
        caution: { color: colors.status.caution },
        warning: { color: colors.status.warning },
        danger: { color: colors.status.error },
        disclosure: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
            minHeight: componentSizes.touchTarget,
        },
        disclosureText: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        subRows: {
            paddingLeft: spacing.base,
            paddingBottom: spacing.sm,
        },
        subRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
            paddingVertical: spacing.xs,
        },
    })
);

/**
 * A row that folds a list under itself — positions a sale draws from, say. Closed it
 * reads like any other row plus the chevron; open, the chevron turns down and the
 * sub-rows follow, indented a step so the sum line above them keeps the card's edge.
 */
export function DetailsDisclosureRow({
    label,
    value,
    help,
    stacked = false,
    children,
    testID,
}: {
    label: string;
    value: string;
    help?: HelpTopicId;
    stacked?: boolean;
    children: React.ReactNode;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const [open, setOpen] = useState(false);
    return (
        <>
            <TouchableOpacity
                style={[s.row, s.touchTarget, stacked && s.rowStacked]}
                onPress={() => setOpen(current => !current)}
                accessibilityRole="button"
                accessibilityLabel={`${label}: ${value}`}
                accessibilityState={{ expanded: open }}
                testID={testID}
            >
                <View style={s.labelGroup}>
                    <Text style={s.label}>{label}</Text>
                    {help !== undefined && <HelpHint topic={help} glyph="question" quiet />}
                </View>
                <View style={s.labelGroup}>
                    <AmountText style={[s.value, stacked && s.valueStacked]}>{value}</AmountText>
                    <Icon
                        name={open ? 'expand' : 'open'}
                        role="control"
                        color={colors.text.tertiary}
                    />
                </View>
            </TouchableOpacity>
            {open && <View style={s.subRows}>{children}</View>}
        </>
    );
}

/**
 * One drawn-from line under the disclosure: which validator — its mark and name, as every
 * account in a line is drawn — and how much it gives; a tap copies its hotkey whole.
 */
export function DetailsSubRow({
    address,
    name,
    value,
}: {
    address: string;
    /** Its network name, else its short hotkey. */
    name: string;
    value: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copyValue = useCopyValue();
    return (
        <TouchableOpacity
            style={[s.subRow, s.touchTarget]}
            onPress={() => void copyValue(address)}
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${value}`}
            accessibilityHint={COPY_ADDRESS_HINT}
        >
            <AccountInline address={address} label={name} style={s.label} />
            <View style={s.valueGroup}>
                <AmountText style={s.value}>{value}</AmountText>
                <CopyGlyph />
            </View>
        </TouchableOpacity>
    );
}
