import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useCallback: (f: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(f, deps),
    useEffect: (f: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(f, deps),
}));
jest.mock('react-native', () => ({
    Platform: { OS: 'android' },
    Pressable: 'Pressable',
    View: 'View',
    Text: 'Text',
    StyleSheet: { create: (v: unknown) => v },
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('expo-haptics', () => ({
    selectionAsync: jest.fn(),
    impactAsync: jest.fn(),
    ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: { primary: 'ink', tertiary: 'disabled' } } }),
    typography: { fontSize: {} },
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
const { NumericKeypad } = require('../NumericKeypad');
const mockPlatform = require('react-native').Platform;
const onKey = jest.fn();
const onHoldClear = jest.fn();
function key(label: string): any {
    const visit = (n: any): any => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) return n.map(visit).find(Boolean);
        if (n.props?.accessibilityLabel === label) return n.props;
        return visit(n.props?.children);
    };
    return visit(mockHarness.output);
}
function mount(overrides = {}) {
    mockHarness.render(() =>
        NumericKeypad({ onKey, onHoldClear, testIDPrefix: 'test', ...overrides })
    );
}
beforeEach(() => {
    mockPlatform.OS = 'android';
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});

it.each(['android', 'ios'])(
    'deletes exactly once for %s assistive activation, without starting repeat',
    platform => {
        mockPlatform.OS = platform;
        mount();
        const k = key('Delete');
        if (platform === 'android')
            k.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
        else k.onAccessibilityTap();
        jest.advanceTimersByTime(2000);
        expect(onKey.mock.calls).toEqual([['backspace']]);
        expect(onHoldClear).not.toHaveBeenCalled();
    }
);
it('ignores unrelated accessibility actions', () => {
    mount();
    key('Delete').onAccessibilityAction({ nativeEvent: { actionName: 'longpress' } });
    expect(onKey).not.toHaveBeenCalled();
});
it('ordinary touch deletes at touch-down, with no additional release activation', () => {
    mount();
    const k = key('Delete');
    k.onPressIn();
    k.onPressOut();
    k.onPress?.();
    jest.advanceTimersByTime(2000);
    expect(onKey.mock.calls).toEqual([['backspace']]);
    expect(onHoldClear).not.toHaveBeenCalled();
});
it('retains held repeats and a single clear, then stops', () => {
    mount();
    key('Delete').onPressIn();
    jest.advanceTimersByTime(1300);
    expect(onKey).toHaveBeenCalledTimes(9);
    expect(onHoldClear).toHaveBeenCalledTimes(1);
    key('Delete').onPressOut();
    jest.advanceTimersByTime(2000);
    expect(onKey).toHaveBeenCalledTimes(9);
    expect(onHoldClear).toHaveBeenCalledTimes(1);
});
it('cancellation before the delay leaves no repeat', () => {
    mount();
    key('Delete').onPressIn();
    jest.advanceTimersByTime(100);
    key('Delete').onPressOut();
    jest.advanceTimersByTime(2000);
    expect(onKey).toHaveBeenCalledTimes(1);
});
it('disabled state stops a run and rejects both assistive entry points', () => {
    mount();
    key('Delete').onPressIn();
    mount({ disabled: true });
    key('Delete').onAccessibilityTap();
    key('Delete').onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    jest.advanceTimersByTime(2000);
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(key('Delete').disabled).toBe(true);
});
it('unmount cancels the repeat', () => {
    mount();
    key('Delete').onPressIn();
    mockHarness.unmount();
    jest.advanceTimersByTime(2000);
    expect(onKey).toHaveBeenCalledTimes(1);
});
it('assistive activation stops an old hold and uses the latest host callback', () => {
    mount();
    key('Delete').onPressIn();
    const next = jest.fn();
    mount({ onKey: next });
    key('Delete').onAccessibilityTap();
    jest.advanceTimersByTime(2000);
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(next.mock.calls).toEqual([['backspace']]);
});
it('PIN variant has the same delete action and no decimal key; digits retain onPress', () => {
    mount({ variant: 'pin' });
    expect(key('Decimal point')).toBeUndefined();
    key('1').onPress();
    key('Delete').onAccessibilityTap();
    expect(onKey.mock.calls).toEqual([['1'], ['backspace']]);
});

it.each(['android', 'ios'])('only Android registers the custom activate action (%s)', platform => {
    mockPlatform.OS = platform;
    mount();
    const k = key('Delete');
    if (platform === 'android') {
        expect(k.accessibilityActions).toEqual([{ name: 'activate' }]);
        expect(k.onAccessibilityAction).toEqual(expect.any(Function));
    } else {
        expect(k.accessibilityActions).toBeUndefined();
        expect(k.onAccessibilityAction).toBeUndefined();
        expect(k.onAccessibilityTap).toEqual(expect.any(Function));
    }
});

it.each(['amount', 'pin'] as const)(
    'is keys, not a text field: nothing it draws takes typing (%s)',
    variant => {
        mount({ variant });
        const drawn: any[] = [];
        const visit = (n: any) => {
            if (!n || typeof n !== 'object') return;
            if (Array.isArray(n)) return n.forEach(visit);
            drawn.push(n);
            visit(n.props?.children);
        };
        visit(mockHarness.output);
        expect(drawn.length).toBeGreaterThan(0);
        // An input here would be an amount field the numeric-field scan never sees.
        expect(
            drawn.filter(
                n =>
                    !['View', 'Pressable', 'Text', 'Icon'].includes(n.type) ||
                    'keyboardType' in n.props ||
                    'onChangeText' in n.props
            )
        ).toEqual([]);
    }
);
