/**
 * The live window, read in one place. Everything in `src` that needs the window's size or the
 * side safe-area insets asks here; `window-reads.test.ts` fails on a direct
 * `Dimensions.get` or `useWindowDimensions` anywhere else (a few full-screen drawings are
 * listed there with their reason).
 *
 * The decision itself is `windowLayoutFor` (src/theme/window-layout.ts), pure and tested.
 */
import {
    createContext,
    createElement,
    useContext,
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type ReactNode,
} from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
    portraitLocked,
    twoPaneHeld,
    windowLayoutFor,
    type WindowLayout,
} from '@/src/theme/window-layout';

// Screens that may turn sideways while they are in front (the detailed Subnets table). A count,
// so two screens asking and one leaving still leaves the request standing.
let rotationRequests = 0;
const rotationListeners = new Set<() => void>();
const subscribeRotation = (listener: () => void) => {
    rotationListeners.add(listener);
    return () => {
        rotationListeners.delete(listener);
    };
};
const rotationWanted = () => rotationRequests > 0;

/** Whether a screen in front asks to turn, followed live. */
function useRotationWanted(): boolean {
    return useSyncExternalStore(subscribeRotation, rotationWanted);
}

/** While `wanted`, the window may turn even where portrait is otherwise locked. */
export function useWantsRotation(wanted: boolean): void {
    useEffect(() => {
        if (!wanted) return;
        rotationRequests += 1;
        rotationListeners.forEach(listener => listener());
        return () => {
            rotationRequests -= 1;
            rotationListeners.forEach(listener => listener());
        };
    }, [wanted]);
}

// A pane of a two-pane screen is a window of its own width for everything drawn in it: a 360
// pane lays out as a small phone does. Sheets, toasts and the orientation lock read the app's
// real window (`useAppWindowLayout`).
const PaneWidthContext = createContext<number | null>(null);

/** Draws `children` as in a window `width` wide, the window's height kept; `null`, the app's. */
export function WindowPane({ width, children }: { width: number | null; children: ReactNode }) {
    return createElement(PaneWidthContext.Provider, { value: width }, children);
}

/** The window's layout — a pane's, inside a `WindowPane`: classes, column, panes, sheet size. */
export function useWindowLayout(): WindowLayout {
    const paneWidth = useContext(PaneWidthContext);
    const app = useAppWindowLayout();
    return paneWidth === null ? app : windowLayoutFor({ width: paneWidth, height: app.height });
}

/** The app's own window, whatever pane a component is drawn in (a sheet is drawn over all). */
export function useAppWindowLayout(): WindowLayout {
    const { width, height } = useWindowDimensions();
    const { left, right } = useSafeAreaInsets();
    return windowLayoutFor({ width, height }, { left, right });
}

const TwoPaneContext = createContext<boolean | null>(null);

/**
 * Holds two panes across the margin (`twoPaneHeld`) once for the whole app, at its root: a
 * screen mounted later reads the same answer as the screens already drawn.
 */
export function TwoPaneProvider({ children }: { children: ReactNode }) {
    const layout = useAppWindowLayout();
    const drawn = useRef(layout.twoPane);
    drawn.current = twoPaneHeld(layout, drawn.current);
    return createElement(TwoPaneContext.Provider, { value: drawn.current }, children);
}

/** Whether a two-pane screen draws both panes now. */
export function useTwoPane(): boolean {
    const held = useContext(TwoPaneContext);
    if (held === null) throw new Error('useTwoPane must be used within a TwoPaneProvider');
    return held;
}

/**
 * Whether portrait is locked now. Needs no safe area, so the orientation owner can run at the
 * very root, before any provider — the storage recovery surface included.
 */
export function useLockPortrait(): boolean {
    const { width, height } = useWindowDimensions();
    const wantsRotation = useRotationWanted();
    return portraitLocked({ width, height }, wantsRotation);
}
