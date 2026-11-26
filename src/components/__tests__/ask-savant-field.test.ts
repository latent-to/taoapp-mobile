/**
 * The one field a question is typed in — the docked bar's and the chat's alike. It is the
 * shared AppTextInput, which silences the suggestion strip, and its return key sends, drawn
 * as "go": iOS draws that as the right arrow the field's send disc wears.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    Keyboard: { dismiss: jest.fn() },
    Pressable: 'Pressable',
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
    TextInput: 'TextInput',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'Animated' },
    Easing: { bezier: () => 'curve', inOut: () => 'curve', ease: 'ease' },
    cancelAnimation: () => undefined,
    interpolate: () => 0,
    interpolateColor: () => 'colour',
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    useSharedValue: (value: unknown) => ({ value }),
    withRepeat: (value: unknown) => value,
    withTiming: (value: unknown) => value,
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: () => undefined }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ addListener: () => () => undefined }),
}));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'AppTextInput' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').getModeLayout(),
}));
jest.mock('@/src/components/ui/AccentRing', () => ({ AccentRing: 'AccentRing' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/savant/SavantGlow', () => ({ SavantGlow: 'SavantGlow' }));
jest.mock('@/src/lib/savant-light', () => ({ holdSavantLight: () => () => undefined }));

const { AskSavantField } =
    require('../savant/AskSavantField') as typeof import('../savant/AskSavantField');

function find(node: any, type: string): any {
    if (!node || typeof node !== 'object') return undefined;
    if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean);
    if (node.type === type) return node.props;
    return find(node.props?.children, type);
}

afterEach(() => mockHarness.unmount());

it('is the shared text input, and sends what is typed from a return key drawn as "go"', () => {
    const onSend = jest.fn();
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => AskSavantField({ placeholder: 'Ask Savant', onSend }));
    const input = find(mockHarness.output, 'AppTextInput');
    expect(input).toBeDefined();
    expect(find(mockHarness.output, 'TextInput')).toBeUndefined();
    expect(input.returnKeyType).toBe('go');

    input.onChangeText('What is a subnet?');
    mockHarness.render();
    find(mockHarness.output, 'AppTextInput').onSubmitEditing();
    expect(onSend).toHaveBeenCalledWith('What is a subnet?');
});
