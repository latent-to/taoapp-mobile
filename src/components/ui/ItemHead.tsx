/**
 * The head a page gives the one thing it is about — a pending item, an account: a line over it
 * with air above (it stands apart from the page title), then its mark in the identicon's column,
 * its title with the one (!) beside it, a status line under the title and a figure on the right,
 * centred on the whole block (2026-10-22). What follows — its facts, its blocks — is the
 * caller's. Flat: no fill, no corners, no inset of its own.
 *
 * `FactRow` is one fact under such a head: the role on the left, the value on the right — the
 * details' own reading order — one line at the block's pitch (`componentSizes.factRow`); a row
 * that copies says so with its glyph.
 */
import React from 'react';
import {
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type StyleProp,
    type TextStyle,
} from 'react-native';
import { AccountInline } from '@/src/components/ui/AccountInline';
import { CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { Divider } from '@/src/components/ui/Divider';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { WarningMark } from '@/src/components/ui/WarningMark';
import type { HelpTopicId } from '@/src/lib/help-topics';
import {
    componentSizes,
    figureFitProps,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export function ItemHead({
    mark,
    title,
    titleField,
    warnings = [],
    status,
    amount = null,
    testID,
    children,
}: {
    /** The thing's mark, in the identicon's column. */
    mark: React.ReactNode;
    title: string;
    /**
     * A field in the title's place, wearing its style so nothing moves: the account's name
     * renamed where it stands.
     */
    titleField?: (style: StyleProp<TextStyle>) => React.ReactNode;
    /** The (!) beside the title; none where the page says nothing of dangers. */
    warnings?: readonly HelpTopicId[];
    /** The line under the title: its kind and what it asks for. */
    status: React.ReactNode;
    /** A figure on the right; never cut — too wide, it shrinks. */
    amount?: string | null;
    testID?: string;
    children?: React.ReactNode;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.head} {...(testID ? { testID } : {})}>
            <View style={s.topRule}>
                <Divider />
            </View>
            <View style={s.lead}>
                {mark}
                <View style={s.body}>
                    <View style={s.titleWords}>
                        {titleField ? (
                            titleField(s.title)
                        ) : (
                            <>
                                {/* Never cut: a title can carry an amount. */}
                                <Text style={s.title}>{title}</Text>
                                <WarningMark topics={warnings} />
                            </>
                        )}
                    </View>
                    {status}
                </View>
                {amount && (
                    <Text style={s.amount} {...figureFitProps}>
                        {amount}
                    </Text>
                )}
            </View>
            {children}
        </View>
    );
}

export function FactRow({
    role,
    help,
    value,
    account,
    before,
    lines,
    onPress,
    opens = false,
    accessibilityLabel,
    accessibilityHint,
    testID,
}: {
    role: string;
    /** A (?) right of the role, saying what it is. */
    help?: HelpTopicId;
    /** The value in words, or an account drawn as its mark and name. */
    value?: string;
    account?: { readonly address: string; readonly label: string };
    /** A mark set before the value (a subnet's logo). */
    before?: React.ReactNode;
    lines?: number;
    /** A row that copies, or opens what it names: the whole row is the control. */
    onPress?: () => void;
    /** The row opens a page rather than copying: a chevron in the copy glyph's place. */
    opens?: boolean;
    accessibilityLabel: string;
    accessibilityHint?: string;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const content = (
        <>
            {help ? (
                <View style={s.factRole}>
                    <Text style={s.factRoleWord}>{role}</Text>
                    <HelpHint topic={help} />
                </View>
            ) : (
                <Text style={s.factWord}>{role}</Text>
            )}
            {before}
            {account ? (
                <AccountInline
                    address={account.address}
                    label={account.label}
                    style={s.factValue}
                />
            ) : (
                <Text style={s.factValue} {...(lines ? { numberOfLines: lines } : {})}>
                    {value}
                </Text>
            )}
            {onPress &&
                (opens ? (
                    <Icon name="open" role="control" color={colors.text.tertiary} />
                ) : (
                    <CopyGlyph />
                ))}
        </>
    );
    return onPress ? (
        <TouchableOpacity
            style={s.fact}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            {...(accessibilityHint ? { accessibilityHint } : {})}
            {...(testID ? { testID } : {})}
        >
            {content}
        </TouchableOpacity>
    ) : (
        <View
            style={s.fact}
            accessible
            accessibilityLabel={accessibilityLabel}
            {...(testID ? { testID } : {})}
        >
            {content}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        head: { gap: spacing.sm },
        topRule: { paddingTop: spacing.sm },
        // What it is and what it asks for, read as one: a step apart from what it names.
        lead: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            marginBottom: spacing.xs,
        },
        body: { flex: 1, gap: spacing.xs },
        titleWords: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            flexShrink: 1,
        },
        title: { ...textStyles(colors).h3, color: colors.text.primary, flexShrink: 1 },
        amount: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
            flexShrink: 1,
            textAlign: 'right',
        },
        fact: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            // No slop to 44: a slop reaching into the next row would hand it this row's edge.
            minHeight: componentSizes.factRow,
        },
        factRole: { flex: 1, flexDirection: 'row', alignItems: 'center' },
        factRoleWord: { ...textStyles(colors).caption, color: colors.text.tertiary, flexShrink: 1 },
        factWord: { ...textStyles(colors).caption, color: colors.text.tertiary, flex: 1 },
        factValue: { ...textStyles(colors).body, color: colors.text.primary, flexShrink: 1 },
    })
);
