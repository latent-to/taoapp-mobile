/**
 * The TAO.app adaptive lettermark: the beveled "T" glyph alone, no tile behind it.
 * The contour matches assets/brand/taoapp-lettermark-adaptive.svg (vendored source
 * of truth) — adapt the rendering here if the stack changes, never the contour.
 *
 * The viewBox is tightened to the glyph's ink bounds, so `size` is the rendered
 * width of the mark itself and the height follows the glyph's aspect ratio —
 * no invisible padding around the drawing.
 */
import React from 'react';
import Svg, { Path } from 'react-native-svg';
import { LETTERMARK_INK, LETTERMARK_PATH } from '@/src/lib/welcome/lettermark';

interface TaoLettermarkProps {
    /** Rendered width of the mark; height follows the glyph's aspect ratio. */
    size: number;
    color: string;
}

export function TaoLettermark({ size, color }: TaoLettermarkProps) {
    return (
        <Svg
            width={size}
            height={(size * LETTERMARK_INK.height) / LETTERMARK_INK.width}
            viewBox={`${LETTERMARK_INK.x} ${LETTERMARK_INK.y} ${LETTERMARK_INK.width} ${LETTERMARK_INK.height}`}
            fill={color}
        >
            <Path d={LETTERMARK_PATH} />
        </Svg>
    );
}
