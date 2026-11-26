/**
 * Two Settings pages are opened from screens that are not pages of the tree: Dev accounts from
 * Developers, Connected sites from Connect to site (settings-tree counts on these doors).
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const mockNavigate = jest.fn();
const mockNavigation = { navigate: mockNavigate, goBack: jest.fn(), isFocused: () => true };
let mockDevAccountsShown = true;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    ScrollView: 'Scroll',
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useIsFocused: () => true,
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'Row',
    SettingsSection: 'Section',
    settingsSectionStyles: () => ({}),
}));
jest.mock('@/src/components/DeveloperNetworkSection', () => ({
    DeveloperNetworkSection: 'NetworkSection',
}));
jest.mock('@/src/components/DeveloperNetworkStatus', () => ({
    DeveloperNetworkStatus: 'NetworkStatus',
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: { id: 'finney' }, capabilities: {} }),
}));
jest.mock('@/src/hooks/useDevAccounts', () => ({
    useDevAccountsShown: () => mockDevAccountsShown,
}));
jest.mock('@/src/hooks/useDeveloperMode', () => ({
    useDeveloperMode: () => ({
        enabled: true,
        loaded: true,
        enable: jest.fn(),
        disable: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ sectionGap: 20 }) }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/components/QRScanner', () => ({ QRScanner: 'Scanner' }));
jest.mock('@/src/hooks/useSitePairing', () => ({
    PAIRING_QR_REJECTED: 'rejected',
    useSitePairing: () => ({
        pair: jest.fn(),
        paste: jest.fn(),
        pairing: false,
        accept: jest.fn(),
    }),
}));
jest.mock('@/src/settings/items', () => ({ useConnectedSitesLine: () => '2 sites' }));
jest.mock('@/src/theme', () => ({
    spacing: { md: 12, lg: 20, xl: 24 },
    textStyles: () => ({}),
    useTheme: () => ({ colors: { background: {}, text: {}, status: {} } }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { DeveloperScreen } = require('../DeveloperScreen') as typeof import('../DeveloperScreen');
const { ConnectSiteScreen } =
    require('../ConnectSiteScreen') as typeof import('../ConnectSiteScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const row = (testID: string) =>
    walk(mockHarness.output).find(node => node.type === 'Row' && node.props.testID === testID)
        ?.props;

beforeEach(() => {
    mockNavigate.mockClear();
    mockDevAccountsShown = true;
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the Settings pages opened from a screen of their own', () => {
    it('opens Dev accounts from Developers, where the dev accounts are shown', () => {
        mockHarness.render(() => DeveloperScreen());
        row('dev-accounts-door').onPress();
        expect(mockNavigate).toHaveBeenCalledWith('SettingsPage', { page: 'DevAccounts' });
        mockDevAccountsShown = false;
        mockHarness.render();
        expect(row('dev-accounts-door')).toBeUndefined();
    });

    it('opens Connected sites from Connect to site, in place of it', () => {
        mockHarness.render(() => ConnectSiteScreen());
        row('connect-site-connected').onPress();
        expect(mockNavigate).toHaveBeenCalledWith(
            'SettingsPage',
            { page: 'ConnectedSites' },
            { pop: true }
        );
    });
});
