/**
 * What people say about a subnet: the AI digests of its Discord channel for the last days
 * that had discussion, and its newest posts on X. Each source loads, fails and retries on
 * its own; a pull on the page refreshes both at their source (refreshSubnetLists).
 */
import { openLink } from '@/src/lib/open-link';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { awaitsFirstData, type FeedState } from '@/src/lib/cached-feed';
import {
    fetchSubnetDigests,
    fetchSubnetPosts,
    subnetDigestsFeed,
    subnetPostsFeed,
} from '@/src/lib/history-feeds';
import {
    DIGEST_DAYS_SHOWN,
    X_POSTS_SHOWN,
    formatDigestActivity,
    formatDigestDay,
    formatDiscordMessageTime,
    type SocialDigest,
    type SocialDigestPoint,
} from '@/src/lib/subnet-social';
import { LoadingSpinner } from '@/src/components/LoadingSpinner';
import { BottomModal } from '@/src/components/BottomModal';
import { ListErrorState } from '@/src/components/ui/PaginatedListShell';
import { Divider } from '@/src/components/ui/Divider';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { OpenChip, SocialCard, SocialMarkDisc, SocialMeta } from './SocialCard';
import { XPostRow } from './XPostRow';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

/**
 * A one-line point is shorter than a touch target: on its open sides — above the first point,
 * below the last — its touch area grows to the full 44pt without moving a pixel of the layout.
 * Between two points the gap is shared half and half, so neighbouring areas meet but never
 * overlap: a tap always opens the point it lands on.
 */
const POINT_SLOP = Math.ceil(
    (componentSizes.touchTarget -
        Math.round(typography.fontSize.base * typography.lineHeight.normal)) /
        2
);
const POINT_GAP = spacing.xs;
const pointHitSlop = (first: boolean, last: boolean) => ({
    top: first ? POINT_SLOP : POINT_GAP / 2,
    bottom: last ? POINT_SLOP : POINT_GAP / 2,
});

const openSocialLink = (url: string, colors: ColorPalette) =>
    void openLink(url, colors).catch(() => {});

export function SocialTabContent({ netuid }: { netuid: number }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const digests = useCachedFeed(subnetDigestsFeed, netuid, fetchSubnetDigests);
    const posts = useCachedFeed(subnetPostsFeed, netuid, fetchSubnetPosts);
    // The point whose several messages are listed in the sheet (one message opens at once),
    // tagged with the list it came from: another subnet or network closes the sheet.
    const [sources, setSources] = useState<{
        list: string | null;
        day: string;
        point: SocialDigestPoint;
    } | null>(null);
    const [sourcesOpen, setSourcesOpen] = useState(false);
    // A message picked in the sheet opens once the sheet is gone, not under it.
    const pickedUrl = useRef<string | null>(null);
    const showSources = (point: SocialDigestPoint, day: string) => {
        setSources({ list: digests.key, day, point });
        setSourcesOpen(true);
    };
    // Another subnet or network: nothing of the sheet carries over, not even a pick.
    useEffect(() => {
        setSourcesOpen(false);
        setSources(null);
        pickedUrl.current = null;
    }, [digests.key]);

    if (awaitsFirstData(digests) && awaitsFirstData(posts)) {
        return (
            <View style={s.center}>
                <LoadingSpinner size={16} />
            </View>
        );
    }

    const days = (digests.data ?? [])
        .filter(day => day.status === 'ok')
        .slice(0, DIGEST_DAYS_SHOWN);
    const shownPosts = (posts.data ?? []).slice(0, X_POSTS_SHOWN);

    return (
        <View style={s.container}>
            <View style={s.section}>
                <SectionTitle icon="discord" title="Discord" help="social-ai-summary" />
                <SectionBody
                    feed={digests}
                    count={days.length}
                    empty="No Discord summaries in the last 2 weeks."
                    error="Couldn't load Discord summaries."
                >
                    {days.map(day => (
                        <DigestDay key={day.day} digest={day} onSources={showSources} />
                    ))}
                </SectionBody>
            </View>

            <View style={s.section}>
                <SectionTitle icon="x" title="x.com" help="social-x-posts" />
                <SectionBody
                    feed={posts}
                    count={shownPosts.length}
                    empty="No posts on X in the last 2 weeks."
                    error="Couldn't load posts from X."
                >
                    {shownPosts.map(post => (
                        <XPostRow key={post.post_id} post={post} />
                    ))}
                </SectionBody>
            </View>

            <SourcesSheet
                point={sources?.point ?? null}
                day={sources?.day ?? ''}
                visible={sourcesOpen && sources?.list === digests.key}
                onPick={url => {
                    pickedUrl.current = url;
                    setSourcesOpen(false);
                }}
                onClose={() => setSourcesOpen(false)}
                onCloseComplete={() => {
                    setSources(null);
                    const url = pickedUrl.current;
                    pickedUrl.current = null;
                    if (url) openSocialLink(url, colors);
                }}
            />
        </View>
    );
}

/** A source's heading: its mark, its name, and what to know about it. */
function SectionTitle({
    icon,
    title,
    help,
}: {
    icon: 'discord' | 'x';
    title: string;
    help: HelpTopicId;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.titleRow}>
            <Icon name={icon} role="control" color={colors.text.primary} />
            <Text style={s.title} accessibilityRole="header">
                {title}
            </Text>
            <HelpHint topic={help} />
        </View>
    );
}

