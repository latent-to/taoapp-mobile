/**
 * A segment no one can choose now, in either segmented control (`SegmentedControl`,
 * `InlineSegmented`): the one chosen keeps its place on a muted plate with its full ink, so the
 * choice still reads; another stands on the muted surface with quiet ink. Never opacity, and only
 * colours change: nothing moves by a pixel. Enabled segments keep each control's own look and
 * inks (2026-10-14).
 */
import { alpha, type ColorPalette } from '@/src/theme';

/**
 * A segment's ground and ink where it can be chosen, in the filled form (`role="radio"` of
 * `SegmentedControl`, and `FilterChips`): off on a whisper of the ink — enough ground to say
 * "button" — chosen on the accent with the page's ink. One source, so no control imitates it.
 */
export function segmentLook(
    colors: ColorPalette,
    chosen: boolean
): { readonly fill: string; readonly ink: string } {
    return chosen
        ? { fill: colors.accent.primary, ink: colors.background.primary }
        : { fill: colors.text.primary + alpha.whisper, ink: colors.text.secondary };
}

/** The pill reads at 34pt; the finger gets the 44pt the HIG asks for, above and below. */
export const SEGMENT_HIT_SLOP = { top: 5, bottom: 5, left: 0, right: 0 } as const;

export function disabledSegmentLook(
    colors: ColorPalette,
    selected: boolean
): { readonly fill: string; readonly ink: string } {
    return selected
        ? { fill: colors.text.primary + alpha.soft, ink: colors.text.primary }
        : { fill: colors.background.tertiary, ink: colors.text.tertiary };
}
