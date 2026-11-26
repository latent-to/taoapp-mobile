/**
 * The list-detail frame: with one pane it draws only the pane a phone shows, at the place it
 * holds with two, so a fold never remounts it.
 */
let mockWindow = { width: 390, height: 844 };
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
);
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { TwoPane } from '@/src/components/ui/TwoPane';

/** The frame's row: its three slots, list, seam and detail, each drawn or `false`. */
const slots = (twoPane: boolean, kept?: 'list' | 'detail') =>
    (TwoPane({ twoPane, list: 'LIST', detail: 'DETAIL', kept }) as any).props.children.props
        .children as any[];
const content = (slot: any) =>
    !slot
        ? slot
        : slot.props.children.type === 'Divider'
          ? 'SEAM'
          : slot.props.children.props.children;

describe('a list beside its detail', () => {
    it('draws the list, the seam and the detail where two panes fit', () => {
        mockWindow = { width: 852, height: 883 };
        expect(slots(true).map(content)).toEqual(['LIST', 'SEAM', 'DETAIL']);
    });

    it('keeps the list alone on a phone, at its own place', () => {
        expect(slots(false).map(content)).toEqual(['LIST', false, false]);
    });

    it('keeps the detail alone where the detail is the phone’s page, at its own place', () => {
        expect(slots(false, 'detail').map(content)).toEqual([false, false, 'DETAIL']);
        // Matched by name as well as by place.
        expect(slots(false, 'detail')[2].key).toBe('detail');
        expect(slots(true)[2].key).toBe('detail');
    });
});
