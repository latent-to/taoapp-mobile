/**
 * The screen's wash, as what is drawn on it reads it: kept apart from `ScreenGround` (its
 * animation and native parts) so a pill can ask whether it stands on a wash without them.
 */
import { createContext, useContext, type RefObject } from 'react';
import type { Animated, ViewInstance } from 'react-native';

export interface GroundLayer {
    readonly key: number;
    readonly color: string;
    readonly opacity: Animated.Value;
}

export interface GroundValue {
    /** The screen's frame: every slice is placed from its top edge. */
    readonly frameRef: RefObject<ViewInstance | null>;
    readonly height: number;
    readonly layers: readonly GroundLayer[];
    /** The wash's strength at the top, 0…1. */
    readonly strength: number;
}

export const GroundContext = createContext<GroundValue | null>(null);

/**
 * Whether what is drawn here lies on a screen's wash of colour (the account's, the accent's): a
 * see-through fill over it takes the wash's colour, whatever that is.
 */
export function useOnScreenWash(): boolean {
    return useContext(GroundContext) !== null;
}
