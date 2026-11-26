/**
 * The tab bar's styles, in a module of their own: the navigator draws the bar with them,
 * and the screens and docked fields that restyle it import them from here — not from the
 * navigator, which imports those screens, so nothing loads in a circle.
 */
import { type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * The tab bar's one style, exported so a screen that hides the bar (the sideways
 * subnet table) can put it back exactly as the navigator drew it — a per-screen
 * `tabBarStyle: undefined` does not fall back, it erases. Routed through the style
 * cache like every palette-taking factory.
 */
export const modeTabBarStyles = memoStyles((colors: ColorPalette) => ({
    bar: {
        // Chrome, not card: navigation must never share a surface with content.
        backgroundColor: colors.background.chrome,
        borderTopColor: colors.separator.chrome,
        borderTopWidth: 1,
    },
    /**
     * For a screen hosting the Ask Savant bar: its seam already draws the hairline
     * higher, at the field's waist, and the bar's own line here would cut the raised
     * surface in half. Transparent rather than zero width, so the bar keeps its height.
     */
    seamedBar: {
        backgroundColor: colors.background.chrome,
        borderTopColor: 'transparent',
        borderTopWidth: 1,
    },
    /**
     * Each tab's own ground, under its screen. Without it the navigator paints its default
     * light grey there: always covered by the screen, until a switch fades the screen — Android
     * applies the fade to every layer apart, and the grey shows through as a pale panel.
     */
    scene: {
        backgroundColor: colors.background.primary,
    },
}));
