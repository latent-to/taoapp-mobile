import { useContext, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ownNodeStatusOf } from '@/src/backendless/own-node';
import { CustomFinneyAssetWarning } from '@/src/components/NetworkStatus';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useDeveloperNetworkSwitch } from '@/src/contexts/DeveloperNetworkSwitchContext';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { groupThousands } from '@/src/lib/group-thousands';
import { getNetworkDisplayName } from '@/src/lib/network-ux';
import {
    borderRadius,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** About one Bittensor block: the head moves on screen at the pace the chain does. */
const BLOCK_REFRESH_MS = 12_000;

function endpointHost(url: string): string {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

/**
 * The top of the Developers screen: where the app is right now — the network in large
 * type, whether it answers and at which block, and the node it talks to. Off Finney the name
 * takes the frame's colour, so the screen and the frame say the same thing.
 */
export function DeveloperNetworkStatus() {
    const { profile, generation } = useNetwork();
    const { progress } = useDeveloperNetworkSwitch();
    const subtensor = useContext(SubtensorContext);
    const { colors } = useTheme();
    const s = styles(colors);
    const [block, setBlock] = useState<number | null>(null);
    const connected = subtensor?.isConnected === true;
    const getBlockInfo = subtensor?.getBlockInfo;

    useEffect(() => {
        setBlock(null);
        if (!connected || !getBlockInfo) return;
        let alive = true;
        const read = () => {
            getBlockInfo()
                .then(info => alive && setBlock(info.blockNumber))
                .catch(() => {});
        };
        read();
        const timer = setInterval(read, BLOCK_REFRESH_MS);
        return () => {
            alive = false;
            clearInterval(timer);
        };
    }, [connected, getBlockInfo, generation]);

    const dev = profile.id !== 'finney';
    const state = progress
        ? 'Switching…'
        : connected
          ? 'Connected'
          : subtensor?.subnetMetadataStatus === 'loading'
            ? 'Connecting…'
            : 'Offline';
    const line = [
        dev ? null : 'Mainnet',
        state,
        connected && block !== null ? `block ${groupThousands(String(block))}` : null,
        // Your own node: the network it was proven to be, or that it stays on this phone.
        ownNodeStatusOf(profile),
    ]
        .filter(Boolean)
        .join(' · ');

    return (
        <View
            style={s.hero}
            testID="developer-network-status"
            accessible
            accessibilityLabel={`${getNetworkDisplayName(profile.id)}. ${line}`}
        >
            <View style={s.nameRow}>
                <View style={[s.dot, dev ? s.dotDev : connected ? s.dotLive : s.dotIdle]} />
                <Text style={[s.name, dev && s.nameDev]} numberOfLines={1}>
                    {getNetworkDisplayName(profile.id)}
                </Text>
            </View>
            <Text style={s.line}>{line}</Text>
            {profile.rpcEndpoints[0] && (
                <Text style={s.host} numberOfLines={1}>
                    {endpointHost(profile.rpcEndpoints[0].url)}
                </Text>
            )}
            {/* A copy of Finney behind your own node: what is signed here is real. */}
            <CustomFinneyAssetWarning />
        </View>
    );
}

const DOT = spacing.sm;

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        hero: {
            paddingBottom: spacing.xl,
            gap: spacing.xs,
        },
        nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        dot: { width: DOT, height: DOT, borderRadius: borderRadius.full },
        dotLive: { backgroundColor: colors.status.success },
        dotDev: { backgroundColor: colors.status.warning },
        dotIdle: { backgroundColor: colors.text.tertiary },
        name: {
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.xxxl,
            color: colors.text.primary,
            flexShrink: 1,
        },
        nameDev: { color: colors.status.warning },
        line: { ...textStyles(colors).caption, color: colors.text.secondary },
        host: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.address,
            color: colors.text.tertiary,
        },
    })
);
