/**
 * The mark beside a validator's name: the logo it set on chain, or the identicon its
 * address draws.
 *
 * A validator that set no logo is the common case — about one in four has one — so the
 * identicon is not a failure state, it is the other half of the design. A URL that turns
 * out not to load is remembered for the session, so a list that scrolls past the same row
 * twice does not ask for it twice.
 */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { borderRadius, dataListMark } from '@/src/theme';

/** URLs that failed this session, by hotkey. Cleared when the app restarts. */
class LogoSessionFailures {
    private readonly failed = new Map<string, Set<string>>();

    has(hotkey: string, url: string): boolean {
        return this.failed.get(hotkey)?.has(url) === true;
    }

    mark(hotkey: string, url: string): void {
        const urls = this.failed.get(hotkey) ?? new Set<string>();
        urls.add(url);
        this.failed.set(hotkey, urls);
    }
}

const validatorLogoSessionFailures = new LogoSessionFailures();

interface ValidatorLogoProps {
    hotkey: string;
    /** The `image` the identity carries; '' when it set none. */
    url?: string;
    size?: number;
}

export function ValidatorLogo({ hotkey, url, size = dataListMark.disc }: ValidatorLogoProps) {
    const [, setFailureRevision] = useState(0);
    const trimmed = url?.trim() ?? '';
    const usable =
        trimmed !== '' && !validatorLogoSessionFailures.has(hotkey, trimmed) ? trimmed : null;

    return (
        <View style={[{ width: size, height: size }, styles.circular]}>
            {/* The identicon the row already knows how to draw stands in while the
                logo loads over mobile data — never an empty disc. The loaded image
                simply covers it. */}
            <SubstrateIdenticon value={hotkey} size={size} />
            {usable !== null && (
                <Image
                    source={usable}
                    style={[styles.fill, StyleSheet.absoluteFill]}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    transition={150}
                    onError={() => {
                        validatorLogoSessionFailures.mark(hotkey, usable);
                        setFailureRevision(revision => revision + 1);
                    }}
                />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    circular: {
        borderRadius: borderRadius.full,
        overflow: 'hidden',
    },
    fill: {
        width: '100%',
        height: '100%',
    },
});
