/**
 * The fifth tab's home, drawn the way Chase draws its More page: named groups of
 * tiles, an icon over a caption, four to a row — or, as the header's switch chooses, the same
 * groups as compact rows — headed, while something waits on chain, by the door to Pending. The
 * list of destinations is drawn from `src/more/tree.ts`; this screen only renders what is
 * declared there.
 */
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootPadding } from '@/src/components/savant/savant-dock-state';
import { usePendingTotals } from '@/src/contexts/PendingTotalsContext';
import { groupThousands } from '@/src/lib/group-thousands';
import { isShown } from '@/src/settings/schema';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { usePreference } from '@/src/lib/preference-store';
import { useToast } from '@/src/contexts/ToastContext';
import { moreViewStore } from '@/src/more/view-preference';
import { Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { MORE_SECTIONS, PENDING_DOOR, visibleSections, type MoreRow } from '@/src/more/tree';
import { openMoreTarget } from '@/src/more/open';
import { useSettingsContext } from '@/src/settings/SettingsPageSections';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    componentSizes,
    dataListRow,
    iconSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type IconRole,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

/** What Pending waits on, in a line: a multisig's signatures, a proxy's delay. */
const PENDING_ABOUT = 'Signatures and delays';

export function MoreScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    // The Ask Savant dock floats over the foot of this page too.
    const footPadding = useSavantFootPadding(spacing.xl);
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const context = useSettingsContext();
    const sections = visibleSections(MORE_SECTIONS, context);
    // The tabs' own read of what waits: the door shows while there is something behind it.
    const pending = usePendingTotals();
    const showPending = pending.total > 0 && isShown(PENDING_DOOR, context);
    // One number: this phone's moves while there are any — the badge's — else all that waits.
    const pendingLine =
        pending.yours > 0
            ? `${groupThousands(String(pending.yours))} ${pending.yours === 1 ? 'needs' : 'need'} you`
            : `${groupThousands(String(pending.total))} waiting`;

    const open = (target: MoreRow['target']) => openMoreTarget(navigation, target);
    // The header shows the view on screen, as the τ/$ switch shows its currency.
    const list = usePreference(moreViewStore) === 'list';
    const { showToast } = useToast();
    // From the store, not this render's copy: two quick taps are two switches. A write the disk
    // refuses is rolled back by the store and said, as the currency switch says it.
    const switchView = async () => {
        const ok = await moreViewStore.set(moreViewStore.getCached() === 'list' ? 'tiles' : 'list');
        if (!ok) showToast('The view could not be changed', { type: 'error', position: 'bottom' });
    };
    const iconRole: IconRole = list ? 'control' : 'hub';

    return (
        <ScreenWrapper backgroundColor={colors.background.primary} paddingTop={0}>
            {/* Pinned, as Metrics and Subnets pin theirs: the grid scrolls under the title. */}
            <PinnedHeaderBand>
                <ScreenHeader
                    title="More"
                    testID="MoreTitle"
                    actions={
                        <HeaderIconButton
                            icon={list ? 'view-list' : 'view-tiles'}
                            onPress={() => void switchView()}
                            label={list ? 'Show as tiles' : 'Show as list'}
                            testID="more-view-toggle"
                        />
                    }
                />
            </PinnedHeaderBand>
            {/* Pulled, what waits is read now — or the read under way is waited for. */}
            <ScrollView
                contentContainerStyle={[s.content, { paddingBottom: footPadding }]}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    pending.pull ? (
                        <RefreshControl
                            refreshing={pending.pulling}
                            onRefresh={pending.pull}
                            tintColor={colors.accent.primary}
                            colors={[colors.accent.primary]}
                        />
                    ) : undefined
                }
            >
                {showPending && (
                    <View style={s.section}>
                        <View style={s.sectionTitle}>
                            <GroupTitle title={PENDING_DOOR.title} />
                        </View>
                        {/* The door to Pending, its mark as large and as fine as the tiles'
                            below: how much waits, how much of it is this phone's move, and what
                            the place is. */}
                        <TouchableOpacity
                            style={list ? s.row : s.pendingDoor}
                            onPress={() => open(PENDING_DOOR.target)}
                            accessibilityRole="button"
                            accessibilityLabel={[
                                PENDING_DOOR.title,
                                pendingLine,
                                PENDING_ABOUT,
                            ].join(', ')}
                            testID={PENDING_DOOR.testID}
                        >
                            {/* In the first tile column, centred as the tiles' marks are; as rows,
                                in the rows' icon column. */}
                            <View style={list ? undefined : s.pendingMark}>
                                <MoreIcon
                                    icon={PENDING_DOOR.icon}
                                    role={iconRole}
                                    color={colors.accent.primary}
                                />
                            </View>
                            <View style={s.pendingText}>
                                <Text style={s.pendingTitle} numberOfLines={1}>
                                    {pendingLine}
                                </Text>
                                <Text style={s.pendingAbout}>{PENDING_ABOUT}</Text>
                            </View>
                            <Icon name="open" role="control" color={colors.text.tertiary} />
                        </TouchableOpacity>
                    </View>
                )}
                {sections.map((section, index) => (
                    <View key={section.id} style={s.section}>
                        {/* The list's own dotted line between groups — between only,
                                never above the first or under the last. */}
                        {(index > 0 || showPending) && (
                            <View style={s.sectionDivider}>
                                <Divider />
                            </View>
                        )}
                        <View style={s.sectionTitle}>
                            <GroupTitle title={section.title} />
                        </View>
                        <View style={list ? undefined : s.grid}>
                            {section.rows.map(row => (
                                <TouchableOpacity
                                    key={row.id}
                                    style={list ? s.row : s.tile}
                                    testID={row.testID}
                                    onPress={() => open(row.target)}
                                    accessibilityRole="button"
                                    accessibilityLabel={row.title}
                                >
                                    <MoreIcon
                                        icon={row.icon}
                                        role={iconRole}
                                        color={colors.accent.primary}
                                    />
                                    <Text style={list ? s.rowLabel : s.tileLabel}>{row.title}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </View>
                ))}
            </ScrollView>
        </ScreenWrapper>
    );
}

/** A door's mark: the hub size on a tile, the control size on a row; the one line weight. */
function MoreIcon({ icon, role, color }: { icon: MoreRow['icon']; role: IconRole; color: string }) {
    if (typeof icon !== 'string') {
        const Glyph = icon;
        return <Glyph size={iconSizes[role]} color={color} />;
    }
    return <Icon name={icon} role={role} color={color} />;
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The one title gap under the band's hairline, then the grid.
        content: { paddingTop: layout.titleGap, paddingBottom: spacing.xl },
        pendingDoor: {
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.xs,
        },
        // A tile's width, so the mark stands on the column the tiles below stand on.
        pendingMark: { width: '25%', alignItems: 'center' },
        pendingText: { flex: 1, gap: spacing.xs },
        // A count that changes keeps its width.
        pendingTitle: {
            ...textStyles(colors).rowTitle,
            ...amountFigures,
            color: colors.text.primary,
        },
        pendingAbout: { ...textStyles(colors).caption, color: colors.text.tertiary },
        // Tight around the line: the same breath above it as under it, so the dots sit centred
        // between the groups without parting them more than they need.
        section: {
            marginBottom: spacing.md,
        },
        sectionDivider: {
            marginBottom: spacing.md,
        },
        // The caption Settings gives its groups (`GroupTitle`), close over its doors.
        sectionTitle: {
            marginBottom: spacing.sm,
        },
        grid: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            rowGap: spacing.md,
        },
        // Four to a row, as Chase lays its tiles; the quarter is of the gridded width.
        tile: {
            width: '25%',
            alignItems: 'center',
            gap: spacing.sm,
            paddingVertical: spacing.xs,
        },
        // The caption may wrap under a long name; centred, it hangs from its icon.
        tileLabel: {
            ...textStyles(colors).caption,
            color: colors.text.primary,
            textAlign: 'center',
        },
        // As rows: the app's list row (`dataListRow`), the icon, then the name; no chevron and no
        // line between rows. A one-line door needs less height than the two-line rows the floor
        // is measured on, and is set in a little from the group titles, so the doors read as the
        // group's own and not as more titles.
        row: {
            ...dataListRow,
            minHeight: componentSizes.touchTarget + spacing.sm,
            paddingLeft: spacing.sm,
        },
        rowLabel: {
            ...textStyles(colors).rowTitle,
            flex: 1,
            color: colors.text.primary,
        },
    })
);
