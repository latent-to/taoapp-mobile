/**
 * "What is <subnet>?" — the subnet's own profile, in the app's sheet.
 *
 * Laid out the way premium apps lay out a project profile: the answer to the question
 * first, then why it exists and how it earns, then what it is measured by, where it is
 * going, who builds it and where to read more. Long passages are clamped and open in
 * place; a screen reader is given them whole. The words are the subnet team's, published
 * as written — the closing line says so.
 */
import { openLink } from '@/src/lib/open-link';
import React, { useState } from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BottomModal } from './BottomModal';
import { Divider } from './ui/Divider';
import { ExpandableList } from './ui/ExpandableList';
import { GroupTitle } from './ui/GroupTitle';
import { HelpHint } from './ui/HelpHint';
import { LoadingState } from './ui/LoadingState';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useScreenReaderEnabled } from '@/src/hooks/useScreenReaderEnabled';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { domainOf, initialsOf, splitRoadmapItem } from '@/src/lib/subnet-profile';
import type { SubnetAboutData, SubnetAboutTeamMember } from '@/src/types/api';
import {
    commandDress,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface SubnetAboutModalProps {
    visible: boolean;
    onClose: () => void;
    aboutData: SubnetAboutData | null;
    isLoading: boolean;
    error: string | null;
    /**
     * Who wrote the profile shown: its owner, on chain, or TAO.app's curated copy — the
     * owner's wins when there is one, as on the web.
     */
    source: SubnetProfileSource;
    /** Reads the subnet page again — the profile with it — after a failed load. */
    onRetry: () => void;
}

export type SubnetProfileSource = 'owner' | 'curated';

/** Roadmap items and team members shown before "Show all". */
const ROADMAP_PREVIEW = 3;
const TEAM_PREVIEW = 4;
/** Where a TAO.app profile is requested: the subnet owners' door when none exists yet. */
const PROFILE_REQUEST_URL = 'https://discord.gg/WJuZU5jbRH';

function formatUrl(url: string): string {
    if (!url) return '';
    if (!url.startsWith('http://') && !url.startsWith('https://')) return `https://${url}`;
    return url;
}

async function openProfileLink(url: string, colors: ColorPalette) {
    const target = formatUrl(url);
    try {
        if (await Linking.canOpenURL(target)) await openLink(target, colors);
    } catch (error) {
        console.error('[SubnetAboutModal] Failed to open URL:', error);
    }
}

export function SubnetAboutModal({
    visible,
    onClose,
    aboutData,
    isLoading,
    error,
    source,
    onRetry,
}: SubnetAboutModalProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const title = aboutData?.title ?? 'Subnet';
    const subtitle = aboutData
        ? [`SN${aboutData.netuid}`, aboutData.subtitle?.trim()].filter(Boolean).join(' · ')
        : undefined;

    return (
        <BottomModal visible={visible} onClose={onClose} title={title} subtitle={subtitle}>
            {aboutData === null ? (
                isLoading ? (
                    <LoadingState status="loading" loadingLabel="Loading profile" />
                ) : error ? (
                    <LoadingState
                        status="failed"
                        failedLabel="Couldn’t load this profile"
                        onRetry={onRetry}
                    />
                ) : (
                    <View style={s.emptyBlock}>
                        <Text style={s.emptyText}>No profile published yet.</Text>
                        <ExternalCapsule
                            label="Subnet owner? Add yours on Discord"
                            onPress={() => void openProfileLink(PROFILE_REQUEST_URL, colors)}
                        />
                    </View>
                )
            ) : (
                <Profile data={aboutData} source={source} />
            )}
        </BottomModal>
    );
}

function Profile({ data, source }: { data: SubnetAboutData; source: SubnetProfileSource }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const roadmap = (data.future ?? []).map(item => item.trim()).filter(Boolean);
    const team = (data.team ?? []).filter(member => member.name?.trim());
    const reading = (data.read_more ?? []).filter(link => link.url?.trim());
    const benchmark = data.benchmark?.benchmark_description?.trim() ? data.benchmark : undefined;

    return (
        <View style={s.profile}>
            {data.solution?.trim() ? (
                <Section title="What it does">
                    <ClampedText
                        text={data.solution.trim()}
                        lines={4}
                        emphasis
                        name="What it does"
                    />
                </Section>
            ) : null}

            {data.problem?.trim() ? (
                <Section title="Why it exists">
                    <ClampedText text={data.problem.trim()} lines={3} name="Why it exists" />
                </Section>
            ) : null}

            {data.miners?.trim() || data.validators?.trim() ? (
                <Section title="Incentives" help="subnet-incentives">
                    {data.miners?.trim() ? (
                        <View style={s.subBlock}>
                            <Text style={s.subTitle}>Miners</Text>
                            <ClampedText text={data.miners.trim()} lines={3} name="Miners" />
                        </View>
                    ) : null}
                    {data.miners?.trim() && data.validators?.trim() ? <Divider /> : null}
                    {data.validators?.trim() ? (
                        <View style={s.subBlock}>
                            <Text style={s.subTitle}>Validators</Text>
                            <ClampedText
                                text={data.validators.trim()}
                                lines={3}
                                name="Validators"
                            />
                        </View>
                    ) : null}
                </Section>
            ) : null}

            {benchmark ? (
                <Section title="Benchmark">
                    <ClampedText
                        text={benchmark.benchmark_description.trim()}
                        lines={3}
                        name="Benchmark"
                    />
                    {benchmark.benchmark_url ? (
                        <ExternalCapsule
                            label={benchmark.benchmark_button_text?.trim() || 'View live stats'}
                            onPress={() => void openProfileLink(benchmark.benchmark_url!, colors)}
                        />
                    ) : null}
                </Section>
            ) : null}

            {roadmap.length > 0 ? (
                <Section title="Roadmap">
                    <ExpandableList
                        items={roadmap}
                        preview={ROADMAP_PREVIEW}
                        name="roadmap items"
                        render={item => <RoadmapRow item={item} />}
                    />
                </Section>
            ) : null}

            {team.length > 0 ? (
                <Section title="Team">
                    <ExpandableList
                        items={team}
                        preview={TEAM_PREVIEW}
                        name="team members"
                        render={member => <TeamRow member={member} />}
                    />
                </Section>
            ) : null}

            {reading.length > 0 ? (
                <Section title="Further reading">
                    {reading.map((link, index) => (
                        <React.Fragment key={`${link.url}-${index}`}>
                            {index > 0 ? <Divider /> : null}
                            <ReadingRow
                                title={link.title}
                                subtitle={link.subtitle}
                                url={link.url}
                            />
                        </React.Fragment>
                    ))}
                </Section>
            ) : null}

            <View style={s.source}>
                <Text style={s.note}>
                    {source === 'owner'
                        ? 'Published on chain by the subnet owner'
                        : 'Curated by TAO.app'}
                </Text>
                <HelpHint
                    topic={source === 'owner' ? 'subnet-profile-owner' : 'subnet-profile-curated'}
                />
            </View>
        </View>
    );
}

/** A section: its caption in the app's overline, a (?) beside it when there is one. */
function Section({
    title,
    help,
    children,
}: {
    title: string;
    help?: HelpTopicId;
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.section}>
            <GroupTitle title={title} {...(help ? { help } : {})} />
            {children}
        </View>
    );
}

