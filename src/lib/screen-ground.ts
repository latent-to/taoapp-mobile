import { ground } from '@/src/theme';

/**
 * Where a list's pinned row stands from the screen's top, as RN pins it: at rest under what
 * scrolls above it, at the top of the list once that has scrolled away, and moving with the
 * content when it is pulled down for a refresh. The ground's slice under the row follows it.
 */
export function stickyGroundY(viewportTop: number, restY: number, scrollY: number): number {
    return viewportTop + Math.max(restY - scrollY, 0);
}

/**
 * The same line for `Animated.interpolate` (extend left, clamp right): one degree down per
 * point scrolled, flat at the list's top once pinned.
 */
export function stickyGroundRange(restY: number): {
    inputRange: [number, number];
    outputRange: [number, number];
} {
    const rest = Math.max(restY, 0);
    return { inputRange: [-1, rest], outputRange: [rest + 1, 0] };
}

/**
 * The wash as a CSS gradient the platform paints natively: `color` at `strength` at the top,
 * the same colour clear by `ground.fade` of the height — never "transparent", which greys the
 * middle on its way. `color` is a `#rgb`, `#rrggbb` or `#rrggbbaa` (its own alpha is dropped:
 * the wash's strength decides). Any other colour has no wash (null) rather than a broken screen.
 */
export function groundWashGradient(color: string, strength: number): string | null {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)?.[1];
    if (!hex) return null;
    const full = hex.length === 3 ? [...hex].map(digit => digit + digit).join('') : hex;
    const [r, g, b] = [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16));
    const alpha = Math.min(Math.max(strength, 0), 1);
    const stop = (opacity: number) => `rgba(${r}, ${g}, ${b}, ${opacity})`;
    return `linear-gradient(to bottom, ${stop(alpha)} 0%, ${stop(0)} ${ground.fade * 100}%)`;
}

/**
 * Whether a page opened on a named tab ("show validators of SN 64") still follows its tabs
 * band to the top of the viewport. It follows through every band layout and every content
 * remeasure — the blocks above land asynchronously and shift the band — and stops for good
 * the moment the person drags: their hand then owns the position.
 */
export interface TabsFollow {
    /** The band laid out at `y` (scroll-content coords): scroll there, or null when not following. */
    onBandLayout(y: number): number | null;
    /**
     * The content was (re)measured: re-pin to the band's last laid-out place, or null —
     * not following, or the band not laid out yet. The guard remembers that place itself:
     * a re-pin read from anything render-lagged could send the scroll back to where the
     * band stood a layout ago.
     */
    onContentSize(): number | null;
    /** The person began to drag: never follow again. */
    release(): void;
}

export function createTabsFollow(openedOnTab: boolean): TabsFollow {
    let following = openedOnTab;
    let bandY: number | null = null;
    return {
        onBandLayout: y => {
            if (!following) return null;
            bandY = y;
            return y;
        },
        onContentSize: () => (following && bandY !== null ? bandY : null),
        release: () => {
            following = false;
        },
    };
}
