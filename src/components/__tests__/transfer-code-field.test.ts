import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockAppStateListener: ((next: string) => void) | null = null;
const mockHaptic = jest.fn(() => Promise.resolve());
const mockProtection = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: () => undefined },
    AppState: {
        addEventListener: (_event: string, listener: (next: string) => void) => {
            mockAppStateListener = listener;
            return { remove: () => (mockAppStateListener = null) };
        },
    },
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock('expo-haptics', () => ({
    notificationAsync: () => mockHaptic(),
    NotificationFeedbackType: { Error: 'error' },
}));
jest.mock('@/src/components/ui/NumericKeypad', () => ({ NumericKeypad: 'Keypad' }));
jest.mock('@/src/lib/screenshot-protection', () => ({
    useAlwaysOnScreenshotProtection: (active: boolean) => mockProtection(active),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: {} }),
    spacing: {},
    textStyles: () => ({}),
    typography: { fontFamily: {} },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { TransferCodeField, formatTransferCode } =
    require('../TransferCodeField') as typeof import('../TransferCodeField');

const CODE = '4821093755126604';
const onFilled = jest.fn();

function find(type: string): any {
    function visit(node: any): any {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.map(visit).find(Boolean);
        if (node.type === type) return node.props;
        return visit(node.props?.children);
    }
    return visit(mockHarness.output);
}
const keypad = () => find('Keypad');
const shown = () => mockHarness.output.props.children[0].props.children as string;

function mount(error: string | null = null) {
    mockHarness.render(() => TransferCodeField({ onFilled, error, testIDPrefix: 'code' }));
}
function type(digits: string) {
    for (const digit of digits) {
        keypad().onKey(digit);
        mockHarness.render();
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('formatTransferCode', () => {
    it('shows the digits in the groups the extension shows, open slots as dots', () => {
        expect(formatTransferCode('')).toBe('···· ···· ···· ····');
        expect(formatTransferCode('48210')).toBe('4821 0··· ···· ····');
        expect(formatTransferCode(CODE)).toBe('4821 0937 5512 6604');
    });
});

describe('TransferCodeField', () => {
    it('uses the PIN pad and holds the field off screen capture', () => {
        mount();
        expect(keypad().variant).toBe('pin');
        expect(mockProtection).toHaveBeenCalledWith(true);
    });

    it('submits once, on the last digit, and takes nothing after it', () => {
        mount();
        type(CODE.slice(0, -1));
        expect(onFilled).not.toHaveBeenCalled();
        expect(shown()).toBe('4821 0937 5512 660·');

        type(CODE.slice(-1));
        expect(onFilled).toHaveBeenCalledWith(CODE);
        expect(keypad().disabled).toBe(true);
        type('1');
        expect(onFilled).toHaveBeenCalledTimes(1);
    });

    it('takes a digit back, and never the decimal point', () => {
        mount();
        type('48');
        keypad().onKey('.');
        keypad().onKey('backspace');
        mockHarness.render();
        expect(shown()).toBe('4··· ···· ···· ····');
    });

    it('starts over with the error haptic when the code is refused', async () => {
        mount();
        type(CODE);
        mockHarness.render(() =>
            TransferCodeField({ onFilled, error: 'Wrong code.', testIDPrefix: 'code' })
        );
        await mockHarness.flush();
        mockHarness.render();
        expect(mockHaptic).toHaveBeenCalledTimes(1);
        expect(shown()).toBe('···· ···· ···· ····');
        expect(keypad().disabled).toBe(false);
    });

    it('empties itself when the app goes to the background', () => {
        mount();
        type('4821');
        mockAppStateListener?.('background');
        mockHarness.render();
        expect(shown()).toBe('···· ···· ···· ····');
    });
});
