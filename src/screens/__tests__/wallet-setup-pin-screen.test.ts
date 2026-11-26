/**
 * The PIN gate at the head of wallet setup, drawn with its navigation and ceremony stood in:
 * it frames its own page on the gutter, as every screen of the setup stack does.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { appLayout } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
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
    StyleSheet: { create: (value: unknown) => value },
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ replace: jest.fn(), getParent: () => undefined }),
    useRoute: () => ({ params: { next: 'CreateAccount' } }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({ state: { status: 'disabled' } }),
}));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/PinCeremony', () => ({ PinCeremony: 'Ceremony' }));

const { WalletSetupPinScreen } =
    require('../onboarding/WalletSetupPinScreen') as typeof import('../onboarding/WalletSetupPinScreen');

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it('frames its own page on the gutter: the setup navigator hands it none', () => {
    const page = mockHarness.render(() => WalletSetupPinScreen());
    expect(page.type).toBe('View');
    expect(Object.assign({}, ...[page.props.style].flat(Infinity)).padding).toBe(
        appLayout.screenPadding
    );
    expect(page.props.children.map((child: any) => child.type)).toEqual(['Header', 'Ceremony']);
});
