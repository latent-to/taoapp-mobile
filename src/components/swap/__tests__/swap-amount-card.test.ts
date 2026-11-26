/**
 * The amount card, rendered: Swap's "You pay" and "You receive" and Send's amount. Its field
 * types through the one amount edit with the field's own places, keeps the system keyboard
 * down (the page's pad types; a hardware key still goes through the same edit), and sets the
 * amount in the headline figure style.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('react-native', () => ({
    ...jest.requireActual('@/src/lib/__mocks__/react-native'),
    Pressable: 'Pressable',
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 0.5 },
    Text: 'Text',
    TextInput: 'TextInput',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { Text: 'AnimatedText', View: 'AnimatedView' },
    cancelAnimation: () => undefined,
    interpolateColor: () => 'ink',
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    useSharedValue: (value: unknown) => ({ value }),
    withDelay: (_: number, value: unknown) => value,
    withRepeat: (value: unknown) => value,
    withSequence: (...values: unknown[]) => values[0],
    withTiming: (value: unknown) => value,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/components/ui/AccentRing', () => ({ AccentRing: 'AccentRing' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'AppTextInput' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'SkeletonBox' }));
jest.mock('@/src/components/SubnetLogo', () => ({
    SubnetLogo: 'SubnetLogo',
    SUBNET_LOGO_DIMENSIONS: { md: { width: 24, height: 24 } },
}));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'SubstrateIdenticon',
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/swap/DetailsGroup', () => ({ LiveHelpHint: 'LiveHelpHint' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const { SwapAmountCard } = require('../SwapAmountCard') as typeof import('../SwapAmountCard');
const { figureStyle, typography } = jest.requireActual('@/src/theme');

const onChangeValue = jest.fn();

function render(props: Record<string, unknown> = {}) {
    mockHarness.render(() =>
        SwapAmountCard({
            label: 'You pay',
            value: '',
            onChangeValue,
            unit: 'τ',
            testID: 'card',
            ...props,
        } as Parameters<typeof SwapAmountCard>[0])
    );
}
function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const field = () => walk(mockHarness.output).find(node => node.type === 'AppTextInput')!.props;
const flatStyle = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the amount card’s field', () => {
    it('hands what is typed to the one amount edit, with the field’s own places', () => {
        render({ value: '' });
        // A zero into an empty field opens a fraction, as the pad's key does.
        field().onChangeText('0');
        expect(onChangeValue).toHaveBeenLastCalledWith('0.');

        render({ value: '1.5' });
        // Nine places by default: a tenth decimal is cut, never rounded.
        field().onChangeText('1.1234567899');
        expect(onChangeValue).toHaveBeenLastCalledWith('1.123456789');

        // A currency of two places cuts at two, a hardware key included.
        render({ value: '1.5', maxDecimals: 2 });
        field().onChangeText('1.555');
        expect(onChangeValue).toHaveBeenLastCalledWith('1.55');
    });

    it('keeps the system keyboard down: the page’s pad types into it', () => {
        render();
        expect(field()).toMatchObject({
            showSoftInputOnFocus: false,
            keyboardType: 'decimal-pad',
        });
    });

    it('sets the amount in the headline figure style', () => {
        render({ value: '12.5' });
        expect(flatStyle(field().style)).toMatchObject(figureStyle(typography.fontSize.xxl));
    });
});
