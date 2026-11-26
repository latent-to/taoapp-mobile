/**
 * The pinned footer of a full screen keeps its actions above the home indicator: by the inset
 * where the phone has one, by the plain step where it has none, and on the screen gutter while
 * the keyboard, which covers the indicator, is up.
 */
let mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
let mockKeyboardShown = false;
// The gutter told apart from the plain step by its value.
const mockLayout = { screenPadding: 10 };

jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    View: 'View',
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }));
jest.mock('@/src/hooks/useKeyboardShown', () => ({ useKeyboardShown: () => mockKeyboardShown }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => mockLayout }));
jest.mock('@/src/theme', () => ({ spacing: { sm: 8, md: 12, base: 16 } }));

const { ScreenFooter } = require('../ScreenFooter') as typeof import('../ScreenFooter');

const paddingBottom = () => {
    const footer = ScreenFooter({ children: 'Continue' }) as any;
    const styles = [footer.props.style].flat(Infinity).filter(Boolean);
    return Object.assign({}, ...styles).paddingBottom;
};

beforeEach(() => {
    mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
    mockKeyboardShown = false;
});

describe('screen footer', () => {
    it('stands above the home indicator by its inset', () => {
        mockInsets = { ...mockInsets, bottom: 34 };
        expect(paddingBottom()).toBe(34);
    });

    it('keeps the plain step where the phone has no home indicator, or a thinner one', () => {
        expect(paddingBottom()).toBe(12);
        mockInsets = { ...mockInsets, bottom: 5 };
        expect(paddingBottom()).toBe(12);
    });

    it('sits on the screen gutter while the keyboard covers the indicator', () => {
        mockInsets = { ...mockInsets, bottom: 34 };
        mockKeyboardShown = true;
        expect(paddingBottom()).toBe(10);
    });
});
