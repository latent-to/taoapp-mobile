import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Button',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Feather' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
// One stable palette object: the style cache is keyed by its identity.
const mockColors = {
    text: { primary: '#1', secondary: '#2', tertiary: '#3' },
    background: { tertiary: '#4' },
    accent: { primary: '#5' },
};
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import { NumberStepper } from '@/src/components/ui/NumberStepper';

type Node = { type: unknown; props: Record<string, any> };
const onChange = jest.fn();
const draw = (props: Partial<Parameters<typeof NumberStepper>[0]> = {}) => {
    mockHarness.render(() =>
        NumberStepper({
            value: 2,
            min: 1,
            max: 3,
            onChange,
            label: 'Approvals needed',
            suffix: 'of 3',
            ...props,
        })
    );
    const root = mockHarness.output as Node;
    const [less, shown, more] = root.props.children as Node[];
    return { root, less, shown, more };
};

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    onChange.mockReset();
});

describe('a whole number, one step down or up', () => {
    it('says "2 of 3", and steps one at a time within its bounds', () => {
        const { root, less, more } = draw();
        expect(root.props.accessibilityRole).toBe('adjustable');
        expect(root.props.accessibilityValue).toEqual({ min: 1, max: 3, now: 2, text: '2 of 3' });
        less.props.onPress();
        more.props.onPress();
        expect(onChange.mock.calls).toEqual([[1], [3]]);
    });

    it('cannot go below its least or above its most', () => {
        expect(draw({ value: 1 }).less.props.disabled).toBe(true);
        expect(draw({ value: 3 }).more.props.disabled).toBe(true);
        // A value left over from a wider bound is shown clamped.
        expect(draw({ value: 5, max: 2 }).root.props.accessibilityValue.now).toBe(2);
        expect(draw({ disabled: true }).more.props.disabled).toBe(true);
    });

    it('answers a screen reader’s increment and decrement, and nothing past the ends', () => {
        const { root } = draw({ value: 1, max: 2 });
        root.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
        root.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
        expect(onChange.mock.calls).toEqual([[2]]);
    });
});

describe('a number typed in on the number pad', () => {
    const editable = { value: 25, min: 1, max: 4_294_967_295, editable: true, suffix: 'blocks' };

    it('takes digits only, and a whole number in bounds as the value', () => {
        const { shown } = draw(editable);
        expect(shown.props.keyboardType).toBe('number-pad');
        expect(shown.props.maxLength).toBe(10);
        shown.props.onFocus();
        shown.props.onChangeText('1a20');
        expect(onChange).toHaveBeenLastCalledWith(120);
    });

    it('never takes zero; left empty or at zero, it settles on its least', () => {
        const { shown } = draw(editable);
        shown.props.onFocus();
        shown.props.onChangeText('0');
        expect(onChange).not.toHaveBeenCalled();
        draw(editable).shown.props.onBlur();
        expect(onChange).toHaveBeenLastCalledWith(1);
        const again = draw(editable).shown;
        again.props.onFocus();
        again.props.onChangeText('');
        draw(editable).shown.props.onBlur();
        expect(onChange).toHaveBeenLastCalledWith(1);
    });

    it('names each button to a screen reader once the stepper is no longer one element', () => {
        const typed = draw({ ...editable, label: 'Delay in blocks' });
        expect(typed.root.props.accessible).toBe(false);
        expect(typed.less.props.accessibilityLabel).toBe('Decrease Delay in blocks');
        expect(typed.more.props.accessibilityLabel).toBe('Increase Delay in blocks');
        expect(typed.more.props.accessibilityRole).toBe('button');
        expect(typed.less.props.importantForAccessibility).toBe('auto');
        // Stepped only, the whole is one adjustable element and the buttons stay out of it.
        const stepped = draw();
        expect(stepped.root.props.accessible).toBe(true);
        expect(stepped.less.props.importantForAccessibility).toBe('no');
    });

    it('steps while the number pad is up: the field shows the step, and leaving keeps it', () => {
        // The sheet keeps the pad up through a tap on − or +, so the field is still focused.
        draw(editable).shown.props.onFocus();
        draw(editable).more.props.onPress();
        expect(onChange).toHaveBeenLastCalledWith(26);
        const stepped = draw({ ...editable, value: 26 }).shown;
        expect(stepped.props.value).toBe('26');
        // The caret follows the new number, so what is typed next goes after it.
        expect(stepped.props.selection).toEqual({ start: 2, end: 2 });
        stepped.props.onBlur();
        expect(onChange).toHaveBeenLastCalledWith(26);
        expect(onChange).not.toHaveBeenCalledWith(25);
        // Back in the field, a tap selects the number whole again.
        expect(draw({ ...editable, value: 26 }).shown.props.selection).toBeUndefined();
    });
});