/** One source's states: loading, failed with nothing shown, empty, or its rows. */
function SectionBody({
    feed,
    count,
    empty,
    error,
    children,
}: {
    feed: FeedState<unknown> & { refresh: () => Promise<void> };
    count: number;
    empty: string;
    error: string;
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const retry = () => void feed.refresh();

    if (awaitsFirstData(feed)) {
        return (
            <View style={s.center}>
                <LoadingSpinner size={16} />
            </View>
        );
    }
    if (feed.failed && feed.data === null) {
        return <ListErrorState error={error} onRetry={retry} />;
    }
    return (
        <>
            {/* A failed refresh leaves what was shown, and says so above it. */}
            {feed.failed && (
                <ListErrorState error={error} onRetry={retry} retrying={feed.loading} />
            )}
            {count === 0 ? (
                <View style={s.center}>
                    <Text style={s.empty}>{empty}</Text>
                </View>
            ) : (
                <View>
                    {React.Children.toArray(children).map((child, index) => (
                        <React.Fragment key={React.isValidElement(child) ? child.key : index}>
                            {index > 0 && <Divider />}
                            {child}
                        </React.Fragment>
                    ))}
                </View>
            )}
        </>
    );
}

/** A day of the subnet's Discord: the day, the headline first, its points, then what it is. */
function DigestDay({
    digest,
    onSources,
}: {
    digest: SocialDigest;
    onSources: (point: SocialDigestPoint, day: string) => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <SocialCard
            mark={
                <SocialMarkDisc>
                    <Icon name="discord" role="inline" color={colors.text.primary} />
                </SocialMarkDisc>
            }
            top={<SocialMeta>{formatDigestDay(digest.day)}</SocialMeta>}
            footer={formatDigestActivity(digest)}
        >
            <Text style={s.headline}>{digest.headline}</Text>
            {/* The points sit apart from the headline: what was said, under what it was about. */}
            <View style={s.points}>
                {digest.points.map((point, index) => (
                    <DigestPoint
                        key={index}
                        point={point}
                        hitSlop={pointHitSlop(index === 0, index === digest.points.length - 1)}
                        onSources={() => onSources(point, digest.day)}
                    />
                ))}
            </View>
        </SocialCard>
    );
}

/**
 * A point, with its citation at the end of the sentence: a chip with Discord's mark, and
 * "+N" when more messages back it. The whole point is the control — a chip inside the text
 * can be neither reached by VoiceOver nor given a full touch target. One message opens at
 * once; several are listed first.
 */
function DigestPoint({
    point,
    hitSlop,
    onSources,
}: {
    point: SocialDigestPoint;
    hitSlop: { top: number; bottom: number };
    onSources: () => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const more = point.sources.length - 1;
    const open = () => (more === 0 ? openSocialLink(point.sources[0].url, colors) : onSources());
    return (
        <TouchableOpacity
            style={s.point}
            onPress={open}
            hitSlop={hitSlop}
            activeOpacity={0.7}
            accessibilityRole={more === 0 ? 'link' : 'button'}
            accessibilityLabel={
                more === 0 ? point.text : `${point.text}, ${point.sources.length} sources`
            }
            accessibilityHint={
                more === 0
                    ? 'Opens the message in Discord'
                    : `Shows the ${point.sources.length} messages it comes from`
            }
        >
            <Text style={s.bullet}>•</Text>
            {/* A no-break space: the chip never stands alone on a line. */}
            <Text style={s.pointText}>
                {point.text}
                {'\u00A0'}
                <OpenChip source="discord" more={more} />
            </Text>
        </TouchableOpacity>
    );
}

/** The messages behind one point, each opening in Discord. */
function SourcesSheet({
    point,
    day,
    visible,
    onPick,
    onClose,
    onCloseComplete,
}: {
    point: SocialDigestPoint | null;
    day: string;
    visible: boolean;
    onPick: (url: string) => void;
    onClose: () => void;
    onCloseComplete: () => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onCloseComplete={onCloseComplete}
            title="Sources"
        >
            {point && (
                <View style={s.sheet}>
                    <Text style={s.sheetPoint}>{point.text}</Text>
                    <View>
                        {point.sources.map((source, index) => (
                            <React.Fragment key={source.message_id}>
                                {index > 0 && <Divider />}
                                <TouchableOpacity
                                    style={s.sourceRow}
                                    onPress={() => onPick(source.url)}
                                    activeOpacity={0.7}
                                    accessibilityRole="link"
                                    accessibilityLabel={`Message ${index + 1} of ${
                                        point.sources.length
                                    }, ${
                                        formatDiscordMessageTime(source.message_id, day) ??
                                        'time unknown'
                                    }`}
                                    accessibilityHint="Opens the message in Discord"
                                >
                                    <Icon
                                        name="discord"
                                        role="control"
                                        color={colors.text.primary}
                                    />
                                    <Text style={s.sourceLabel}>
                                        {formatDiscordMessageTime(source.message_id, day) ??
                                            `Message ${index + 1}`}
                                    </Text>
                                    <Icon
                                        name="external"
                                        role="control"
                                        color={colors.text.tertiary}
                                    />
                                </TouchableOpacity>
                            </React.Fragment>
                        ))}
                    </View>
                </View>
            )}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            gap: layout.sectionGap,
        },
        section: {
            gap: spacing.sm,
        },
        titleRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        title: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        center: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xl,
        },
        empty: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        // The headline leads the card: what the day was about, before any detail. The same
        // card on Metrics reads at the row size; the text under it stays apart by weight.
        headline: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
        // The bullet stands on the content edge: a flat row has no margin of its own for it
        // to hang into, only the page's gutter.
        points: {
            gap: POINT_GAP,
            marginTop: spacing.xs,
        },
        point: {
            flexDirection: 'row',
        },
        bullet: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
            width: spacing.md,
        },
        pointText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            flex: 1,
        },
        sheet: {
            gap: spacing.md,
        },
        sheetPoint: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        sourceRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            minHeight: componentSizes.touchTarget,
        },
        sourceLabel: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            flex: 1,
        },
    })
);
