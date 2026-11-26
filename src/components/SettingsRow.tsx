/**
 * One row of a Settings list, and the section that holds a run of them.
 *
 * Settings speaks the app's own list grammar rather than a dress of its own: a row is the
 * wallet's asset row — its name in the list-row face, one caption line under it, the list-row
 * height, flat on the page with a dotted line between neighbours — and a section is captioned
 * the way the swap's details sheet captions its groups. A setting reads as part of the wallet,
 * not a form.
 *
 * A row that leads somewhere wears a mark, as an asset wears its logo; a switch or a choice
 * does not, as the swap's gear draws none. The caption is a state, never a paragraph: what a
 * setting means lives behind its `(?)`.
 *
 * The whole row is the control. The `Switch` inside is inert and hidden from assistive
 * technology, so a screen reader meets one switch rather than a label next to a
 * separately focusable toggle.
 */
import React, { useState, type RefObject } from 'react';
import {
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type ScrollViewInstance,
    type ViewInstance,
} from 'react-native';
import { AppSwitch, SWITCH_WIDTH } from '@/src/components/ui/AppSwitch';
import { Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { useHelp } from '@/src/contexts/HelpContext';
import { InlineSegmented, type InlineSegmentedOption } from '@/src/components/ui/InlineSegmented';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { HelpTopicId } from '@/src/lib/help-topics';
import {
    listRowHeight,
    rowTrailingShare,
    alpha,
    spacing,
    textStyles,
    iconSizes,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon, type IconName } from '@/src/components/icons';

/** An icon from the set, or a picture of the row's own (a currency's flag, a site's mark). */
type RowIcon = IconName | React.ComponentType<{ size: number; color: string }>;

interface SettingsRowProps {
    /**
     * A leading mark, for a row that opens something or a value told apart at a glance (a
     * currency's flag); switches and choices go without.
     */
    icon?: RowIcon;
    title: string;
    /** Live state — what is set, or why the row cannot be used. Never a paragraph. */
    description?: string;
    /** How many lines the description may take before it is cut; two by default. */
    descriptionLines?: 1 | 2;
    /**
     * The description says why the row cannot act right now ("Unavailable on Testnet"), not what
     * it is: the icon keeps the one-line size, so the row stays in the column of its neighbours
     * whatever network it is read on.
     */
    descriptionIsState?: boolean;
    /**
     * What a screen reader says for the description, where the row's own label already says the
     * rest of it; null says nothing more. The description itself by default.
     */
    spokenDescription?: string | null;
    /** A compact hub row's current value, on the trailing edge. */
    valueLabel?: string;
    /** A status pill before the trailing control — how far a connected site is vouched for. */
    badge?: React.ReactNode;
    expanded?: boolean;
    help?: HelpTopicId;
    /**
     * A switch showing `value`, a chevron for a row that opens a screen, an outward arrow
     * for a row that leaves the app, a check for the chosen value of a list (`value`
     * marks it), a copy glyph for copying a value, or nothing.
     */
    /**
     * `switch-value`: a setting this row cannot change here, its value in words where its switch
     * would stand — the column of the switches around it, not the right edge.
     */
    trailing?: 'switch' | 'switch-value' | 'chevron' | 'external' | 'check' | 'copy' | 'none';
    value?: boolean;
    /** The row cannot be used at all: its ink steps back and it does not answer. */
    disabled?: boolean;
    /** A change is in flight: the switch waits, the row stays as it is. */
    busy?: boolean;
    /** None: a row that only states — read as text, its ink kept, nothing to press. */
    onPress?: () => void;
    accessibilityLabel: string;
    accessibilityHint?: string;
    testID?: string;
    tone?: 'default' | 'destructive';
    /**
     * The page shown beside this list (Settings in two panes): the row wears the selection
     * fill. Given at all (true or false), the row keeps the fill's inset, so choosing another
     * page moves nothing by a pixel.
     */
    selected?: boolean;
}

export function SettingsRow({
    icon,
    title,
    description,
    descriptionLines = 2,
    descriptionIsState = false,
    spokenDescription = description,
    valueLabel,
    badge,
    expanded,
    help,
    trailing = 'none',
    value = false,
    disabled = false,
    busy = false,
    onPress,
    accessibilityLabel,
    accessibilityHint,
    testID,
    tone = 'default',
    selected,
}: SettingsRowProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = settingsSectionStyles(colors, layout);
    const isSwitch = trailing === 'switch';
    // One value of a list the screen chooses from: the check marks the chosen one.
    const isOption = trailing === 'check';
    const destructive = tone === 'destructive';
    // A row one line tall wears a control-sized icon; two lines tall, the 44 mark. A value of a
    // list stands in one column with the others whatever it says under it, so it stays control;
    // so does a row whose second line is only a passing state (`descriptionIsState`).
    const iconRole = description && !isOption && !descriptionIsState ? 'mark' : 'control';
    const iconInk = {
        size: iconSizes[iconRole],
        color: disabled
            ? colors.text.tertiary
            : destructive
              ? colors.status.error
              : colors.text.primary,
    };
    const { showHelp } = useHelp();
    const Glyph = icon !== undefined && typeof icon !== 'string' ? icon : null;
    const titleStyle = [s.title, destructive && s.destructiveText, disabled && s.titleDisabled];
    // Busy holds the press without greying the row: the change in flight is the row's own,
    // and its ink stays as it is until the change lands.
    const inert = disabled || busy;

    return (
        // The press answers as a wallet row answers: the default fade, plainly visible.
        <TouchableOpacity
            testID={testID}
            style={[s.row, selected !== undefined && s.selectable, selected && s.selected]}
            // A row that only states is not a dimmed control: no press, no fade, read as text.
            disabled={onPress ? inert : undefined}
            activeOpacity={onPress ? undefined : 1}
            onPress={onPress}
            accessibilityRole={
                !onPress
                    ? 'text'
                    : isSwitch
                      ? 'switch'
                      : isOption
                        ? 'radio'
                        : trailing === 'external'
                          ? 'link'
                          : 'button'
            }
            // The row is one element to VoiceOver, so its state line is read with its name —
            // "Manage accounts, 3 accounts" — and its (?) is an action on it, since the hint
            // inside a single element cannot take focus of its own.
            accessibilityLabel={[accessibilityLabel, spokenDescription, valueLabel]
                .filter(Boolean)
                .join(', ')}
            accessibilityHint={accessibilityHint}
            accessibilityState={
                isSwitch
                    ? { checked: value, disabled, busy }
                    : isOption
                      ? { selected: value, disabled, busy }
                      : expanded === undefined
                        ? { disabled, busy, selected }
                        : { disabled, busy, expanded, selected }
            }
            // Only the extra action is listed: a double-tap already reaches onPress.
            accessibilityActions={help ? [{ name: 'explain', label: 'Explain' }] : undefined}
            onAccessibilityAction={
                help
                    ? event => {
                          if (event.nativeEvent.actionName === 'explain') showHelp(help);
                      }
                    : undefined
            }
        >
            <View style={s.left}>
                {typeof icon === 'string' ? (
                    <Icon name={icon} role={iconRole} color={iconInk.color} />
                ) : null}
                {Glyph ? <Glyph {...iconInk} /> : null}
                <View style={s.textContainer}>
                    {help ? (
                        <View style={s.titleRow}>
                            <Text style={titleStyle}>{title}</Text>
                            {/* Quiet in the row: the row is a setting, not an alarm;
                                the panel behind the tap keeps the warning dress. */}
                            <HelpHint topic={help} quiet />
                        </View>
                    ) : (
                        <Text style={titleStyle}>{title}</Text>
                    )}
                    {description ? (
                        // A state is one line; a long one (a relay that is gone) wraps once
                        // rather than losing its end. A destructive row is red throughout.
                        <Text
                            style={[s.description, destructive && !disabled && s.destructiveText]}
                            numberOfLines={descriptionLines}
                        >
                            {description}
                        </Text>
                    ) : null}
                </View>
            </View>
            {/* Centred on the row: the pill sets itself to its line's start on its own. */}
            {badge ? <View>{badge}</View> : null}
            {valueLabel && trailing === 'switch-value' ? (
                <View style={s.switchValueSlot}>
                    <Text
                        style={[s.value, s.switchValue, disabled && s.titleDisabled]}
                        numberOfLines={1}
                    >
                        {valueLabel}
                    </Text>
                </View>
            ) : valueLabel ? (
                <Text
                    style={[s.value, s.summaryValue, disabled && s.titleDisabled]}
                    numberOfLines={2}
                >
                    {valueLabel}
                </Text>
            ) : null}
            {isSwitch && (
                <AppSwitch value={value} disabled={disabled || busy} style={s.switchSlot} />
            )}
            {trailing === 'chevron' && (
                <Icon name="open" role="control" color={colors.text.tertiary} />
            )}
            {/* The check's place is kept on every option, so choosing moves nothing. */}
            {isOption && (
                <Icon
                    name="done"
                    role="control"
                    color={colors.accent.primary}
                    style={!value && s.unselectedCheck}
                />
            )}
            {(trailing === 'external' || trailing === 'copy') && (
                <Icon
                    name={trailing === 'copy' ? 'copy' : 'external'}
                    role="control"
                    color={colors.text.tertiary}
                />
            )}
        </TouchableOpacity>
    );
}

/** Brings a Settings row into view with room above it: a page's arrival on its chosen row. */
export function scrollSettingsRowIntoView(
    scrollRef: RefObject<ScrollViewInstance | null> | null,
    rowRef: RefObject<ViewInstance | null>
): void {
    const scroll = scrollRef?.current;
    // The content view, measured against.
    const content = scroll?.getInnerViewRef();
    if (!scroll || !content) return;
    rowRef.current?.measureLayout(
        content,
        (_x, y) => scroll.scrollTo({ y: Math.max(0, y - spacing.xxxl), animated: false }),
        () => undefined
    );
}

/**
 * A captioned run of rows with the list's dotted line between neighbours — drawn between
 * rows only, never above the first or under the last. A child that renders nothing still
 * counts here, so a caller leaves out what it knows will be empty.
 */
export function SettingsSection({
    title,
    header,
    tone = 'default',
    help,
    flush = false,
    children,
    testID,
}: {
    /** Omitted for a screen's first run, where the screen's own title already names it. */
    title?: string;
    /** In the caption's place, where the section is an account: drawn as accounts are. */
    header?: React.ReactNode;
    tone?: 'default' | 'destructive';
    /** The (?) beside the caption: what the whole section is about. */
    help?: HelpTopicId;
    /** No space under it: a page that sets its blocks apart itself (Account details). */
    flush?: boolean;
    children: React.ReactNode;
    testID?: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = settingsSectionStyles(colors, layout);
    const rows = React.Children.toArray(children).filter(Boolean);
    if (rows.length === 0) return null;
    return (
        <View style={flush ? undefined : s.section} testID={testID}>
            {header ? (
                <View style={s.sectionTitle}>{header}</View>
            ) : title ? (
                <View style={s.sectionTitle}>
                    <GroupTitle title={title} tone={tone} {...(help ? { help } : {})} />
                </View>
            ) : null}
            {rows.map((row, index) => (
                <React.Fragment key={index}>
                    {index > 0 && <Divider />}
                    {row}
                </React.Fragment>
            ))}
        </View>
    );
}

/**
 * A fact, not a control: a name on the left and what it currently is on the right, in the
 * list's own row — the height, the edge and the dots of every other Settings row, nothing
 * to press.
 */
export function SettingsValueRow({
    title,
    value,
    testID,
}: {
    title: string;
    value: string;
    testID?: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = settingsSectionStyles(colors, layout);
    return (
        <View style={s.row} accessible accessibilityLabel={`${title}, ${value}`} testID={testID}>
            <Text style={[s.title, s.valueTitle]}>{title}</Text>
            <Text style={s.value}>{value}</Text>
        </View>
    );
}

/**
 * A setting with a few named values: its name on the left, and the values on the right in
 * the app's compact switch — the one the position chart wears for Stake/TAO/USD. The row
 * itself is not a button; each value selects itself. When the name and the switch do not
 * fit on one line (a large font), the switch steps under the name rather than squeezing it.
 */
export function SettingsChoiceRow<T extends string>({
    icon,
    title,
    help,
    description,
    options,
    value,
    onChange,
    disabled = false,
    testID,
    presentation = 'inline',
}: {
    icon?: RowIcon;
    title: string;
    help?: HelpTopicId;
    /** Why the choice cannot be changed right now; nothing otherwise. */
    description?: string;
    options: readonly InlineSegmentedOption<T>[];
    value: T;
    onChange: (value: T) => void;
    disabled?: boolean;
    testID?: string;
    presentation?: 'inline' | 'disclosure';
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = settingsSectionStyles(colors, layout);
    const [expanded, setExpanded] = useState(false);
    if (presentation === 'disclosure') {
        const selected = options.find(option => option.value === value);
        return (
            <View>
                <SettingsRow
                    testID={testID}
                    icon={icon}
                    title={title}
                    description={description}
                    descriptionIsState
                    valueLabel={selected?.label}
                    help={help}
                    trailing="chevron"
                    disabled={disabled}
                    expanded={expanded}
                    onPress={() => setExpanded(open => !open)}
                    accessibilityLabel={title}
                />
                {expanded && !disabled ? (
                    <View style={s.disclosureOptions}>
                        <InlineSegmented<T>
                            options={options}
                            value={value}
                            onChange={next => {
                                onChange(next);
                                setExpanded(false);
                            }}
                            role="radio"
                            accessibilityLabel={title}
                            disabled={disabled}
                        />
                    </View>
                ) : null}
            </View>
        );
    }
    return (
        <View style={[s.row, s.choiceRow]} testID={testID}>
            <View style={s.choiceText}>
                <View style={s.titleRow}>
                    <Text style={[s.title, disabled && s.titleDisabled]}>{title}</Text>
                    {help ? <HelpHint topic={help} quiet /> : null}
                </View>
                {description ? <Text style={s.description}>{description}</Text> : null}
            </View>
            <InlineSegmented<T>
                options={options}
                value={value}
                onChange={onChange}
                role="radio"
                accessibilityLabel={title}
                disabled={disabled}
            />
        </View>
    );
}

export const settingsSectionStyles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        section: {
            marginBottom: layout.sectionGap,
        },
        // The line before a ruled section (`ruledAbove`): 16 on either side of it, the step a
        // details sheet keeps around its lines — the section gap above is drawn back to it.
        sectionRule: {
            marginTop: spacing.base - layout.sectionGap,
            marginBottom: spacing.base,
        },
        // The group's caption (`GroupTitle`), over a list that lies on the page — on the rows'
        // own edge, with no card inset to match.
        sectionTitle: {
            marginBottom: spacing.xs,
        },
        switchSlot: {
            alignSelf: 'center',
        },
        switchValueSlot: { width: SWITCH_WIDTH, alignSelf: 'center', alignItems: 'center' },
        switchValue: { textAlign: 'center' },
        // The wallet's asset row: flat on the page, its height the list's, its edges the
        // page gutter's. The dotted line between rows is the section's to draw.
        row: {
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: spacing.sm,

            gap: spacing.md,
        },
        // A row of a list beside its page: the selection fill runs a gutter past the row's own
        // edges, its content kept on the line of the rows around it.
        selectable: {
            marginHorizontal: -spacing.md,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.control,
        },
        selected: {
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        destructiveText: {
            color: colors.status.error,
        },
        left: {
            flexDirection: 'row',
            alignItems: 'center',
            flex: 1,
            gap: spacing.md,
        },
        valueTitle: { flex: 1 },
        // The value reads as the row's answer: the caption's ink, on the trailing edge.
        value: {
            ...textStyles(colors).caption,
            flexShrink: 1,
            textAlign: 'right',
        },
        summaryValue: {
            maxWidth: rowTrailingShare.setting,
        },
        disclosureOptions: {
            alignItems: 'flex-end',
            paddingBottom: spacing.sm,
        },
        // Wraps only when the name and the switch overflow the line together.
        choiceRow: {
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            rowGap: spacing.sm,
        },
        choiceText: {
            flexGrow: 1,
            flexShrink: 0,
            gap: spacing.xs,
        },
        textContainer: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs,
        },
        titleRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        title: textStyles(colors).rowTitle,
        unselectedCheck: {
            opacity: 0,
        },
        // Disabled is ink, never opacity: the row stays readable and plainly asleep.
        titleDisabled: {
            color: colors.text.tertiary,
        },
        // The asset row's caption: the state a row carries, one line, in secondary ink.
        description: textStyles(colors).caption,
    })
);