/**
 * A passage clamped to a few lines with "More" under it, opened and closed in place.
 * "More" appears only when the passage really runs longer — measured on an unclamped,
 * invisible copy — and a screen reader always gets the whole passage.
 */
function ClampedText({
    text,
    lines,
    emphasis = false,
    name,
}: {
    text: string;
    lines: number;
    emphasis?: boolean;
    /** What the passage is, for the button's spoken label: "Show more of Miners". */
    name: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const screenReader = useScreenReaderEnabled();
    const [expanded, setExpanded] = useState(false);
    const [overflows, setOverflows] = useState(false);
    const clamp = !screenReader && !expanded;

    return (
        <View>
            <Text
                style={[s.prose, emphasis && s.proseEmphasis]}
                numberOfLines={clamp ? lines : undefined}
            >
                {text}
            </Text>
            {/* The full passage, laid out but never seen, to learn whether it overflows. */}
            <Text
                style={[s.prose, s.measure]}
                onTextLayout={event => setOverflows(event.nativeEvent.lines.length > lines)}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
            >
                {text}
            </Text>
            {overflows && !screenReader ? (
                <TouchableOpacity
                    onPress={() => setExpanded(value => !value)}
                    accessibilityRole="button"
                    accessibilityLabel={`${expanded ? 'Show less' : 'Show more'} of ${name}`}
                    accessibilityState={{ expanded }}
                    hitSlop={{ top: spacing.md, bottom: spacing.md, left: 0, right: spacing.xl }}
                    style={s.moreButton}
                >
                    <Text style={s.moreText}>{expanded ? 'Less' : 'More'}</Text>
                </TouchableOpacity>
            ) : null}
        </View>
    );
}

function RoadmapRow({ item }: { item: string }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { title, detail } = splitRoadmapItem(item);
    const [open, setOpen] = useState(false);
    const content = (
        <View style={s.row}>
            <Text style={s.rowTitle}>{title}</Text>
            {detail ? (
                <Text style={s.rowCaption} numberOfLines={open ? undefined : 2}>
                    {detail}
                </Text>
            ) : null}
        </View>
    );
    // A row with a detail opens it in place; a bare title has nothing to open.
    return detail ? (
        <TouchableOpacity
            onPress={() => setOpen(value => !value)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`${title}. ${detail}`}
            accessibilityState={{ expanded: open }}
        >
            {content}
        </TouchableOpacity>
    ) : (
        content
    );
}

function TeamRow({ member }: { member: SubnetAboutTeamMember }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const name = member.name.trim();
    const role = member.description?.trim();
    return (
        <View style={[s.row, s.teamRow]}>
            <View
                style={s.teamPerson}
                accessible
                accessibilityLabel={role ? `${name}, ${role}` : name}
            >
                <View style={s.monogram}>
                    <Text style={s.monogramText}>{initialsOf(name)}</Text>
                </View>
                <View style={s.teamText}>
                    <Text style={s.rowTitle} numberOfLines={1}>
                        {name}
                    </Text>
                    {role ? (
                        <Text style={s.rowCaption} numberOfLines={2}>
                            {role}
                        </Text>
                    ) : null}
                </View>
            </View>
            <View style={s.teamLinks}>
                {member.twitter ? (
                    <SocialButton
                        label={`${name} on X`}
                        onPress={() => void openProfileLink(member.twitter!, colors)}
                        icon={<Icon name="x" role="inline" color={colors.text.primary} />}
                    />
                ) : null}
                {member.linkedin ? (
                    <SocialButton
                        label={`${name} on LinkedIn`}
                        onPress={() => void openProfileLink(member.linkedin!, colors)}
                        icon={<Icon name="linkedin" role="inline" color={colors.text.primary} />}
                    />
                ) : null}
            </View>
        </View>
    );
}

function SocialButton({
    label,
    onPress,
    icon,
}: {
    label: string;
    onPress: () => void;
    icon: React.ReactNode;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <TouchableOpacity
            style={[s.social, commandDress(colors).fill]}
            onPress={onPress}
            accessibilityRole="link"
            accessibilityLabel={label}
            accessibilityHint="Opens in your browser"
            // The mark is a step under a touch target; the slop makes up the rest, 44 all round,
            // and meets the next mark's halfway across the gap between them.
            hitSlop={{
                top: spacing.md / 2,
                bottom: spacing.md / 2,
                left: spacing.md / 2,
                right: spacing.md / 2,
            }}
        >
            {icon}
        </TouchableOpacity>
    );
}

function ReadingRow({ title, subtitle, url }: { title: string; subtitle?: string; url: string }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const meta = [subtitle?.trim(), domainOf(url)].filter(Boolean).join(' · ');
    return (
        <TouchableOpacity
            style={[s.row, s.readingRow]}
            onPress={() => void openProfileLink(url, colors)}
            activeOpacity={0.7}
            accessibilityRole="link"
            accessibilityLabel={`${title}, ${domainOf(url)}`}
            accessibilityHint="Opens in your browser"
        >
            <View style={s.readingText}>
                <Text style={s.rowTitle} numberOfLines={2}>
                    {title}
                </Text>
                <Text style={s.rowCaption} numberOfLines={1}>
                    {meta}
                </Text>
            </View>
            <Icon name="external" role="control" color={colors.text.tertiary} />
        </TouchableOpacity>
    );
}

/** An outbound command: the app's tint capsule with the ↗ that says it leaves the app. */
function ExternalCapsule({ label, onPress }: { label: string; onPress: () => void }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <TouchableOpacity
            style={[s.capsule, commandDress(colors).fill]}
            onPress={onPress}
            accessibilityRole="link"
            accessibilityLabel={label}
            accessibilityHint="Opens in your browser"
        >
            <Text style={commandDress(colors).label}>{label}</Text>
            <Icon name="external" role="inline" color={colors.text.primary} />
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // A breath under the sheet's subtitle, then the sections at the app's rhythm.
        profile: {
            paddingTop: spacing.sm,
            paddingBottom: spacing.lg,
        },
        section: {
            marginBottom: layout.sectionGap,
            gap: spacing.sm,
        },
        // Third-party prose: the body face with relaxed leading, quieter than the answer.
        prose: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            lineHeight: typography.fontSize.base * typography.lineHeight.relaxed,
        },
        // The answer to the sheet's own question reads in full ink.
        proseEmphasis: {
            color: colors.text.primary,
        },
        // Laid out at the passage's width, drawn nowhere.
        measure: {
            position: 'absolute',
            left: 0,
            right: 0,
            opacity: 0,
        },
        moreButton: {
            alignSelf: 'flex-start',
            paddingTop: spacing.xs,
        },
        moreText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        subBlock: {
            gap: spacing.xs,
            paddingVertical: spacing.sm,
        },
        subTitle: textStyles(colors).rowTitle,
        row: {
            paddingVertical: spacing.md,
            gap: spacing.xs,
        },
        rowTitle: textStyles(colors).rowTitle,
        rowCaption: textStyles(colors).caption,
        note: {
            ...textStyles(colors).label,
        },
        capsule: {
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            minHeight: componentSizes.touchTarget,
            paddingHorizontal: spacing.base,
            borderRadius: layout.radius.pill,
        },
        teamRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
        },
        teamPerson: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
        },
        monogram: {
            width: componentSizes.touchTarget - spacing.sm,
            height: componentSizes.touchTarget - spacing.sm,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.tertiary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        monogramText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.secondary,
        },
        teamText: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs,
        },
        teamLinks: {
            flexDirection: 'row',
            gap: spacing.md,
        },
        social: {
            width: componentSizes.touchTarget - spacing.md,
            height: componentSizes.touchTarget - spacing.md,
            borderRadius: layout.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
        },
        readingRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
        },
        readingText: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs,
        },
        source: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        emptyBlock: {
            gap: spacing.md,
            paddingVertical: spacing.lg,
        },
        emptyText: textStyles(colors).caption,
    })
);
