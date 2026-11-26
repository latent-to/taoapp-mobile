/**
 * The root stack, drawn: which page each route name opens and how. Every page is a stub of
 * its own name, so a route is read by the component it hands the navigator.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({ View: 'View' }));
// What babel makes of `process.env.EXPO_PUBLIC_*` in the navigator.
jest.mock('expo/virtual/env', () => ({ env: {} }), { virtual: true });
jest.mock('@react-navigation/stack', () => ({
    createStackNavigator: () => ({ Navigator: 'Navigator', Screen: 'Screen' }),
}));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ colors: { background: {} } }) }));
jest.mock('@/src/lib/welcome-preference', () => ({
    welcomePreferenceRepository: { read: async () => 'seen', complete: async () => undefined },
}));
jest.mock('@/src/lib/wallet-store', () => ({ getDurableWallets: async () => [] }));
jest.mock('@/src/lib/launch-reveal', () => ({ setLaunchKind: () => undefined }));
jest.mock('@/src/config/env', () => ({ isProduction: true }));
jest.mock('@/src/lib/notification-navigation', () => ({
    notificationNavigationQueue: { setWelcomeReady: () => undefined },
}));

/** Each page module the root stack draws, by the name it exports. */
const PAGES: readonly (readonly [string, string])[] = [
    ['@/src/navigation/ModeTabNavigator', 'ModeTabNavigator'],
    ['@/src/navigation/WalletSetupNavigator', 'WalletSetupNavigator'],
    ['@/src/components/SubnetDetailPage', 'default'],
    ...[
        'AddAccountScreen',
        'AddProxyScreen',
        'StartOptionsScreen',
        'AccountsScreen',
        'AccountDetailsScreen',
        'PortfolioScreen',
        'BackupExportScreen',
        'KeptRecordsScreen',
        'RevealSecretScreen',
        'WalletPinScreen',
        'AppAboutScreen',
        'SettingsPageScreen',
        'ValidatorsScreen',
        'HalvingsScreen',
        'ClaimRootScreen',
        'BasketsScreen',
        'BasketBuyScreen',
        'SendScreen',
        'MyValidatorsScreen',
        'SubnetAdminScreen',
        'DeveloperScreen',
        'IdentityEditScreen',
        'ValidatorDetailScreen',
        'WelcomeScreen',
        'SavantChatScreen',
        'SavantChatsScreen',
        'ConnectSiteScreen',
        'AccountOperationScreen',
        'ActAsAccountScreen',
        'FindAccountsToActForScreen',
        'PureAddExistingScreen',
        'PendingScreen',
        'ActivityScreen',
        'PendingItemScreen',
        'MultisigShareScreen',
        'AddMultisigScreen',
        'MultisigCreateScreen',
        'MultisigImportScreen',
        'PickAccountsScreen',
        'LockedStakeScreen',
        'LockActionScreen',
    ].map(name => [`@/src/screens/${name}`, name] as const),
];
for (const [modulePath, exported] of PAGES) {
    jest.doMock(modulePath, () => ({ __esModule: true, [exported]: exported }));
}

const { RootNavigator } =
    require('@/src/navigation/RootNavigator') as typeof import('@/src/navigation/RootNavigator');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

beforeEach(async () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => RootNavigator());
    await mockHarness.flush();
});
afterEach(() => mockHarness.unmount());

const screens = () => walk(mockHarness.output).filter(node => node.type === 'Screen');
const route = (name: string) => screens().find(node => node.props.name === name)?.props;

it('registers the saved chats beside the chat as ordinary pages of the root stack', () => {
    expect(mockHarness.output.type).toBe('Navigator');
    expect(route('SavantChat')).toEqual({ name: 'SavantChat', component: 'SavantChatScreen' });
    expect(route('SavantChats')).toEqual({ name: 'SavantChats', component: 'SavantChatsScreen' });
    // Pushed and popped like any page: no presentation of their own, no sheet.
    expect(mockHarness.output.props.screenOptions.presentation).toBeUndefined();
});
