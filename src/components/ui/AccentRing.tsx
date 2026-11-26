/**
 * The accent ring a control wears: a stroke flush with the shape's own edge — it
 * covers the wearer's rim, so no sliver of the fill shows outside it — flowing
 * accent-to-lavender on dark. On the light theme it stays
 * the accent all the way round — the lavender end falls to 2.4:1 there, under the 3:1 a
 * control's edge needs.
 *
 * One drawing for every wearer — so a ring tweak cannot leave the family in two
 * dresses — with two sanctioned weights: the folded Ask Savant glyph keeps the full
 * 2pt ring that marks it out over the tab bar, while the swap's flip button and the
 * chosen amount card wear the hairline 1pt (the card dims it to half strength: the
 * full gradient reads as a shout on a surface that large). A round wearer is the
 * rounded rect whose corner is half its size. The `error` tone is the same ring in
 * the error ink, for a wearer whose content is wrong.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import { componentSizes, useTheme, type ColorPalette } from '@/src/theme';

/**
 * The two inks of the accent ring, for every ring in the app: accent to lavender on the
 * dark page, the accent all the way round on the light one, where the lavender falls
 * under the 3:1 a control's edge needs. Savant's turning ring is built from these too.
 */
export function accentRingInks(
    colors: ColorPalette,
    themeMode: 'light' | 'dark',
    tone: 'accent' | 'error' = 'accent'
): { start: string; end: string } {
    if (tone === 'error') return { start: colors.status.error, end: colors.status.error };
    return {
        start: colors.accent.primary,
        end: themeMode === 'light' ? colors.accent.primary : colors.accent.secondary,
    };
}

export function AccentRing({
    width,
    height = width,
    radius = width / 2,
    tone = 'accent',
    stroke = componentSizes.focusRing,
}: {
    width: number;
    height?: number;
    /** The wearer's corner radius; a disc by default. */
    radius?: number;
    tone?: 'accent' | 'error';
    /** The ring's weight: the full 2pt by default, or the 1pt hairline. */
    stroke?: 1 | 2;
}) {
    /** Half the stroke inside the edge, so the line sits flush with the wearer. */
    const inset = stroke / 2;
    const { colors, themeMode } = useTheme();
    const ringId = `accent-ring-${React.useId().replace(/[^a-zA-Z0-9]/g, '')}`;
    const { start: ringStart, end: ringEnd } = accentRingInks(colors, themeMode, tone);

    return (
        // Stretched to the wearer by layout, drawn in its own coordinates by viewBox:
        // the canvas's four edges are the wearer's four edges by definition, so a
        // fractional measured size cannot round one side away from the other — the
        // fraction becomes an invisible uniform scale instead of a missing edge.
        <Svg
            style={StyleSheet.absoluteFill}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            pointerEvents="none"
        >
            <Defs>
                <SvgLinearGradient id={ringId} x1="0" y1="0" x2="1" y2="0">
                    <Stop offset="0" stopColor={ringStart} />
                    <Stop offset="1" stopColor={ringEnd} />
                </SvgLinearGradient>
            </Defs>
            <Rect
                x={inset}
                y={inset}
                width={Math.max(0, width - inset * 2)}
                height={Math.max(0, height - inset * 2)}
                rx={Math.max(0, radius - inset)}
                stroke={`url(#${ringId})`}
                strokeWidth={stroke}
                fill="none"
            />
        </Svg>
    );
}
