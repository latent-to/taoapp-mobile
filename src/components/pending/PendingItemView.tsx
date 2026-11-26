/**
 * One pending item, the operation and the announcement alike (the list rows
 * of Safe, Nova and Squads, our own account rows' shape). In the Pending list: the kind's mark in
 * the identicon's column (people for an operation, a clock for an announcement), what it does
 * with its (!), one line under it — the account it names and its progress — and on the right
 * what it asks for (READY, SIGN, WAITING…) and the chevron. As the head of the item's page: the
 * same title and status, the account as a line that copies, the progress with the kind and the
 * age. Flat: no fill, no corners, no inset of its own (2026-10-22).
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AccountInline } from '@/src/components/ui/AccountInline';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { Divider } from '@/src/components/ui/Divider';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { COPY_ADDRESS_HINT, COPY_VALUE_HINT } from '@/src/components/ui/CopyGlyph';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { FactRow, ItemHead } from '@/src/components/ui/ItemHead';
import { WarningMark } from '@/src/components/ui/WarningMark';
import { StatusBadge } from '@/src/components/ui/StatusBadge';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { truncateHash } from '@/src/lib/address-format';
import {
    FACT_TITLES,
    type ItemBadge,
    type ItemFact,
    type ItemMark,
    type ItemSubject,
    announcingDelayWords,
    type PendingKind,
} from '@/src/lib/pending-center';
import { accountSs58 } from '@/src/lib/proxy-relations';
import {
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export interface PendingItemViewProps {
    readonly mode: 'row' | 'head';
    /** The row's mark shows it; VoiceOver says it first; the head's line says it in words. */
    readonly kind: PendingKind;
    /** What the call does (`itemTitle`). */
    readonly title: string;
    /** What the call can cost, each once: a (!) right of the title for each, said aloud too. */
    readonly dangers?: readonly { readonly help: HelpTopicId; readonly text: string }[];
    /**
     * An announcement this phone has no record of: a (!) right of the title, its topic saying what to
     * do about it (`pending-veto`, `pending-unexpected`).
     */
    readonly alert?: { readonly help: HelpTopicId; readonly text: string } | null;
    readonly badge: ItemBadge;
    readonly mark: ItemMark;
    /** Its progress in words (`itemLine`): short in a row, `full` on the page. */
    readonly line: string;
    /** A row's one other account, with its name on this phone. */
    readonly subject?: (ItemSubject & { readonly label: string }) | null;
    /** The page's facts (`itemFacts`), each account with its name on this phone. */
    readonly facts?: readonly (ItemFact & { readonly label?: string })[];
    /** On the page, the amount set on the right of the title (`itemHeadline`). */
    readonly amount?: string | null;
    /** On the page, a (?) beside the title saying what kind of item this is (`help-topics`). */
    readonly help?: HelpTopicId;
    /** On the page, a block set under the facts — an operation's signatures (2026-10-22). */
    readonly afterFacts?: React.ReactNode;
    readonly onPress?: () => void;
    readonly testID?: string;
}

const KIND_GLYPH = {
    operation: 'operation',
    'announcing-operation': 'operation',
    announcement: 'announcement',
} as const;
const KIND_WORDS = {
    operation: 'Operation',
    'announcing-operation': 'Announcing operation',
    announcement: 'Announcement',
} as const;

