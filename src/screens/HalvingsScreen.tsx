/**
 * Halvings: TAO issued against the 21M cap, the reward a block mints now, and where the
 * next halving falls — read from the chain, shown from the last good copy while a
 * refresh runs behind it.
 *
 * Laid out the way the app lays out a page of facts: a headline figure on the page, then
 * a Settings-style run of rows on the page's own ground, dotted between, no cards.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { StaleNotice } from '@/src/components/ui/StaleNotice';
import { SettingsSection, settingsSectionStyles } from '@/src/components/SettingsRow';
import { AmountText } from '@/src/components/ui/AmountText';
import { FigureText } from '@/src/components/ui/FigureText';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { formatScrubbedMoment } from '@/src/lib/chart-utils';
import { groupThousands } from '@/src/lib/group-thousands';
import {
    issuanceProgressBps,
    nextHalving,
    TOTAL_SUPPLY_RAO,
    type HalvingSnapshot,
} from '@/src/lib/halvings';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { halvingsFeed } from '@/src/lib/chain-feeds';
import { WHOLE_CHAIN } from '@/src/lib/validator-feeds';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    borderRadius,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole TAO, rounded down: a figure of issuance, never one more than was minted. */
const wholeTao = (rao: bigint) => formatRaoFixedDown(rao, 0);
/** A reward: the few decimals it actually has (1, 0.5, 0.25, 0.125…). */
const rewardTao = (rao: bigint) => formatRaoFixedDown(rao, 9).replace(/\.?0+$/, '');

export function HalvingsScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { getHalvings } = useSubtensor();
    const feed = useCachedFeed(halvingsFeed, WHOLE_CHAIN, getHalvings);
    const snapshot = feed.data;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Halvings"
                testID="HalvingsTitle"
                onBack={() => navigation.goBack()}
                help="halvings"
            />
            {snapshot === null ? (
                <LoadingState
                    status={feed.failed ? 'failed' : 'loading'}
                    loadingLabel="Reading TAO issuance"
                    failedLabel="Could not read TAO issuance"
                    onRetry={() => void feed.refresh()}
                />
            ) : (
                <ScrollView
                    contentContainerStyle={[
                        // A stack screen owns its bottom edge: the last row clears the
                        // home indicator instead of sliding under it.
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    showsVerticalScrollIndicator={false}
                >
                    {feed.failed ? (
                        <StaleNotice
                            what="figures"
                            onRetry={() => void feed.refresh()}
                            style={s.stale}
                        />
                    ) : null}
                    <Issued snapshot={snapshot} />
                    <NextHalving snapshot={snapshot} observedAt={feed.observedAt} />
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

/** The headline: TAO issued, as the wallet shows a balance, and its share of the cap. */
function Issued({ snapshot }: { snapshot: HalvingSnapshot }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const issuance = BigInt(snapshot.issuanceRao);
    const progressBps = issuanceProgressBps(issuance);
    const percent = `${(progressBps / 100).toFixed(2)}%`;

    return (
        <View style={s.hero} testID="HalvingsIssuance">
            <Text style={s.heroCaption}>Issued</Text>
            <FigureText value={`${wholeTao(issuance)} τ`} fontSize={typography.fontSize.xxxl} fit />
            <AmountText style={s.heroSub}>
                of {wholeTao(TOTAL_SUPPLY_RAO)} τ · {percent}
            </AmountText>
            <View
                style={s.track}
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={`${percent} of the 21 million cap issued`}
                accessibilityValue={{ min: 0, max: 100, now: Math.floor(progressBps / 100) }}
            >
                <View style={[s.fill, { width: `${progressBps / 100}%` }]} />
            </View>
        </View>
    );
}

function NextHalving({
    snapshot,
    observedAt,
}: {
    snapshot: HalvingSnapshot;
    /** When the snapshot was read: the date is counted from the read, not from now. */
    observedAt: number | null;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const next = nextHalving(snapshot);
    const reward = `${rewardTao(BigInt(snapshot.emissionRao))} τ`;

    if (next === null) {
        return (
            <Text style={s.done}>
                {BigInt(snapshot.issuanceRao) >= TOTAL_SUPPLY_RAO
                    ? 'All 21,000,000 τ have been issued.'
                    : 'The block reward has halved down to nothing; no more halvings to come.'}
            </Text>
        );
    }

    const halvingAt = (observedAt ?? Date.now()) + next.etaMs;
    const daysLeft = Math.max(0, Math.round((halvingAt - Date.now()) / DAY_MS));

    return (
        <SettingsSection title="Next halving" testID="HalvingsNext">
            <FactRow
                label="Block reward"
                value={reward}
                caption={snapshot.emissionSource === 'formula' ? 'calculated' : undefined}
            />
            <FactRow
                label={`Halving ${next.number} at`}
                value={`${wholeTao(next.thresholdRao)} τ`}
            />
            <FactRow label="Left to issue" value={`${wholeTao(next.remainingRao)} τ`} />
            <FactRow label="Blocks to go" value={`≈ ${groupThousands(next.blocks.toString())}`} />
            <FactRow
                label="Estimated date"
                value={`≈ ${formatScrubbedMoment(halvingAt, { withTime: false })}`}
                caption={`≈ ${groupThousands(String(daysLeft))} days`}
            />
            <FactRow label="Reward after" value={`${rewardTao(next.nextEmissionRao)} τ`} />
        </SettingsSection>
    );
}

/**
 * A fact in the Settings list's own row — its height, its edge with the dots — with the
 * name in the row title's face and the figure on the trailing edge in the figure face.
 */
function FactRow({ label, value, caption }: { label: string; value: string; caption?: string }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const row = settingsSectionStyles(colors, layout);
    const s = styles(colors, layout);
    return (
        <View
            style={row.row}
            accessible
            accessibilityLabel={`${label}, ${value}${caption ? `, ${caption}` : ''}`}
        >
            <Text style={[row.title, row.valueTitle]}>{label}</Text>
            <View style={s.factValues}>
                <AmountText style={s.factValue} {...figureFitProps}>
                    {value}
                </AmountText>
                {caption ? <Text style={s.factCaption}>{caption}</Text> : null}
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The stale line's breath before the next block: this page stacks without a gap.
        stale: { marginBottom: spacing.md },
        // The headline sits on the rows' edge, so the figure and the list start in one line.
        hero: {
            gap: spacing.xs,
            marginBottom: layout.sectionGap,
        },
        heroCaption: {
            ...textStyles(colors).overline,
            color: colors.text.tertiary,
        },
        heroSub: {
            ...textStyles(colors).caption,
            ...amountFigures,
        },
        // The Fear & Greed bar's grammar: a thin capsule, the share filled in the accent.
        track: {
            height: spacing.xs,
            marginTop: spacing.sm,
            borderRadius: borderRadius.full,
            backgroundColor: colors.border.light,
            overflow: 'hidden',
        },
        fill: {
            height: '100%',
            borderRadius: borderRadius.full,
            backgroundColor: colors.accent.primary,
        },
        factValues: {
            alignItems: 'flex-end',
            flexShrink: 1,
        },
        factValue: {
            ...textStyles(colors).rowTitle,
            ...amountFigures,
            textAlign: 'right',
        },
        factCaption: {
            ...textStyles(colors).label,
        },
        done: {
            ...textStyles(colors).caption,
        },
    })
);
