/**
 * Activity: everything signed on this phone, on the network in view, newest first — the
 * journal's open entries still CHECKING, then the settled verdicts. A row opens its details
 * sheet, and so does a tapped toast or notification about it (`openActivity`); the scope the
 * page covers is the header's (?) (`help-topics.ts` "activity").
 */
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
    useIsFocused,
    useNavigation,
    useRoute,
    type NavigationProp,
    type RouteProp,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomModal } from '@/src/components/BottomModal';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootPadding } from '@/src/components/savant/savant-dock-state';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { AccountInline, inlineMarkSize } from '@/src/components/ui/AccountInline';
import { AmountText } from '@/src/components/ui/AmountText';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { ItemHead } from '@/src/components/ui/ItemHead';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { StatusBadge } from '@/src/components/ui/StatusBadge';
import { DetailsAccountRow, DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import { Icon } from '@/src/components/icons';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { accountLabelOf } from '@/src/lib/account-label';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import type { TransactionActivityKind } from '@/src/lib/transaction-activity';
import { groupThousands } from '@/src/lib/group-thousands';
import { truncateHash } from '@/src/lib/address-format';
import { raoToTaoString } from '@/src/lib/swap/amount';
import { formatTimestamp } from '@/src/lib/transaction-utils';
import {
    activityGlyph,
    activityRows,
    activityRowsOf,
    actsForOf,
    submittedAtOf,
    type ActivityRow,
} from '@/src/lib/activity-feed';
import {
    readPendingTransactions,
    subscribeToPendingTransactions,
} from '@/src/lib/pending-transactions';
import {
    readSettledTransactions,
    subscribeToSettledTransactions,
} from '@/src/lib/settled-transactions';
import { getPresentSheets, subscribeSheets } from '@/src/lib/sheet-presence';
import {
    CHECKING_BADGE,
    activityBadge,
    activityTitle,
    sentTitle,
    storyOfEntry,
    verdictCopy,
    type TransactionStory,
    type TransactionVerdict,
} from '@/src/lib/transaction-copy';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    componentSizes,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** The group caption over a sheet's subject rows, by what the transaction is. */
const SUBJECT_CAPTIONS: Record<TransactionStory['kind'], string> = {
    send: 'Transfer',
    swap: 'Swap',
    basket: 'Basket buy',
    claim: 'Root claim',
    identity: 'Identity',
    site: 'Site',
    lock: 'Lock',
};

/** The notice's tone under a verdict that was short of confirmed. */
const NOTICE_TONES: Partial<Record<TransactionVerdict, 'info' | 'warning' | 'error'>> = {
    did_not_happen: 'error',
    unknown: 'warning',
    opened: 'info',
    approved: 'info',
    announced: 'info',
};

/** This page's details sheet, told from every other sheet on record (`sheet-presence`). */
const ACTIVITY_SHEET = 'activity';

/** The figure the row and the sheet's head carry, from the story's own rao. */
const amountOf = (story: TransactionStory): string | null =>
    story.amount
        ? `${groupThousands(raoToTaoString(story.amount.rao))} ${story.amount.unit}`
        : null;

function rowParts(row: ActivityRow) {
    if (row.state === 'checking') {
        const { entry } = row;
        return {
            key: `checking-${entry.id}`,
            kind: entry.kind,
            accountChange: entry.accountChange,
            story: storyOfEntry(entry),
            badge: CHECKING_BADGE,
            extrinsicHash: entry.extrinsicHash,
            wrapperHash: entry.wrapperHash,
            summary: entry.summary,
            submittedAt: entry.submittedAt,
            verdict: null,
            reason: undefined,
            blockNumber: undefined,
            extrinsicIndex: undefined,
        };
    }
    const { record } = row;
    return {
        key: `settled-${record.extrinsicHash}`,
        kind: record.kind,
        accountChange: record.accountChange,
        story: storyOfEntry(record),
        badge: activityBadge(record.verdict),
        extrinsicHash: record.extrinsicHash,
        wrapperHash: record.wrapperHash,
        summary: record.summary,
        submittedAt: record.submittedAt,
        verdict: record.verdict,
        reason: record.reason,
        blockNumber: record.blockNumber,
        extrinsicIndex: record.extrinsicIndex,
    };
}

/** The Activity route: the whole journal, its asked row taken off the route once read. */
export function ActivityScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const askedHash = useRoute<RouteProp<RootStackParamList, 'Activity'>>().params?.open;
    const takeAsk = useCallback(() => navigation.setParams({ open: undefined }), [navigation]);
    return (
        <ActivityPage
            askedHash={askedHash}
            onAskTaken={takeAsk}
            onBack={() => navigation.goBack()}
        />
    );
}

