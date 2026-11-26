/**
 * The window's shape, decided once: which layout the app draws in a window of this size.
 *
 * A phone, a folded phone and a short split-screen window keep the phone layout. A window
 * with room — an unfolded book-style foldable, iPhone Duo's inner display, an iPad — gets a
 * centred column and, where the content earns it, a second pane. Size classes follow the
 * window, never the device (Material 3 window size classes; Apple: "an iPhone app can have
 * any combination of size classes").
 *
 * Pure: `useWindowLayout()` (src/hooks) feeds it the live window and safe area; this file
 * never reads either itself, so every size is testable.
 */
import { appLayout, componentSizes } from './index';

/** Under this width a window is compact, in dp/pt (Material 3 window size classes). */
const COMPACT_WIDTH_BELOW = 600;

/** Under this height a window is compact: a phone or a Duo outer display on its side. */
const COMPACT_HEIGHT_BELOW = 480;

/**
 * What a layout needs, not what a device is.
 * - `list` / `detailMin`: each pane is at least a small phone (360, its gutters inside): the list
 *   pane draws the phone layout as it is, the detail lays out as a window of its width.
 * - `column`: a single-pane page's readable width; `sheet`: a bottom sheet's width.
 * - `phonePad`: a PIN pad keeps a phone's width inside a wide column.
 */
export const paneWidths = {
    list: 360,
    detailMin: 360,
    column: 600,
    sheet: 600,
    phonePad: 360,
} as const;

/** The dotted seam between two panes (a vertical Divider). */
const SEAM = 2;

/**
 * Once two panes are drawn they stay until the room falls this far under the line: one fold or
 * a dragged split screen that reports several sizes near 722 does not flip panes back and forth.
 */
const TWO_PANE_MARGIN = 24;

export type WindowHeightClass = 'compact' | 'regular';
type Sides = { left: number; right: number };

export type WindowLayout = {
    width: number;
    height: number;
    heightClass: WindowHeightClass;
    /** Compact width or compact height: today's phone layout, untouched. */
    phone: boolean;
    /** The one place the side safe-area insets are read (a Duo's rail, a phone on its side). */
    sideInsets: Sides;
    /** The window's width clear of its side insets. */
    usableWidth: number;
    /** A single-pane page's width, its two gutters included (600 + 2 × 12); a phone's window, clear of its side insets. */
    columnWidth: number;
    /**
     * What a page adds outside its gutter on each side to stand in the column: half the room
     * the column leaves, plus that side's inset. On a phone, the side inset alone (zero upright).
     */
    columnInset: Sides;
    /** The column's content width, its gutters taken off: what a line of text or a toast may span. */
    columnContentWidth: number;
    /** Where a sheet's left edge stands: centred in the room the side insets leave. */
    sheetLeft: number;
    /** A list beside its detail fits, each pane at least a small phone (360). */
    twoPane: boolean;
    /** A bottom sheet's width; a phone's window, clear of its side insets. */
    sheetWidth: number;
    /** A bottom sheet's tallest reach. */
    sheetMaxHeight: number;
};

type WindowFrame = { width: number; height: number };

/** Portrait is locked while the window's smallest side is a phone's and no screen wants turning. */
export function portraitLocked(frame: WindowFrame, wantsRotation = false): boolean {
    return Math.min(frame.width, frame.height) < COMPACT_WIDTH_BELOW && !wantsRotation;
}

export function windowLayoutFor(
    frame: WindowFrame,
    insets: Sides = { left: 0, right: 0 }
): WindowLayout {
    const { width, height } = frame;
    // The page gutter both panes and the column keep.
    const GUTTER = appLayout.screenPadding;
    const heightClass: WindowHeightClass = height < COMPACT_HEIGHT_BELOW ? 'compact' : 'regular';
    const phone = width < COMPACT_WIDTH_BELOW || heightClass === 'compact';
    const sideInsets = { left: Math.max(0, insets.left), right: Math.max(0, insets.right) };
    const usable = Math.max(0, width - sideInsets.left - sideInsets.right);
    const columnWidth = phone ? usable : Math.min(usable, paneWidths.column + 2 * GUTTER);
    // A phone's column is its window, clear of a side inset (iPhone Duo's outer display has a
    // camera and status column on its right even upright; a phone on its side, its notch).
    const spare = phone ? 0 : (usable - columnWidth) / 2;
    const columnInset = { left: sideInsets.left + spare, right: sideInsets.right + spare };
    const sheetWidth = phone ? usable : Math.min(usable, paneWidths.sheet);
    const twoPane = !phone && usable - SEAM >= paneWidths.list + paneWidths.detailMin;
    return {
        width,
        height,
        heightClass,
        phone,
        sideInsets,
        usableWidth: usable,
        columnWidth,
        columnInset,
        columnContentWidth: columnWidth - 2 * GUTTER,
        twoPane,
        sheetWidth,
        sheetLeft: sideInsets.left + (usable - sheetWidth) / 2,
        sheetMaxHeight: height * componentSizes.sheet.heightShare,
    };
}

/**
 * Two panes, given whether they are drawn now: the line to enter, `TWO_PANE_MARGIN` under it to
 * leave: one fold that reports several sizes does not flip the panes back and forth.
 */
export function twoPaneHeld(layout: WindowLayout, wasTwoPane: boolean): boolean {
    if (layout.twoPane || !wasTwoPane || layout.phone) return layout.twoPane;
    return layout.usableWidth - SEAM >= paneWidths.list + paneWidths.detailMin - TWO_PANE_MARGIN;
}

/**
 * A two-pane screen's split: the list a small phone wide, the detail the rest, the seam between,
 * all inside the room the side insets leave. Only meaningful where `twoPane` is true.
 */
export function listDetailWidths(layout: WindowLayout): {
    list: number;
    seam: number;
    detail: number;
} {
    return {
        list: paneWidths.list,
        seam: SEAM,
        detail: Math.max(0, layout.usableWidth - paneWidths.list - SEAM),
    };
}

/**
 * The page's sides: the one gutter, plus the column's inset (on a phone, just its side inset —
 * zero upright, so an upright phone keeps exactly the gutter). Built here once; frames spread it.
 */
export function pageSides(screenPadding: number, columnInset: Sides) {
    return {
        paddingLeft: screenPadding + columnInset.left,
        paddingRight: screenPadding + columnInset.right,
    };
}

/** A band that runs to the window's edges past the column, its content kept in the column. */
export function bandSides(screenPadding: number, columnInset: Sides) {
    const page = pageSides(screenPadding, columnInset);
    return { ...page, marginLeft: -page.paddingLeft, marginRight: -page.paddingRight };
}

/** The column's inset alone, for a frame whose own gutter is drawn inside it (the tab bar). */
export function columnSides(columnInset: Sides) {
    return { paddingLeft: columnInset.left, paddingRight: columnInset.right };
}

/** Keeps a drawing that spans the window clear of its side insets (a Duo's rail): margins. */
export function clearOfSideInsets(sideInsets: Sides) {
    return { marginLeft: sideInsets.left, marginRight: sideInsets.right };
}
