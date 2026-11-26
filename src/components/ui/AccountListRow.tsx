/**
 * One account, drawn the same way everywhere it appears: Manage accounts, the switcher sheet,
 * the pickers, the site sheets and the backup screens. A flat row on the page's own ground,
 * separated from the next by `AccountListDivider` (`./AccountListDivider`).
 *
 * Anything specific to a screen goes in the `leading` and `trailing` slots; the identity of the
 * account is drawn here.
 */
import React from 'react';
import { truncateAddress } from '@/src/lib/address-format';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { spokenBadgeWords } from '@/src/components/ui/badge-speech';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { useModeLayout } from '@/src/hooks/useModeLayout';

import {
    alpha,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
    listRowHeight,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * Beside the address an account's badge is drawn as icons, its words still said; any other
 * pill in the slot stays as it is. The badge says it takes a form on its type (`takesForm`), as
 * it says its words, so the row needs nothing of it.
 */
function asCaptionBadge(node: React.ReactNode): React.ReactNode {
    if (Array.isArray(node)) return React.Children.map(node, asCaptionBadge);
    if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return node;
    if ((node.type as { takesForm?: unknown }).takesForm === true) {
        return React.cloneElement(node as React.ReactElement<{ form?: 'icon' | 'word' }>, {
            form: 'icon',
        });
    }
    if (node.type === React.Fragment) {
        return <>{React.Children.map(node.props.children, asCaptionBadge)}</>;
    }
    return node;
}

/**
 * An account row names its account by address; a row that is not an account (the Portfolio
 * entry) has none, and brings its own avatar and second line instead.
 */
type AccountListRowIdentity =
    | {
          address: string;
          /**
           * Takes the identicon's place — the TAO.app relay wears the brand mark here. Same
           * footprint, so the text columns stay aligned.
           */
          avatar?: React.ReactNode;
          /**
           * Replaces the truncated address under the label — a source, a reason, a status;
           * null drops the line so the label sits alone, vertically centred.
           */
          caption?: string | null;
      }
    | { address?: undefined; avatar: React.ReactElement; caption: string | null };

type AccountListRowProps = AccountListRowIdentity & {
    label: string;
    /** An inline editor in the name's place; label remains the accessible account name. */
    labelContent?: React.ReactNode;
    /** A third line for anything the row must explain about itself. */
    note?: string;
    /** The note warns ("Not found"): in the warning hue, a quiet (!) right of it. */
    noteWarning?: boolean;
    /** The help topic that explains the note, as a (?) right of it. */
    noteHelp?: HelpTopicId;
    selected?: boolean;
    /**
     * No selection fill to hold an inset, so the row stands on the content's edges
     * (2026-10-27): `start` — a list chosen by its checkboxes, the mark on the left edge, the
     * checkbox keeping its inset off the right; `both` — a row shown, not chosen, on both edges.
     */
    flush?: 'start' | 'both';
    /**
     * A field's value under its caption, not a row of a list: it stands at its own height, so
     * the caption sits on it at the step every field keeps under its caption.
     */
    fieldValue?: boolean;
    disabled?: boolean;
    onPress?: () => void;
    /** Before the identicon: a checkbox in pickers, nothing in the switcher. */
    leading?: React.ReactNode;
    /** After the text: copy buttons, chevrons, reconnect chips. */
    trailing?: React.ReactNode;
    /** Sits in the caption line before the address, aligned with the label. */
    badge?: React.ReactNode;
    /**
     * The short address, cut shorter in its middle when the caption line has no room for it,
     * never wrapping: a row whose badges on both sides leave it no fixed room
     * (2026-10-27).
     */
    fitAddress?: boolean;
    accessibilityRole?: 'button' | 'checkbox' | 'radio';
    /** False when the row's independent controls need their own screen-reader targets. */
    accessible?: boolean;
    /**
     * What the row says aloud, when it carries more than its name — a balance, a reason. It
     * replaces the name and the badges' words, so a caller that builds one says the badges too.
     */
    accessibilityLabel?: string;
    accessibilityHint?: string;
    /**
     * What a screen reader may do with the row besides its tap — select it, when a control
     * inside it (a checkbox) is not an element of its own.
     */
    accessibilityActions?: readonly { readonly name: string; readonly label: string }[];
    onAccessibilityAction?: (name: string) => void;
    accessibilityState?: {
        checked?: boolean;
        selected?: boolean;
        disabled?: boolean;
        expanded?: boolean;
    };
    testID?: string;
};

/** The size of the mark an account row leads with; an `avatar` in its place takes the same. */
export const accountListMarkSize = componentSizes.touchTarget;

export function AccountListRow({
    address,
    label,
    labelContent,
    caption,
    fitAddress = false,
    note,
    noteWarning = false,
    noteHelp,
    selected = false,
    flush,
    fieldValue = false,
    disabled = false,
    onPress,
    leading,
    avatar,
    trailing,
    badge,
    accessibilityRole = 'button',
    accessible,
    accessibilityLabel,
    accessibilityHint,
    accessibilityActions,
    onAccessibilityAction,
    accessibilityState,
    testID,
}: AccountListRowProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const fitted = fitAddress && caption === undefined && address !== undefined;
    const secondLine =
        caption !== undefined ? caption : address === undefined ? null : truncateAddress(address);

    // Read as it reads: the badge's words after the name — as the caption draws it, a pure's
    // count included — then the note saying what the row is (a fee payer, a relation's type
    // and delay).
    const spokenLabel =
        accessibilityLabel ??
        [label, ...(secondLine !== null ? spokenBadgeWords(asCaptionBadge(badge)) : []), note]
            .filter(Boolean)
            .join(', ');

    const rowStyle = [
        s.row,
        flush === 'start' && s.rowFlushStart,
        flush === 'both' && s.rowFlushBoth,
        fieldValue && s.rowFieldValue,
        selected && s.rowSelected,
    ];
    const content = (
        <>
            {leading}
            {avatar ?? <SubstrateIdenticon value={address} size={accountListMarkSize} />}
            <View style={s.text}>
                {/* A row that cannot be picked keeps its place and its badge; only its
                    ink steps back, and the caption carries the reason. */}
                {labelContent ?? (
                    <Text style={[s.title, disabled && s.titleDisabled]} numberOfLines={1}>
                        {label}
                    </Text>
                )}
                {secondLine !== null && (
                    <View style={[s.captionRow, fitted && s.captionFitted]}>
                        {asCaptionBadge(badge)}
                        <Text
                            style={[s.caption, fitted && s.addressFitted]}
                            numberOfLines={1}
                            {...(fitted ? { ellipsizeMode: 'middle' as const } : {})}
                        >
                            {secondLine}
                        </Text>
                    </View>
                )}
                {note &&
                    (noteWarning ? (
                        <Text style={[s.note, s.noteWarning]}>{note}</Text>
                    ) : noteHelp ? (
                        <View style={s.noteLine}>
                            <Text style={[s.note, selected && s.noteSelected]}>{note}</Text>
                            <HelpHint topic={noteHelp} />
                        </View>
                    ) : (
                        <Text style={[s.note, selected && s.noteSelected]}>{note}</Text>
                    ))}
            </View>
            {trailing}
        </>
    );

    // A row with nothing to do on a tap is not a control: one element read as what it
    // says, never a dimmed button (a Touchable marks itself disabled when it is).
    if (!onPress) {
        return (
            <View
                style={rowStyle}
                accessible={accessible !== false}
                accessibilityRole={accessible === false ? undefined : 'text'}
                accessibilityLabel={spokenLabel}
                accessibilityHint={accessibilityHint}
                accessibilityState={accessibilityState}
                testID={testID}
            >
                {content}
            </View>
        );
    }

    return (
        <TouchableOpacity
            style={rowStyle}
            onPress={onPress}
            disabled={disabled}
            accessibilityRole={accessible === false ? undefined : accessibilityRole}
            accessible={accessible}
            accessibilityLabel={spokenLabel}
            accessibilityHint={accessibilityHint}
            accessibilityActions={accessibilityActions}
            onAccessibilityAction={
                onAccessibilityAction
                    ? event => onAccessibilityAction(event.nativeEvent.actionName)
                    : undefined
            }
            accessibilityState={accessibilityState}
            testID={testID}
        >
            {content}
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The inset lives inside the row, so the selection fill stays within the page gutter.
        row: {
            borderRadius: layout.radius.control,
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            paddingHorizontal: spacing.md,
            // Vertical padding stays out of the way of `listRowHeight`, which decides
            // how tall the row is.
            paddingVertical: spacing.sm,
        },
        // The mark on the content's edge; the trailing control keeps its air off the edge.
        rowFlushStart: { paddingLeft: 0 },
        rowFlushBoth: { paddingHorizontal: 0 },
        // No list floor: the mark's height, a touch target. The name at the step the account
        // header keeps (`AccountHeaderRow`), so a field under it reads in its column.
        rowFieldValue: {
            minHeight: componentSizes.touchTarget,
            paddingVertical: 0,
            gap: spacing.sm,
        },
        // Selection reads as a fill, never as a border.
        rowSelected: { backgroundColor: colors.accent.primary + alpha.tint },

        text: { flex: 1, gap: spacing.xs },
        captionRow: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: spacing.sm,
        },
        captionFitted: { flexWrap: 'nowrap' },
        addressFitted: { flexShrink: 1 },
        title: textStyles(colors).rowTitle,
        titleDisabled: { color: colors.text.tertiary },
        caption: { ...textStyles(colors).caption, fontFamily: typography.fontFamily.address },
        note: { ...textStyles(colors).label, color: colors.text.tertiary },
        // On the selection tint the quiet ink falls short of 4.5:1 in dark: one rung up.
        noteSelected: { color: colors.text.secondary },
        noteLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        noteWarning: { color: colors.status.warning },
    })
);
