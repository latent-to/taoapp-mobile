/**
 * The route chooser's body: one question per page — "who signs for X?" — with the account rows
 * that answer it, or every route in one flat list. The target account heads it with the
 * `Steps | List` switch; the picked row wears the list's tint. What it draws comes from the
 * draft (`useRouteDraft`); nothing reaches the host until the footer's primary button.
 */
import React, { useEffect, useRef } from 'react';
import {
    AccessibilityInfo,
    findNodeHandle,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type TextInstance,
} from 'react-native';
import Animated, {
    FadeIn,
    ReduceMotion,
    SlideInRight,
    useReducedMotion,
} from 'react-native-reanimated';
import { Icon } from '@/src/components/icons';
import { CallPath } from '@/src/components/proxy/CallPath';
import { useChooserStacks } from '@/src/components/proxy/RouteChooserFooter';
import { RouteCollapsed, routeSpoken } from '@/src/components/proxy/RouteLine';
import { AccountBadge, BadgePill, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { InlineSegmented } from '@/src/components/ui/InlineSegmented';
import type { ChooserFace, RouteDraft } from '@/src/hooks/useRouteDraft';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { ProxyMarkOf } from '@/src/hooks/useProxyMarks';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { proxyTypeDescription } from '@/src/lib/proxy-type-descriptions';
import { accountSs58, type PublicKeyHex } from '@/src/lib/proxy-relations';
import { pathLinkWords } from '@/src/lib/call-path';
import {
    optionLink,
    optionNote,
    type ChooserOption,
    type RouteListRow,
} from '@/src/lib/route-chooser';
import type { FoldEdgeKind } from '@/src/lib/route-fold';
import type { StoredWallet } from '@/src/types/wallet';
import {
    alpha,
    componentSizes,
    iconSizes,
    sheetPushMs,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const FACES = [
    { value: 'steps' as const, label: 'Steps', testID: 'route-chooser-face-steps' },
    { value: 'list' as const, label: 'List', testID: 'route-chooser-face-list' },
];

/** The topic that explains a branch no chain goes through. */
const STATE_HELP: Partial<Record<FoldEdgeKind, HelpTopicId>> = {
    'dead-end': 'route-dead-end',
    unread: 'route-not-checked',
    'depth-capped': 'route-depth-cap',
};

export interface RouteChooserBodyProps {
    readonly draft: RouteDraft;
    /** The account signed for: the row the chooser leads with. */
    readonly target: PublicKeyHex;
    readonly labelOf: (account: PublicKeyHex) => string;
    /** The account's row on this phone, for its badge; null when it has none here. */
    readonly walletOf: (account: PublicKeyHex) => StoredWallet | null;
    readonly proxyMarkOf: ProxyMarkOf;
    /** Account details opened without a default: "No default · you choose at each signing". */
    readonly noDefaultLine?: boolean;
    /** A branch not fully read is read again. */
    readonly onRetry?: () => void;
    /** Where the picked row stands in the body, to scroll it into view. */
    readonly onSelectedLayout?: (y: number) => void;
    readonly disabled?: boolean;
    /** The scrub with nothing left to walk up: the host's way out. */
    readonly onEscape?: () => void;
    /** At large text the footer's outcome and toggle come here, at the end. */
    readonly tail?: React.ReactNode;
    readonly testID?: string;
}

export function RouteChooserBody({
    draft,
    target,
    labelOf,
    walletOf,
    proxyMarkOf,
    noDefaultLine = false,
    onRetry,
    onSelectedLayout,
    onEscape,
    disabled = false,
    tail,
    testID = 'route-chooser',
}: RouteChooserBodyProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const reducedMotion = useReducedMotion();
    const page = draft.page;
    const question = useRef<TextInstance>(null);
    // Where the rows stand inside the body: the page under the header, the rows in the page.
    const pageTop = useRef(0);
    const listTop = useRef(0);
    const rowTop = (y: number) => pageTop.current + listTop.current + y;
    // The first page shows itself still; a page after it pushes in.
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
    }, []);

    const stacks = useChooserStacks();
    // The short fade is the reduced form of the push: it still plays.
    const entering = reducedMotion
        ? FadeIn.duration(sheetPushMs).reduceMotion(ReduceMotion.Never)
        : SlideInRight.duration(sheetPushMs);

    // A new page or face, once the chooser is open: VoiceOver lands on its question.
    const shown = useRef(false);
    useEffect(() => {
        if (!shown.current) {
            shown.current = true;
            return;
        }
        const node = question.current ? findNodeHandle(question.current) : null;
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, [page?.level, draft.face]);

    // A pick says what it changed: the outcome, once per new one.
    const said = useRef<string | null | undefined>(undefined);
    const outcomeWords = draft.outcome?.words ?? null;
    useEffect(() => {
        if (said.current !== undefined && outcomeWords && said.current !== outcomeWords) {
            AccessibilityInfo.announceForAccessibility(outcomeWords);
        }
        said.current = outcomeWords;
    }, [outcomeWords]);

    const badgeOf = (account: PublicKeyHex) => {
        const wallet = walletOf(account);
        return wallet ? <AccountBadge wallet={wallet} proxyMark={proxyMarkOf(wallet)} /> : null;
    };

    // A row said as it reads, its default pill and its link included.
    const spokenRow = (account: PublicKeyHex, isDefault: boolean, note: string | null) => {
        const wallet = walletOf(account);
        return [
            labelOf(account),
            wallet
                ? accountBadgeSpeech({ wallet, form: 'icon', proxyMark: proxyMarkOf(wallet) })
                : null,
            isDefault ? 'default' : null,
            note,
        ]
            .filter(Boolean)
            .join(', ');
    };
    // The link as it is spoken: "Any proxy, delay 7,200 blocks".
    const spokenLinkOf = (option: ChooserOption, selected: boolean) => {
        const only =
            option.kind === 'delegate' && option.types.length === 1 ? option.types[0] : null;
        return only && only.hop.kind === 'proxy'
            ? pathLinkWords(only.hop, 'spoken')
            : optionNote(option, selected);
    };

    // The name with the default's pill beside it; the row still says the name.
    const nameWithDefault = (account: PublicKeyHex, quiet: boolean) => (
        <View style={s.nameLine}>
            <Text style={[s.name, quiet && s.quiet]} numberOfLines={1}>
                {labelOf(account)}
            </Text>
            <BadgePill label="Default" />
        </View>
    );

    const segments = (
        <InlineSegmented<ChooserFace>
            options={FACES}
            value={draft.face}
            onChange={draft.setFace}
            role="button"
            accessibilityLabel="Show routes as"
            disabled={disabled}
        />
    );

    const header = (
        <View style={s.header}>
            {/* The row is one element; the switch stands beside it, reached on its own. */}
            <View style={stacks ? s.targetStacked : s.target}>
                <View style={s.targetRow}>
                    <AccountListRow
                        flush="both"
                        address={accountSs58(target)}
                        label={labelOf(target)}
                        badge={badgeOf(target)}
                        testID={`${testID}-target`}
                    />
                </View>
                {segments}
            </View>
            {noDefaultLine && <Text style={s.status}>No default · you choose at each signing</Text>}
            {page?.fixed ? (
                <View style={s.fixed}>
                    <Icon name="locked" role="inline" />
                    <Text style={s.fixedWords}>{`As ${labelOf(page.fixed)} · set in Pending`}</Text>
                </View>
            ) : null}
        </View>
    );

    const optionRow = (option: ChooserOption, level: number) => {
        const selected = page?.taken?.key === option.key;
        const unread = option.retry;
        const reason = option.selectable ? null : option.reason;
        // The link stands in the card's right column; at large type it goes under the name.
        const note = reason ?? (stacks ? optionNote(option, selected) : null);
        const link = reason || stacks ? null : optionLink(option, selected);
        // An account with no key here signs only through the next level: its row leads there.
        const leads = option.kind !== 'own-key' && !option.keyHere && option.types.length === 1;
        const onPress = disabled
            ? undefined
            : unread
              ? onRetry
              : option.selectable
                ? () => {
                      draft.pick(level, option);
                      if (leads) draft.showLevel(level + 1);
                  }
                : undefined;
        return (
            <View
                key={option.key || 'own-key'}
                onLayout={
                    selected && onSelectedLayout
                        ? event => onSelectedLayout(rowTop(event.nativeEvent.layout.y))
                        : undefined
                }
            >
                <AccountListRow
                    address={accountSs58(option.account)}
                    label={labelOf(option.account)}
                    badge={badgeOf(option.account)}
                    accessibilityLabel={spokenRow(
                        option.account,
                        page?.defaultKey === option.key,
                        reason ?? spokenLinkOf(option, selected)
                    )}
                    {...(page?.defaultKey === option.key
                        ? { labelContent: nameWithDefault(option.account, !option.selectable) }
                        : {})}
                    {...(note ? { note } : {})}
                    {...(reason && STATE_HELP[option.state]
                        ? { noteHelp: STATE_HELP[option.state] }
                        : {})}
                    selected={selected}
                    disabled={!option.selectable && !unread}
                    {...(onPress ? { onPress } : {})}
                    accessibilityRole={leads ? 'button' : 'radio'}
                    {...(leads ? { accessibilityHint: 'Shows who signs for it' } : {})}
                    accessibilityState={{
                        ...(leads ? {} : { checked: selected }),
                        disabled: !option.selectable && !unread,
                    }}
                    trailing={
                        <View style={s.optionTrail}>
                            {link && (link.type || link.delay) ? (
                                // Two lines beside the name's two: every card the same height.
                                <View style={s.link} accessibilityElementsHidden>
                                    <Text style={s.linkWords} numberOfLines={1}>
                                        {link.type ?? ' '}
                                    </Text>
                                    <Text style={s.linkWords} numberOfLines={1}>
                                        {link.delay ?? ' '}
                                    </Text>
                                </View>
                            ) : null}
                            {leads ? (
                                <Icon name="open" role="control" />
                            ) : (
                                // Always laid out, drawn only when picked: nothing moves.
                                <CheckMark shown={selected} />
                            )}
                        </View>
                    }
                    testID={`${testID}-option-${option.key || 'own'}`}
                />
                {selected && option.types.length > 1 && (
                    <View style={s.types} accessibilityRole="radiogroup">
                        {option.types.map((type, at) => {
                            const chosen = at === page?.taken?.type;
                            const caption = proxyTypeDescription(type.proxyType);
                            return (
                                <TouchableOpacity
                                    key={`${type.proxyType}-${type.delay}`}
                                    style={s.typeRow}
                                    onPress={
                                        disabled || !type.live
                                            ? undefined
                                            : () => draft.pick(level, option, at)
                                    }
                                    disabled={disabled || !type.live}
                                    accessibilityRole="radio"
                                    accessibilityState={{
                                        checked: chosen,
                                        disabled: disabled || !type.live,
                                    }}
                                    testID={`${testID}-type-${type.proxyType}`}
                                >
                                    <CheckMark shown={chosen} />
                                    <View style={s.typeBody}>
                                        <Text style={[s.typeTitle, !type.live && s.quiet]}>
                                            {pathLinkWords(type.hop)}
                                        </Text>
                                        {type.reason ? (
                                            <Text style={s.typeCaption}>{type.reason}</Text>
                                        ) : caption ? (
                                            <Text style={s.typeCaption}>{caption}</Text>
                                        ) : null}
                                    </View>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                )}
            </View>
        );
    };

    // The list's two sections, titled only when both stand: one list needs no name.
    const unavailableFold = (count: number, open: boolean, forced = false) =>
        count > 0 && (
            <>
                <AccountListDivider />
                {forced ? (
                    // Nothing else to show: the section stands open, a heading, not a control.
                    <View style={s.section}>
                        <GroupTitle title={`Unavailable (${count})`} />
                    </View>
                ) : (
                    <TouchableOpacity
                        style={s.section}
                        onPress={disabled ? undefined : draft.toggleUnavailable}
                        disabled={disabled}
                        accessibilityRole="button"
                        accessibilityLabel={`Unavailable, ${count}`}
                        accessibilityState={{ expanded: open }}
                        testID={`${testID}-unavailable`}
                    >
                        <GroupTitle
                            title={`Unavailable (${count})`}
                            trailing={
                                <View style={s.expand}>
                                    <Icon name={open ? 'collapse' : 'expand'} role="control" />
                                </View>
                            }
                        />
                    </TouchableOpacity>
                )}
                {open && <AccountListDivider />}
            </>
        );

    const withDividers = (rows: React.ReactNode[]) =>
        rows.map((row, at) => (
            <React.Fragment key={at}>
                {at > 0 && <AccountListDivider />}
                {row}
            </React.Fragment>
        ));

    const steps = page && (
        <Animated.View
            key={`level-${page.level}`}
            entering={mounted.current ? entering : undefined}
            style={s.page}
            onLayout={event => {
                pageTop.current = event.nativeEvent.layout.y;
            }}
        >
            {page.crumbs.length > 1 && (
                <View style={s.crumbs}>
                    {page.crumbs.map((crumb, at) => {
                        const last = at === page.crumbs.length - 1;
                        return (
                            <React.Fragment key={crumb.level}>
                                {at > 0 && <Icon name="open" role="inline" />}
                                {last ? (
                                    <Text style={s.crumbHere}>{labelOf(crumb.account)}</Text>
                                ) : (
                                    <TouchableOpacity
                                        style={s.crumb}
                                        onPress={() => draft.showLevel(crumb.level)}
                                        accessibilityRole="button"
                                        accessibilityHint="Shows who signs for it"
                                        testID={`${testID}-crumb-${crumb.level}`}
                                    >
                                        <Text style={s.crumbWords}>{labelOf(crumb.account)}</Text>
                                    </TouchableOpacity>
                                )}
                            </React.Fragment>
                        );
                    })}
                </View>
            )}
            <View>
                <Text ref={question} style={s.question} accessibilityRole="header">
                    {page.question}
                </Text>
                {page.subtitle && <Text style={s.subtitle}>{page.subtitle}</Text>}
            </View>
            <View
                onLayout={event => {
                    listTop.current = event.nativeEvent.layout.y;
                }}
            >
                {withDividers(page.live.map(option => optionRow(option, page.level)))}
            </View>
            {page.next && (
                <TouchableOpacity
                    style={s.door}
                    onPress={() => draft.showLevel(page.next!.level)}
                    accessibilityRole="button"
                    testID={`${testID}-next`}
                >
                    <Text style={s.doorWords}>
                        {page.next.signer
                            ? `Next: ${labelOf(page.next.signer)} signs for ${labelOf(page.next.for)}`
                            : `Next: who signs for ${labelOf(page.next.for)}`}
                    </Text>
                    <Icon name="open" role="control" tone="accent" />
                </TouchableOpacity>
            )}
            {page.live.length === 0 && (
                // The steps show who can sign; why the others cannot is the list's to say.
                <TouchableOpacity
                    style={s.door}
                    onPress={() => draft.setFace('list')}
                    accessibilityRole="button"
                    accessibilityHint="Shows every route and why it cannot sign"
                    testID={`${testID}-none-here`}
                >
                    <Text style={s.noneWords}>Nothing here can sign now</Text>
                    <Icon name="open" role="control" />
                </TouchableOpacity>
            )}
        </Animated.View>
    );

    const listRow = (row: RouteListRow) => {
        const open = draft.openRow === row.key;
        const dim = row.reason !== null;
        return (
            <View
                key={row.key}
                style={[s.listRow, row.selected && s.listRowSelected]}
                onLayout={
                    row.selected && onSelectedLayout
                        ? event => onSelectedLayout(rowTop(event.nativeEvent.layout.y))
                        : undefined
                }
            >
                <View style={s.listHead}>
                    <TouchableOpacity
                        style={s.listPick}
                        onPress={
                            disabled
                                ? undefined
                                : row.retry
                                  ? onRetry
                                  : dim
                                    ? undefined
                                    : () => draft.pickRow(row)
                        }
                        disabled={disabled || (dim && !row.retry)}
                        accessibilityRole="radio"
                        // The whole route said, then how it signs or why it cannot.
                        accessibilityLabel={[
                            routeSpoken(row.hops, row.accounts, labelOf),
                            dim
                                ? row.reason
                                : [row.linkWords, row.outcome?.words].filter(Boolean).join(', '),
                            row.isDefault ? 'default' : null,
                        ]
                            .filter(Boolean)
                            .join('. ')}
                        accessibilityState={{ checked: row.selected, disabled: dim && !row.retry }}
                        testID={`${testID}-row-${row.key}`}
                    >
                        <View style={s.listText}>
                            {/* One line, as the default signer's: the names give way. */}
                            <View style={s.pathLine}>
                                <RouteCollapsed
                                    accounts={row.accounts}
                                    labelOf={labelOf}
                                    quiet={dim}
                                />
                                {row.isDefault && <BadgePill label="Default" />}
                            </View>
                            {/* The second line: how it signs, or why it cannot — one line, the
                                words give way to the marks beside them. */}
                            <View style={s.listMeta}>
                                <Text
                                    style={[dim ? s.reason : s.listWords, s.metaWords]}
                                    numberOfLines={1}
                                >
                                    {dim
                                        ? row.reason
                                        : [row.linkWords, row.outcome?.words]
                                              .filter(Boolean)
                                              .join(' · ')}
                                </Text>
                                {dim && row.help ? <HelpHint topic={row.help} /> : null}
                                {row.outcome?.secondOperation && (
                                    <BadgePill label="Opens a second operation" />
                                )}
                            </View>
                        </View>
                        <CheckMark shown={row.selected} />
                    </TouchableOpacity>
                    {row.hops.length < 2 ? (
                        // Nothing hidden to show: the place is kept, so the checks stand in line.
                        <View style={s.expand} importantForAccessibility="no-hide-descendants" />
                    ) : (
                        <TouchableOpacity
                            style={s.expand}
                            onPress={() => draft.toggleRow(row.key)}
                            accessibilityRole="button"
                            accessibilityLabel={
                                open ? 'Hide the whole route' : 'Show the whole route'
                            }
                            accessibilityState={{ expanded: open }}
                            testID={`${testID}-expand-${row.key}`}
                        >
                            <Icon name={open ? 'collapse' : 'expand'} role="control" />
                        </TouchableOpacity>
                    )}
                </View>
                {open && (
                    <View style={s.whole}>
                        <CallPath
                            hops={row.hops}
                            accounts={row.accounts}
                            labelOf={labelOf}
                            title={null}
                            testID={`${testID}-path-${row.key}`}
                        />
                    </View>
                )}
            </View>
        );
    };

    const list = (
        <Animated.View
            key="list"
            entering={mounted.current ? entering : undefined}
            style={s.page}
            onLayout={event => {
                pageTop.current = event.nativeEvent.layout.y;
            }}
        >
            <Text ref={question} style={s.srOnly} accessibilityRole="header">
                Every route
            </Text>
            <View
                onLayout={event => {
                    listTop.current = event.nativeEvent.layout.y;
                }}
            >
                {draft.list.available.length > 0 && draft.list.unavailable.length > 0 && (
                    <View style={s.section}>
                        <GroupTitle title="Available" />
                    </View>
                )}
                {withDividers(draft.list.available.map(listRow))}
            </View>
            {unavailableFold(
                draft.list.unavailable.length,
                draft.unavailableOpen,
                draft.list.openUnavailable
            )}
            {draft.unavailableOpen && withDividers(draft.list.unavailable.map(listRow))}
        </Animated.View>
    );

    return (
        <View
            style={s.wrap}
            // The two-finger scrub walks up a level before the sheet closes.
            onAccessibilityEscape={() => {
                if (!draft.back()) onEscape?.();
            }}
            testID={testID}
        >
            {header}
            {draft.face === 'list' ? list : steps}
            {tail}
        </View>
    );
}

const markRoom = StyleSheet.create({
    room: { width: iconSizes.control, height: iconSizes.control },
});

/** The pick's mark, or the room it takes, so a row never moves when it is picked. */
function CheckMark({ shown }: { shown: boolean }) {
    return shown ? (
        <Icon name="done" role="control" tone="accent" />
    ) : (
        <View style={markRoom.room} />
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        wrap: { gap: spacing.sm },
        header: { gap: spacing.xs },
        target: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        targetStacked: { gap: spacing.sm, alignItems: 'flex-start' },
        targetRow: { flex: 1, alignSelf: 'stretch' },
        nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        name: { ...textStyles(colors).rowTitle, flexShrink: 1 },
        status: { ...textStyles(colors).label },
        page: { gap: spacing.sm },
        fixed: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
        },
        fixedWords: { ...textStyles(colors).caption, color: colors.text.tertiary },
        crumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xxs },
        crumb: { minHeight: componentSizes.touchTarget, justifyContent: 'center' },
        crumbWords: { ...textStyles(colors).caption, color: colors.accent.subtle },
        crumbHere: { ...textStyles(colors).caption, color: colors.text.tertiary },
        question: { ...textStyles(colors).h3 },
        subtitle: { ...textStyles(colors).label },
        types: { paddingBottom: spacing.sm },
        typeRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: componentSizes.touchTarget,
            paddingHorizontal: spacing.md,
        },
        typeBody: { flex: 1, gap: spacing.xxs },
        typeTitle: { ...textStyles(colors).caption, color: colors.text.primary },
        typeCaption: { ...textStyles(colors).label },
        quiet: { color: colors.text.tertiary },
        door: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
        },
        doorWords: { ...textStyles(colors).caption, color: colors.accent.subtle },
        // A section's title stands in the rows' inset, its chevron in their chevron column.
        section: {
            minHeight: componentSizes.touchTarget,
            justifyContent: 'center',
            paddingLeft: spacing.md,
        },
        listRow: { borderRadius: layout.radius.control },
        // Selection overpaints the row with the list's tint: nothing moves by a pixel.
        listRowSelected: { backgroundColor: colors.accent.primary + alpha.tint },
        listHead: { flexDirection: 'row', alignItems: 'center' },
        listPick: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.sm,
            paddingLeft: spacing.md,
        },
        listText: { flex: 1, gap: spacing.xs },
        listMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        metaWords: { flexShrink: 1 },
        pathLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        listWords: { ...textStyles(colors).label },
        reason: { ...textStyles(colors).label },
        expand: {
            width: componentSizes.touchTarget,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        whole: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
        optionTrail: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        link: { alignItems: 'flex-end', gap: spacing.xxs },
        linkWords: { ...textStyles(colors).label, textAlign: 'right' },
        noneWords: { ...textStyles(colors).caption, color: colors.text.tertiary, flex: 1 },
        srOnly: { height: 0, opacity: 0 },
    })
);