export function PendingItemView({
    mode,
    kind,
    title,
    dangers = [],
    alert = null,
    badge,
    mark,
    line,
    subject = null,
    facts = [],
    amount = null,
    help,
    afterFacts = null,
    onPress,
    testID,
}: PendingItemViewProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const copy = useCopyValue();
    const warnings = [...dangers, ...(alert ? [alert] : [])];
    const topics = warnings.map(warning => warning.help);
    // The row as one sentence for VoiceOver: its kind first, then the call, what it can cost,
    // what it asks for, whom it names, its progress.
    const spoken = [
        KIND_WORDS[kind],
        title,
        ...warnings.map(warning => warning.text),
        badge.label.toLowerCase(),
        subject ? `${subject.word} ${subject.label}` : null,
        line,
    ]
        .filter(Boolean)
        .join(', ');

    const titleLine = (
        <View style={s.titleWords}>
            {/* Never cut: a title can carry an amount. */}
            <Text style={s.title}>{title}</Text>
            {/* One mark beside the title, whatever it warns of: several open as one panel. */}
            <WarningMark topics={topics} />
        </View>
    );

    const subjectWords = subject && (
        <>
            <Text style={s.word}>{subject.word}</Text>
            <AccountInline
                address={accountSs58(subject.account)}
                label={subject.label}
                style={s.subjectName}
            />
        </>
    );

    // A few signatories as dots; beyond them the words' "k of n" says it alone.
    const progressMark =
        mark?.kind === 'dots' && mark.total <= MAX_DOTS ? (
            <View style={s.dots}>
                {Array.from({ length: mark.total }, (_, at) => (
                    <View key={at} style={[s.dot, at < mark.filled && s.dotFilled]} />
                ))}
            </View>
        ) : mark?.kind === 'bar' ? (
            <View style={s.track}>
                <View style={[s.fill, { width: `${Math.round(mark.fraction * 100)}%` }]} />
            </View>
        ) : null;

    const status = <StatusBadge label={badge.label} variant={badge.tone} />;

    if (mode === 'head') {
        // The page reads top to bottom: what it does and how much, then its kind and what
        // it asks for beside it, what it names, where it stands. Each part is reached on its own.
        return (
            <ItemHead
                mark={<AccountListMark glyph={KIND_GLYPH[kind]} />}
                title={title}
                warnings={topics}
                amount={amount}
                {...(testID ? { testID } : {})}
                status={
                    // Its kind, its (?) — what this kind of item is — and what it asks for: one
                    // element to VoiceOver ("Announcement, ready") where no (?) sits between them.
                    <View
                        style={s.statusLine}
                        accessible={!help}
                        {...(!help && {
                            accessibilityLabel: `${KIND_WORDS[kind]}, ${badge.label}`,
                        })}
                    >
                        <Text style={s.kind}>{KIND_WORDS[kind]}</Text>
                        {help && <HelpHint topic={help} glyph="question" quiet />}
                        {status}
                    </View>
                }
            >
                {/* What it names, set off from what it does — as in the mockup. */}
                <Divider />
                <View>
                    {facts.map(fact =>
                        'account' in fact ? (
                            <FactRow
                                key={`${fact.word}-${fact.account}`}
                                role={FACT_TITLES[fact.word]}
                                account={{
                                    address: accountSs58(fact.account),
                                    label: fact.label ?? '',
                                }}
                                onPress={() => void copy(accountSs58(fact.account))}
                                accessibilityLabel={`${FACT_TITLES[fact.word]} ${fact.label ?? ''}`}
                                accessibilityHint={COPY_ADDRESS_HINT}
                                {...(testID ? { testID: `${testID}-fact-${fact.word}` } : {})}
                            />
                        ) : fact.word === 'call' ? (
                            // What is announced: its name when this phone holds it, its hash
                            // always — copied whole by a tap. Before it runs, only its hash is
                            // anywhere — not a gap to name as "unknown".
                            <FactRow
                                key={`call-${fact.callHash}`}
                                role={FACT_TITLES.call}
                                value={fact.title ?? truncateHash(fact.callHash)}
                                lines={1}
                                onPress={() => void copy(fact.callHash, 'Call hash copied')}
                                accessibilityLabel={`${FACT_TITLES.call} ${fact.title ?? 'a call by its hash'}`}
                                accessibilityHint={COPY_VALUE_HINT}
                                {...(testID ? { testID: `${testID}-fact-call` } : {})}
                            />
                        ) : fact.word === 'delay' ? (
                            <FactRow
                                key="delay"
                                role={FACT_TITLES.delay}
                                help="pending-announce-call"
                                value={announcingDelayWords(fact.delay)}
                                accessibilityLabel={`${FACT_TITLES.delay} ${announcingDelayWords(fact.delay)}`}
                            />
                        ) : fact.word === 'wait' ? (
                            <FactRow
                                key="wait"
                                role={FACT_TITLES.wait}
                                value={`${fact.time} · ${fact.left}`}
                                accessibilityLabel={`${FACT_TITLES.wait} ${fact.time}, ${fact.left}`}
                            />
                        ) : (
                            <FactRow
                                key={`on-${fact.netuid}`}
                                role={FACT_TITLES.on}
                                before={<SubnetLogo netuid={fact.netuid} size="sm" />}
                                value={fact.label ?? `SN ${fact.netuid}`}
                                lines={1}
                                accessibilityLabel={`${FACT_TITLES.on} ${fact.label ?? fact.netuid}`}
                            />
                        )
                    )}
                </View>
                {/* A line over the signatures, as over every block the page sets apart. */}
                {afterFacts && <Divider />}
                {afterFacts}
                {/* Where it stands, set off from what it names. */}
                <Divider />
                {mark?.kind === 'bar' ? (
                    <View style={s.trackWide}>
                        <View style={[s.fill, { width: `${Math.round(mark.fraction * 100)}%` }]} />
                    </View>
                ) : null}
                <View style={s.meta}>
                    {/* No dots on the page: its signatures are listed above (2026-10-22). */}
                    <Text style={s.line}>{line}</Text>
                </View>
            </ItemHead>
        );
    }

    return (
        <TouchableOpacity
            style={s.row}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={spoken}
            {...(testID ? { testID } : {})}
        >
            <AccountListMark glyph={KIND_GLYPH[kind]} />
            <View style={s.body}>
                {titleLine}
                {/* One line: the account's name gives way first, the progress stays whole. */}
                <View style={s.metaOne}>
                    {subject && (
                        <>
                            {subjectWords}
                            <Text style={s.word}>·</Text>
                        </>
                    )}
                    {progressMark}
                    <Text style={s.lineOne} numberOfLines={1}>
                        {line}
                    </Text>
                </View>
            </View>
            {status}
            <Icon name="open" role="control" color={colors.text.tertiary} />
        </TouchableOpacity>
    );
}

