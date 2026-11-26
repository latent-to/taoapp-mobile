jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Button',
    View: 'View',
}));
jest.mock('@/src/components/ui/AppSwitch', () => ({ AppSwitch: 'AppSwitch' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/InlineSegmented', () => ({ InlineSegmented: 'InlineSegmented' }));
const mockShowHelp = jest.fn();
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: mockShowHelp }) }));
const mockColors = { text: {}, background: {}, accent: {} };
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import { ToggleRow } from '@/src/components/ui/ToggleRow';

const draw = (props: Partial<Parameters<typeof ToggleRow>[0]>) =>
    ToggleRow({
        label: 'Use as default for Treasury',
        value: true,
        onValueChange: () => undefined,
        ...props,
    });

describe('a toggle row, to a screen reader', () => {
    it('is one switch, its caption said with its name', () => {
        const row = draw({ description: 'Up to Team vault' }).props;
        expect(row.accessibilityRole).toBe('switch');
        expect(row.accessibilityLabel).toBe('Use as default for Treasury, Up to Team vault');
        expect(row.accessibilityState).toEqual({ checked: true, disabled: false });
    });

    it('reaches its (?) by an Explain action, as a settings row does', () => {
        const row = draw({ help: 'route-remember' }).props;
        expect(row.accessibilityActions).toEqual([{ name: 'explain', label: 'Explain' }]);
        row.onAccessibilityAction({ nativeEvent: { actionName: 'explain' } });
        expect(mockShowHelp).toHaveBeenCalledWith('route-remember');
        expect(draw({}).props.accessibilityActions).toBeUndefined();
    });

    it('toggles from anywhere on the row', () => {
        const onValueChange = jest.fn();
        draw({ onValueChange }).props.onPress();
        expect(onValueChange).toHaveBeenCalledWith(false);
    });
});
