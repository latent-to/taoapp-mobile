import { getModeLayout, type ModeLayout } from '@/src/theme';

/**
 * The app's corner and gutter tokens. One layout for the whole app — the hook stays
 * because every component already asks for its shape this way, and because asking
 * beats each component deciding.
 */
export function useModeLayout(): ModeLayout {
    return getModeLayout();
}
