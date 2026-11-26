import React, { useContext, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { resolveSubnetLogoUrl, subnetLogoSessionFailures } from '@/src/lib/subnet-metadata';
import { ColorPalette, useTheme } from '../theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface SubnetLogoProps {
    netuid: number;
    size?: 'sm' | 'md' | 'lg';
    style?: any;
}

/** Pixel dimensions for each `SubnetLogo` size — single source of truth for layout alignment */
export const SUBNET_LOGO_DIMENSIONS = {
    sm: { width: 16, height: 16 },
    md: { width: 24, height: 24 },
    lg: { width: 32, height: 32 },
} as const;

const taoLogo = require('../../assets/icon.png');
const EMPTY_SUBNET_METADATA = new Map();

// Third-party subnet logos come from chain metadata; the project icon is the bundled fallback.

export function SubnetLogo({ netuid, size = 'sm', style }: SubnetLogoProps) {
    const { colors } = useTheme();
    const subtensor = useContext(SubtensorContext);
    const [, setFailureRevision] = useState(0);
    const sizeStyle = SUBNET_LOGO_DIMENSIONS[size];
    const remoteLogoUrl = resolveSubnetLogoUrl(
        subtensor?.subnetMetadata ?? EMPTY_SUBNET_METADATA,
        netuid,
        subnetLogoSessionFailures
    );
    const fallback = taoLogo;

    const handleError = (failedUrl: string) => {
        subnetLogoSessionFailures.mark(netuid, failedUrl);
        setFailureRevision(revision => revision + 1);
    };

    return (
        <View style={[sizeStyle, styles(colors).circular, style]}>
            {/* One image element for raster and SVG alike, decoded and cached off the
             * JS thread (memory + disk): a list of these mounts without a fetch storm,
             * and a second open costs nothing. The bundled logo stands in while the
             * remote one arrives, so a row never renders an empty disc. */}
            <Image
                source={remoteLogoUrl ?? fallback}
                placeholder={remoteLogoUrl ? fallback : undefined}
                style={{ width: '100%', height: '100%' }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
                onError={remoteLogoUrl ? () => handleError(remoteLogoUrl) : undefined}
            />
        </View>
    );
}

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({
        circular: {
            borderRadius: 9999, // Large value to ensure perfect circle
            overflow: 'hidden',
        },
    })
);
