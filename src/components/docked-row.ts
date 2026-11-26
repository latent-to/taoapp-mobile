/**
 * The dock row's own steps above and below the field: read by its style, by its seam (kept at the
 * field's waist), by the gap it keeps above the keyboard, and by the room the pages leave it.
 * Tighter below than above: the tab bar adds its own inset over the icons, and the two stacked
 * read as a hole between the field and the tabs. Kept apart from the dock so the pages read it
 * without loading the dock.
 */
import { spacing } from '@/src/theme';

export const DOCK_ROW_STEP = { above: spacing.sm, below: spacing.xs } as const;