const DOT = spacing.xs + spacing.xxs;
/** More signatories than this read as "k of n" alone: a row of dots would push the line out. */
const MAX_DOTS = 10;
const TRACK = spacing.xs;

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.md,
        },
        statusLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        kind: { ...textStyles(colors).caption, color: colors.text.secondary },
        trackWide: {
            height: TRACK,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.tertiary,
            overflow: 'hidden',
        },
        body: { flex: 1, gap: spacing.xs },
        titleWords: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            flexShrink: 1,
        },
        title: { ...textStyles(colors).rowTitle, flexShrink: 1 },
        meta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        metaOne: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            overflow: 'hidden',
        },
        word: { ...textStyles(colors).caption, color: colors.text.tertiary },
        subjectName: { ...textStyles(colors).caption, color: colors.text.secondary },
        dots: { flexDirection: 'row', gap: spacing.xxs },
        dot: {
            width: DOT,
            height: DOT,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.tertiary,
        },
        dotFilled: { backgroundColor: colors.accent.primary },
        track: {
            width: spacing.xl,
            height: TRACK,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.tertiary,
            overflow: 'hidden',
        },
        fill: {
            height: TRACK,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.accent.primary,
        },
        line: { ...textStyles(colors).caption, color: colors.text.secondary, flexShrink: 1 },
        lineOne: { ...textStyles(colors).caption, color: colors.text.secondary, flexShrink: 0 },
    })
);
