/**
 * Who is asking, as `siteFace` names it everywhere: a site of ours by its icon, its name and its
 * address; any other by a globe, its address — whole, never cut — and, quiet, the name it gives
 * itself. The address is the one WalletConnect's Verify confirmed, or the one it caught the site
 * at when the claim was false; a site it could not check names its own. Each of those carries a
 * notice, as does any site that is not tao.app. On the right, how far the site is vouched for: a
 * green "TAOApp verified" for a confirmed site of ours, a quiet "Domain verified" for a confirmed
 * other — real, not vouched for, so its notice stays.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { BadgePill } from '@/src/components/ui/AccountBadge';
import { isTaoAppHost, siteFace } from '@/src/lib/walletconnect/dapp-protocol';
import type { DappVerify } from '@/src/lib/walletconnect/dapp-wallet-service';
import type { WalletConnectPeerMetadata } from '@/src/lib/walletconnect/sign-client';
import {
    spacing,
    textStyles,
    componentSizes,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const ICON_SIZE = componentSizes.touchTarget;

export function DappSiteHeader({
    peer,
    verify,
}: {
    peer: WalletConnectPeerMetadata;
    verify: DappVerify;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // Named, iconed and spoken the one way it is everywhere (`siteFace`).
    const face = siteFace(peer, verify);
    const { host, confirmed, trust } = face;

    let notice: React.ReactNode = null;
    if (verify.isScam) {
        notice = (
            <InlineNotice
                tone="error"
                text="Reported as a scam site"
                helpTopic="dapp-unverified-site"
                testID="dapp-site-scam"
            />
        );
    } else if (verify.validation === 'INVALID') {
        notice = (
            <InlineNotice
                tone="error"
                text="The site's address could not be confirmed"
                helpTopic="dapp-unverified-site"
                testID="dapp-site-invalid"
            />
        );
    } else if (!confirmed) {
        notice = (
            <InlineNotice
                tone="warning"
                text="Address not confirmed — check it"
                helpTopic="dapp-unverified-site"
                testID="dapp-site-unconfirmed"
            />
        );
    } else if (!isTaoAppHost(host)) {
        notice = (
            <InlineNotice
                tone="warning"
                text="Not tao.app — check the address"
                helpTopic="dapp-unverified-site"
                testID="dapp-site-third-party"
            />
        );
    }

    return (
        <View style={s.wrap}>
            {/* Read as one phrase, "verified" with the address (`face.spoken`). */}
            <View style={s.row} accessible accessibilityLabel={face.spoken}>
                <SiteMark icon={face.icon} />
                {/* Text, never a link out of the request. */}
                <View style={s.text}>
                    {trust === 'ours' && face.under !== null ? (
                        // Ours: its name, then its address — one of ours, short, on one line.
                        <>
                            <Text style={s.lead} numberOfLines={1}>
                                {face.lead}
                            </Text>
                            <Text style={s.under} numberOfLines={1} testID="dapp-site-host">
                                {host}
                            </Text>
                        </>
                    ) : (
                        // Any other: the address it is checked by, whole — it wraps, it is never
                        // cut — and the name it gives itself, quiet, under it.
                        <>
                            <Text style={s.lead} testID="dapp-site-host">
                                {host}
                            </Text>
                            {face.under !== null && (
                                <Text style={s.under} numberOfLines={1}>
                                    {face.under}
                                </Text>
                            )}
                        </>
                    )}
                </View>
                {/* What is vouched for, on the right as a row's status is — centred on the row,
                    and the first to give up width: the pill shrinks before the address does. */}
                {trust !== 'none' && (
                    <View style={s.badge}>
                        {trust === 'ours' ? (
                            <BadgePill label="TAOApp verified" tone="live" icon="done" />
                        ) : (
                            <BadgePill label="Domain verified" icon="done" />
                        )}
                    </View>
                )}
            </View>
            {notice}
        </View>
    );
}

/**
 * A site's mark, two lines tall, wherever a site is named: its own icon for a site of ours
 * (`siteFace` gives no other), and for any other the bare mark that says it is someone else's.
 */
export function SiteMark({ icon }: { icon: string | null }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return icon ? (
        <Image source={{ uri: icon }} style={s.icon} contentFit="cover" />
    ) : (
        <Icon name="site-unverified" role="mark" color={colors.text.secondary} />
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        wrap: {
            gap: spacing.md,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
        },
        icon: {
            width: ICON_SIZE,
            height: ICON_SIZE,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        text: {
            flex: 1,
            gap: spacing.xs,
        },
        badge: {
            flexShrink: 1,
        },
        // The line the site is named by, and the quiet one under it.
        lead: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        under: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
    })
);
