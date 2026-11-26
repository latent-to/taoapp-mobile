import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockInit = jest.fn();
const mockCopy = jest.fn();
const mockToast = jest.fn();
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useEffect: (f: () => void, d: readonly unknown[]) => mockHarness.useEffect(f, d),
}));
jest.mock('react-native', () => ({
    ScrollView: 'Scroll',
    Text: 'Text',
    StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('@/src/lib/support-id', () => ({ initializeSupportIdentity: () => mockInit() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: (id: string) => mockCopy(id) }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('@/src/lib/open-link', () => ({ openLink: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn() }) }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'Row',
    SettingsSection: 'Section',
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').getModeLayout(),
}));
const { AppAboutScreen } = require('../AppAboutScreen');
const ID = 'a04e92c6-0aba-4bf1-b816-fd46d3deaa17';
function find(node: any): any {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    return node.props?.testID === 'AppAboutSupportId' ? node : find(node.props?.children);
}
beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockInit.mockReset().mockResolvedValue(ID);
    mockCopy.mockReset().mockResolvedValue(undefined);
});
afterEach(() => mockHarness.unmount());
it('shows a short ID with Help but copies the full UUID and confirms success', async () => {
    mockHarness.render(AppAboutScreen);
    await mockHarness.flush();
    const row = find(mockHarness.output);
    expect(row.props.description).toBe('a04e92c6…fd46d3deaa17');
    expect(row.props.help).toBe('support-id');
    expect(row.props.trailing).toBe('copy');
    row.props.onPress();
    await mockHarness.flush();
    expect(mockCopy).toHaveBeenCalledWith(ID);
    expect(mockToast).toHaveBeenCalledWith('Support ID copied');
});
it('never confirms copy when the clipboard rejects', async () => {
    mockCopy.mockRejectedValue(new Error('clipboard'));
    mockHarness.render(AppAboutScreen);
    await mockHarness.flush();
    find(mockHarness.output).props.onPress();
    await mockHarness.flush();
    expect(mockToast).toHaveBeenCalledWith('Could not copy Support ID. Try again.', {
        type: 'error',
    });
    expect(mockToast).not.toHaveBeenCalledWith('Support ID copied');
});
it('offers retry when identity storage fails and then copies the recovered ID', async () => {
    mockInit.mockRejectedValueOnce(new Error('storage'));
    mockHarness.render(AppAboutScreen);
    await mockHarness.flush();
    const row = find(mockHarness.output);
    expect(row.props.busy).toBe(false);
    expect(row.props.description).toBe('Unavailable. Tap to retry.');
    row.props.onPress();
    await mockHarness.flush();
    expect(mockCopy).toHaveBeenCalledWith(ID);
});
