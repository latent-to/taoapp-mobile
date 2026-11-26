/**
 * Connected sites: the list reached from Connect to site.
 * Each connected site is one tap from the accounts it can see; new pairings stay
 * on the Connect to site screen.
 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DappSiteSheet } from '@/src/components/dapp/DappSiteSheet';
import { SiteMark } from '@/src/components/dapp/DappSiteHeader';
import { SettingsRow } from '@/src/components/SettingsRow';
import { Divider } from '@/src/components/ui/Divider';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { BadgePill } from '@/src/components/ui/AccountBadge';
import { siteFace } from '@/src/lib/walletconnect/dapp-protocol';
import {
    getDappWalletState,
    startDappWallet,
    subscribeDappWallet,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

type SiteIconMark = React.ComponentType<{ size: number; color: string }>;
const siteIconMarks = new Map<string | null, SiteIconMark>();

/**
 * The row's leading mark: the site's mark as a request's head draws it (`SiteMark`), two lines
 * tall, not the settings glyph size. One component per icon, so a render never remounts it.
 */
function siteIconMark(icon: string | null): SiteIconMark {
    const known = siteIconMarks.get(icon);
    if (known) return known;
    const mark: SiteIconMark = () => <SiteMark icon={icon} />;
    siteIconMarks.set(icon, mark);
    return mark;
}

export function SettingsConnectedSitesSection() {
    const { colors } = useTheme();
    const s = styles(colors);
    const { sessions } = useSyncExternalStore(subscribeDappWallet, getDappWalletState);
    const [managing, setManaging] = useState<string | null>(null);
    const managed = sessions.find(session => session.topic === managing);
    const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let active = true;
        setLoadStatus('loading');
        startDappWallet().then(
            () => active && setLoadStatus('ready'),
            () => active && setLoadStatus('failed')
        );
        return () => {
            active = false;
        };
    }, [attempt]);

    return (
        <>
            {sessions.map((session, index) => {
                // Named as a request's head names it (`siteFace`): where the site was when it
                // connected, as Verify saw it — not what it says.
                const face = siteFace(session.peer, session.verify);
                const accounts = session.addresses.length;
                const counted = `${accounts} ${accounts === 1 ? 'account' : 'accounts'}`;
                return (
                    <React.Fragment key={session.topic}>
                        {index > 0 && <Divider />}
                        <SettingsRow
                            testID={`connected-site-${face.host}`}
                            icon={siteIconMark(face.icon)}
                            title={face.lead}
                            help={face.confirmed ? undefined : 'dapp-unverified-site'}
                            description={[
                                face.confirmed ? null : 'Address not confirmed',
                                face.under,
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                            // On the right, centred on the row: how far the site is vouched
                            // for, and under it how many accounts it sees (2026-10-28).
                            badge={
                                <View style={s.status}>
                                    {/* In a box of its own: the pill sets itself to its line's
                                        start, the column keeps the right edge. */}
                                    {face.trust !== 'none' && (
                                        <View>
                                            {face.trust === 'ours' ? (
                                                <BadgePill
                                                    label="TAOApp verified"
                                                    tone="live"
                                                    icon="done"
                                                />
                                            ) : (
                                                <BadgePill label="Domain verified" icon="done" />
                                            )}
                                        </View>
                                    )}
                                    <Text style={s.count}>{counted}</Text>
                                </View>
                            }
                            // The label says the site whole (`face.spoken`); of the line under
                            // it only the warning is left to say.
                            spokenDescription={face.confirmed ? null : 'Address not confirmed'}
                            onPress={() => setManaging(session.topic)}
                            accessibilityLabel={`${face.spoken}, ${counted}, connected`}
                            accessibilityHint="Opens the accounts this site can see"
                        />
                    </React.Fragment>
                );
            })}
            {loadStatus === 'failed' ? (
                <LoadingState
                    status="failed"
                    failedLabel="Could not load connected sites."
                    onRetry={() => setAttempt(current => current + 1)}
                />
            ) : sessions.length === 0 ? (
                loadStatus === 'loading' ? (
                    <LoadingState status="loading" loadingLabel="Loading connected sites..." />
                ) : (
                    <View style={s.state}>
                        <Text style={s.stateText}>No sites connected</Text>
                        <HelpHint topic="dapp-connected-sites" />
                    </View>
                )
            ) : null}
            {managed ? (
                <DappSiteSheet
                    key={managed.topic}
                    session={managed}
                    onClose={() => setManaging(null)}
                />
            ) : null}
        </>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        state: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
        },
        stateText: { ...textStyles(colors).caption, flexShrink: 1 },
        // The badge over the count, both on the row's right edge.
        status: { alignItems: 'flex-end', gap: spacing.xs },
        count: { ...textStyles(colors).caption, color: colors.text.secondary },
    })
);
