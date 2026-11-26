/**
 * The import screen offers a new account the name every unnamed account gets: the next number
 * after all the accounts on the phone, any network's, and imports under the name it shows.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { appLayout, spacing } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
let mockLabelsOnDevice: string[] = [];
const mockImport = jest.fn(async (..._args: unknown[]) => ({ isFirstLocalWallet: false }));

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    ActivityIndicator: 'Spinner',
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => '') }));
jest.mock('@/src/components/ui/KeyboardOffsetFrame', () => ({ KeyboardOffsetFrame: 'Frame' }));
jest.mock('@/src/components/ui/account-form-styles', () => ({ accountFormStyles: () => ({}) }));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'Footer' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/ChoiceField', () => ({ ChoiceField: 'Choice' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/AddressCard', () => ({ AddressCard: 'AddressCard' }));
jest.mock('@/src/lib/screenshot-protection', () => ({ useScreenshotProtection: jest.fn() }));
jest.mock('@/src/lib/in-app-wallet', () => ({
    deriveAddressFromSecret: jest.fn(async () => ({ address: '5Imported' })),
}));
jest.mock('@/src/lib/import-account', () => ({
    describeImportSecret: (secret: string) => ({
        usable: secret.length > 0,
        tone: 'note',
        message: '',
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ labelsOnDevice: mockLabelsOnDevice, importInAppWallet: mockImport }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { text: {} } }),
}));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));

const { ImportAccountScreen } =
    require('../onboarding/ImportAccountScreen') as typeof import('../onboarding/ImportAccountScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const byTestID = (id: string) =>
    walk(mockHarness.output).find(node => node.props?.testID === id).props;

beforeEach(() => {
    mockAppStyles = false;
    mockImport.mockClear();
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it('offers the next number after every account on the phone, and imports under it', async () => {
    mockLabelsOnDevice = ['Robin', 'Trading', 'PP check'];
    const navigate = jest.fn();
    mockHarness.render(() => ImportAccountScreen({ navigation: { navigate } as any }));
    expect(byTestID('import-account-name').value).toBe('Account 4');

    byTestID('import-secret').onChangeText('some secret');
    await mockHarness.flush();
    byTestID('import-account-submit').onPress();
    await mockHarness.flush();
    expect(mockImport).toHaveBeenCalledWith('some secret', 'Account 4', 'sr25519');
    expect(navigate).toHaveBeenCalledWith('WalletSuccess', { flow: 'import' });
});

it('stands its page on the gutter of its own frame, and keeps the secret off its field’s edges', () => {
    mockAppStyles = true;
    mockHarness.render(() => ImportAccountScreen({ navigation: { navigate: jest.fn() } as any }));
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity));
    // Drawn under the setup navigator, which hands it no gutter: the page frames itself.
    const page = walk(mockHarness.output).find(node => node.type === 'Scroll').props;
    expect(flat(page.contentContainerStyle).padding).toBe(appLayout.screenPadding);
    const secret = flat(byTestID('import-secret').style);
    expect(secret.paddingHorizontal).toBe(spacing.base);
    for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
        expect(secret[side]).toBeUndefined();
});