/** What a form's own Activity beside it keeps (`activityRowsOf`), and what it says when empty. */
export type ActivityOnly = {
    readonly kinds: readonly TransactionActivityKind[];
    readonly account: string | null;
    readonly empty: string;
};

/**
 * The Activity page. The route draws it whole; on a window with room Swap and Send draw it
 * beside their form, kept to the form's own kind for the account in view (`only`), over the tab
 * bar where Savant floats (`foot`).
 */
export function ActivityPage({
    askedHash,
    onAskTaken,
    onBack,
    only,
    foot = 'safe',
}: {
    askedHash?: string;
    onAskTaken?: () => void;
    onBack?: () => void;
    only?: ActivityOnly;
    foot?: 'safe' | 'savant';
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const insets = useSafeAreaInsets();
    const { generation } = useNetwork();
    const { wallets } = useWallet();
    const { resolveNow } = usePendingTransactions();
    const labelOf = useMemo(() => accountLabelOf(wallets), [wallets]);

    // Each read and the open sheet carry the network they were read on, and show only on it:
    // after a switch, nothing of the network left is drawn while the new one is being read.
    // `seq`: which read it is, so an ask is decided only by a read started after it.
    const [read, setRead] = useState<{
        generation: number;
        rows: ActivityRow[];
        seq: number;
    } | null>(null);
    const [failedOn, setFailedOn] = useState<number | null>(null);
    const [pulling, setPulling] = useState(false);
    const [opened, setOpened] = useState<{ generation: number; row: ActivityRow } | null>(null);
    const rows = read?.generation === generation ? read.rows : null;
    // What the page lists: everything, or beside a form only that form's own rows.
    const shownRows = rows && only ? activityRowsOf(rows, only.kinds, only.account) : rows;
    const savantFoot = useSavantFootPadding(spacing.xl, foot === 'savant');
    const readFailed = failedOn === generation;
    // The sheet follows its transaction: settled while open, it shows the verdict; gone from
    // the list, it keeps the row it was opened with.
    const openRow =
        opened?.generation === generation
            ? (rows?.find(
                  row => rowParts(row).extrinsicHash === rowParts(opened.row).extrinsicHash
              ) ?? opened.row)
            : null;

    // The latest read wins: one started on the previous network and answering late is dropped.
    const loadSeq = useRef(0);
    const load = useCallback(async () => {
        const seq = ++loadSeq.current;
        try {
            const scope = captureNetworkCacheScope();
            const [entries, settled] = await Promise.all([
                readPendingTransactions(scope, { strict: true }),
                readSettledTransactions(scope, { strict: true }),
            ]);
            if (seq !== loadSeq.current) return;
            setFailedOn(null);
            setRead({ generation, rows: activityRows(entries, settled), seq });
        } catch {
            // An unreadable store is said as a failure with Retry, never as "no transactions".
            if (seq === loadSeq.current) setFailedOn(generation);
        }
        // A network switch changes `generation`, and with it this read.
    }, [generation]);

    useEffect(() => {
        void load();
        // Both stores say when they change; a network switch changes `load` itself.
        const unsubscribeJournal = subscribeToPendingTransactions(() => void load());
        const unsubscribeSettled = subscribeToSettledTransactions(() => void load());
        return () => {
            unsubscribeJournal();
            unsubscribeSettled();
        };
    }, [load]);
    // Opening the page gives every open entry a fresh chance at its verdict.
    // Only the page itself: beside a form it is drawn on every visit to Swap, and a chain read
    // on each would follow the person around (a pull still asks).
    const besideForm = only !== undefined;
    useEffect(() => {
        if (besideForm) return;
        void resolveNow();
    }, [resolveNow, generation, besideForm]);

    // A row asked from outside — a tapped toast or notification — is taken off the route at once,
    // so going back and forth never opens it twice, and kept here until a read started after it
    // answers (`afterRead`): one begun before may predate the row. That read is of the network in
    // view, whichever it is by then — a switch reads again, and its list is the answer.
    const [asked, setAsked] = useState<{ hash: string; afterRead: number } | null>(null);
    useEffect(() => {
        if (askedHash === undefined) return;
        setAsked({ hash: askedHash, afterRead: loadSeq.current + 1 });
        onAskTaken?.();
        void load();
    }, [askedHash, onAskTaken, load]);
    // One sheet at a time: the row opens once no other sheet stands — the one of the page the
    // tap came from closes in a moment; a site's request waits for its answer. Only while this
    // page is in view: left (another page, another sheet's own screen back), the ask is dropped,
    // and a row tapped here answers it instead.
    const focused = useIsFocused();
    const sheets = useSyncExternalStore(subscribeSheets, getPresentSheets, getPresentSheets);
    const stageFree = sheets.every(sheet => sheet.owner === ACTIVITY_SHEET);
    useEffect(() => {
        if (asked === null) return;
        // Asked on a network since left: its row is not on this one.
        if (!focused) return setAsked(null);
        if (rows === null || read === null || read.seq < asked.afterRead) return;
        const row = rows.find(candidate => rowParts(candidate).extrinsicHash === asked.hash);
        // Not in a read made after the ask (another network's, or gone): the list is the answer.
        if (row === undefined) return setAsked(null);
        if (!stageFree) return;
        setAsked(null);
        setOpened({ generation, row });
    }, [asked, rows, read, generation, focused, stageFree]);

    const pull = useCallback(async () => {
        setPulling(true);
        try {
            await resolveNow();
            await load();
        } finally {
            setPulling(false);
        }
    }, [resolveNow, load]);

    const open = openRow === null ? null : rowParts(openRow);
    const openActsFor = openRow === null ? null : actsForOf(openRow);

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader title="Activity" testID="ActivityTitle" onBack={onBack} help="activity" />
            <ScrollView
                contentContainerStyle={[
                    s.content,
                    {
                        paddingBottom:
                            foot === 'savant'
                                ? savantFoot
                                : Math.max(insets.bottom, spacing.md) + spacing.lg,
                    },
                ]}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl
                        refreshing={pulling}
                        onRefresh={() => void pull()}
                        tintColor={colors.accent.primary}
                        colors={[colors.accent.primary]}
                    />
                }
            >
                {shownRows === null || readFailed ? (
                    <LoadingState
                        status={readFailed ? 'failed' : 'loading'}
                        loadingLabel="Reading activity"
                        failedLabel="Could not read activity"
                        onRetry={() => void load()}
                    />
                ) : shownRows.length === 0 ? (
                    <PageMessage text={only?.empty ?? 'No transactions yet.'} />
                ) : (
                    shownRows.map(row => {
                        const parts = rowParts(row);
                        const actsFor = actsForOf(row);
                        const time = formatTimestamp(new Date(submittedAtOf(row)).toISOString());
                        const recipient =
                            parts.kind === 'send' && typeof parts.summary.recipient === 'string'
                                ? parts.summary.recipient
                                : null;
                        const counterpart = recipient !== null ? labelOf(recipient) : null;
                        const spoken = [
                            activityTitle(parts.story),
                            parts.badge.label.toLowerCase(),
                            labelOf(actsFor),
                            counterpart ? `to ${counterpart}` : null,
                            time,
                        ]
                            .filter(Boolean)
                            .join(', ');
                        return (
                            <TouchableOpacity
                                key={parts.key}
                                style={s.row}
                                onPress={() => {
                                    setAsked(null);
                                    setOpened({ generation, row });
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={spoken}
                                testID={`activity-row-${parts.extrinsicHash}`}
                            >
                                <AccountListMark
                                    glyph={activityGlyph(parts.kind, parts.accountChange)}
                                />
                                <View style={s.body}>
                                    {/* The badge stands beside the title, as the mockup draws
                                        it, so the meta line below keeps the body's whole
                                        width. Never cut: the title carries the amount — too
                                        tight, it shrinks (`figureFitProps`). */}
                                    <View style={s.titleLine}>
                                        <AmountText style={s.title} {...figureFitProps}>
                                            {activityTitle(parts.story)}
                                        </AmountText>
                                        <StatusBadge
                                            label={parts.badge.label}
                                            variant={parts.badge.variant}
                                        />
                                    </View>
                                    {/* One line. The identicon already says whose row it is,
                                        so the account's words give way first; the counterpart
                                        holds longer, and the time never gives way. */}
                                    <View style={s.metaOne}>
                                        <View style={s.metaAccount}>
                                            <AccountInline
                                                address={actsFor}
                                                label={labelOf(actsFor)}
                                                style={s.metaName}
                                            />
                                        </View>
                                        {recipient !== null && counterpart !== null && (
                                            <>
                                                <Text style={s.metaWords}>· to</Text>
                                                {/* Every account in a line wears its identicon. */}
                                                <View style={s.metaCounterpart}>
                                                    <AccountInline
                                                        address={recipient}
                                                        label={counterpart}
                                                        style={s.metaName}
                                                    />
                                                </View>
                                            </>
                                        )}
                                        <Text style={s.metaTime}>{`· ${time}`}</Text>
                                    </View>
                                </View>
                                <Icon name="open" role="control" color={colors.text.tertiary} />
                            </TouchableOpacity>
                        );
                    })
                )}
            </ScrollView>
            <BottomModal
                visible={openRow !== null}
                onClose={() => setOpened(null)}
                title="Details"
                presenceOwner={ACTIVITY_SHEET}
            >
                {open !== null && openActsFor !== null && (
                    <SheetBlocks
                        head={
                            <ItemHead
                                mark={
                                    <AccountListMark
                                        glyph={activityGlyph(open.kind, open.accountChange)}
                                    />
                                }
                                title={
                                    open.verdict === null
                                        ? sentTitle(open.story)
                                        : verdictCopy(open.story, open.verdict).title
                                }
                                amount={amountOf(open.story)}
                                status={
                                    <View style={s.statusLine}>
                                        <StatusBadge
                                            label={open.badge.label}
                                            variant={open.badge.variant}
                                        />
                                    </View>
                                }
                            />
                        }
                    >
                        {open.verdict !== null &&
                        open.reason !== undefined &&
                        NOTICE_TONES[open.verdict] !== undefined ? (
                            <InlineNotice tone={NOTICE_TONES[open.verdict]!} text={open.reason} />
                        ) : null}
                        <DetailsGroup title={SUBJECT_CAPTIONS[open.kind]} touchTarget>
                            <DetailsAccountRow
                                label={open.kind === 'send' ? 'From' : 'Account'}
                                address={openActsFor}
                                name={labelOf(openActsFor)}
                            />
                            {open.kind === 'send' && typeof open.summary.recipient === 'string' ? (
                                <DetailsAccountRow
                                    label="To"
                                    address={open.summary.recipient}
                                    name={labelOf(open.summary.recipient)}
                                />
                            ) : open.kind === 'send' ? (
                                <DetailsRow label="To" value={open.summary.destLabel} />
                            ) : null}
                            {open.kind === 'swap' || open.kind === 'basket' ? (
                                <DetailsRow label="From" value={open.summary.sourceLabel} />
                            ) : null}
                            {open.kind === 'swap' || open.kind === 'basket' ? (
                                <DetailsRow label="To" value={open.summary.destLabel} />
                            ) : null}
                            {open.kind === 'site' ? (
                                <DetailsRow label="Call" value={open.summary.destLabel} />
                            ) : null}
                            {open.kind === 'site' ? (
                                <DetailsRow label="Asked by" value={open.summary.sourceLabel} />
                            ) : null}
                            {open.kind === 'identity' ? (
                                <DetailsRow label="Operation" value={open.summary.destLabel} />
                            ) : null}
                            {/* A lock's subnet, and where it went: its validator, its new mode, or both. */}
                            {open.kind === 'lock' ? (
                                <DetailsRow label="Subnet" value={open.summary.sourceLabel} />
                            ) : null}
                            {open.kind === 'lock' ? (
                                <DetailsRow label="To" value={open.summary.destLabel} />
                            ) : null}
                        </DetailsGroup>
                        <DetailsGroup title="Technical" touchTarget>
                            <DetailsRow
                                label="Transaction hash"
                                value={truncateHash(open.extrinsicHash)}
                                copy={{
                                    value: open.extrinsicHash,
                                    copied: 'Transaction hash copied',
                                }}
                            />
                            {/* An encrypted trade's outer transaction: where its network fee
                                went, and the only trace on chain when the trade inside never
                                ran — then the transaction hash above is in no block. */}
                            {open.wrapperHash !== undefined ? (
                                <DetailsRow
                                    label="MEV Shield wrapper"
                                    value={truncateHash(open.wrapperHash)}
                                    copy={{
                                        value: open.wrapperHash,
                                        copied: 'Wrapper hash copied',
                                    }}
                                />
                            ) : null}
                            {open.blockNumber !== undefined ? (
                                <DetailsRow
                                    label="Included at"
                                    value={`Block ${groupThousands(String(open.blockNumber))}${
                                        open.extrinsicIndex !== undefined
                                            ? ` · ${open.extrinsicIndex}`
                                            : ''
                                    }`}
                                />
                            ) : null}
                            <DetailsRow
                                label="Submitted"
                                value={formatTimestamp(new Date(open.submittedAt).toISOString())}
                            />
                        </DetailsGroup>
                    </SheetBlocks>
                )}
            </BottomModal>
        </ScreenWrapper>
    );
}

const META_ACCOUNT_FLOOR = inlineMarkSize(typography.fontSize.base) + spacing.sm + spacing.base;

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The gutter and the title gap are the wrapper's and the header's own.
        content: { flexGrow: 1, gap: spacing.base },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            minHeight: componentSizes.touchTarget,
        },
        body: { flex: 1, gap: spacing.xxs },
        titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        title: { ...textStyles(colors).rowTitle, flex: 1 },
        metaOne: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            overflow: 'hidden',
        },
        // Shrinks three times as readily as the counterpart, but never past its identicon
        // and the name's first letters — a floor below any real name, so a short one is not
        // padded out to it.
        metaAccount: { flexShrink: 3, minWidth: META_ACCOUNT_FLOOR },
        metaName: { ...textStyles(colors).caption, color: colors.text.tertiary, flexShrink: 1 },
        metaCounterpart: { flexShrink: 1, minWidth: META_ACCOUNT_FLOOR },
        metaWords: { ...textStyles(colors).caption, color: colors.text.tertiary },
        metaTime: { ...textStyles(colors).caption, color: colors.text.tertiary },
        statusLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    })
);
