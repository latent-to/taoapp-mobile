import React, { useMemo } from 'react';
import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { toSvg } from 'jdenticon/browser';
import { identiconHash } from '@/src/lib/identicon';

interface Props {
    value?: string | Uint8Array | null;
    size?: number;
    prefix?: number;
    /**
     * jdenticon's inner margin, a share of the size. Its default suits a mark that fills a row;
     * a small mark inside a line of text draws without it, or it reads as a dotted square.
     */
    padding?: number;
}

/**
 * Where the mark's ink starts inside its box: jdenticon's default inner margin is 8% of the
 * size on every side. Content set level with the mark aligns to this edge, not the box's.
 */
export function identiconInset(size: number): number {
    return Math.round(size * 0.08);
}

export function SubstrateIdenticon({ value, size = 64, prefix, padding }: Props) {
    const hash = useMemo(() => identiconHash(value, prefix), [value, prefix]);

    const xml = useMemo(() => {
        if (hash === '') return null;
        try {
            return padding === undefined ? toSvg(hash, size) : toSvg(hash, size, padding);
        } catch {
            return null;
        }
    }, [hash, size, padding]);

    if (!xml) return <View style={{ width: size, height: size }} />;

    return <SvgXml xml={xml} width={size} height={size} />;
}
