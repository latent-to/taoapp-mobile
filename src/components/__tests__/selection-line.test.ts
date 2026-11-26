/**
 * A list of checkboxes has one line over it: what is chosen, and "Select all" / "Deselect all"
 * (2026-10-28). The backup pair draws it from the one component, in the one wording
 * (backup-export-screen and restore-backup-screen draw them).
 */
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
import { selectAllLabel } from '../ui/SelectionLine';

it('offers to choose all until all are chosen, then to undo it', () => {
    expect(selectAllLabel(false)).toBe('Select all');
    expect(selectAllLabel(true)).toBe('Deselect all');
});
