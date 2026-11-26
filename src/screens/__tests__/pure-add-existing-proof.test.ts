/**
 * Adding a pure proxy by hand: full control is proven on the chain through the active client,
 * when its proxies are checked and again at the moment it is added; and a creation point
 * looked up on one network never fills the form on another.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const PURE = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
const KEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const mockWallets = [{ id: 'k', label: 'Key', address: KEY, source: 'created' }];
const mockClient = {
    getFinalizedBlockHash: async () => '0xhead',
    pinnedStateReader: async () => ({}),
    getProxyFilterTable: async () => ({ types: [{ name: 'Any', index: 0 }] }),
};
let mockGeneration = 1;
let mockProves: boolean[] = [];
const mockProveFullControl = jest.fn(async (..._args: unknown[]) => mockProves.shift() ?? false);
const mockKeep = jest.fn();
let mockLookup: { resolve: (found: unknown) => void } | null = null;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    KeyboardAvoidingView: 'Keyboard',
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
    useRoute: () => ({ key: 'pure', params: undefined }),
}));
jest.mock('uuid', () => ({ v4: () => 'new-id' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'Footer' }));
jest.mock('@/src/components/AccountAddressField', () => ({ AccountAddressField: 'AddressField' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/SegmentedControl', () => ({ SegmentedControl: 'Segments' }));
jest.mock('@/src/components/ui/ToggleRow', () => ({ ToggleRow: 'Toggle' }));
jest.mock('@/src/components/QRScanner', () => ({ QRScanPage: 'Scanner' }));
jest.mock('@/src/hooks/usePickedAccount', () => ({ usePickedAccount: jest.fn() }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: mockGeneration }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        wallets: mockWallets,
        walletsDurable: mockWallets,
        labelsOnDevice: ['Key'],
        reloadWallets: jest.fn(async () => undefined),
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/hooks/useAddAccountEnding', () => ({ useAddAccountEnding: () => jest.fn() }));
jest.mock('@/src/lib/account-definitions', () => ({
    ANOTHER_DEFINITION_KEPT: 'another',
    DefinitionRefusedError: class extends Error {},
    keepPureProxyAccount: (...args: unknown[]) => mockKeep(...args),
}));
jest.mock('@/src/lib/account-operation', () => ({ relationNote: () => null }));
// Which rows vouch is definition-rows' own test: here every proof is the chain's.
jest.mock('@/src/lib/definition-rows', () => ({
    controlProven: (input: { target: string; wallets: unknown; proves: Function }) =>
        input.proves(input.target, input.wallets),
    proveFullControl: (...args: unknown[]) => mockProveFullControl(...args),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ genesisHash: '0xg' }),
    WRITE_REFUSALS: {},
    writeRefusalOf: () => null,
    isNetworkCacheScopeVerified: () => true,
}));
jest.mock('@/src/lib/pure-creation-point', () => ({
    ...jest.requireActual('@/src/lib/pure-creation-point'),
    findPureCreation: () =>
        new Promise(resolve => {
            mockLookup = { resolve };
        }),
    creationFieldsFrom: () => ({
        spawner: KEY,
        proxyType: 'Any',
        index: '0',
        height: '100',
        extIndex: '1',
    }),
    creationVerdict: () => ({ status: 'incomplete' }),
}));
jest.mock('@/src/lib/proxy-relations', () => ({
    accountSs58: (key: string) => key,
    publicKeyOf: (address: string) => address,
    readProxies: async () =>
        new Map([[PURE, { relations: [{ delegate: KEY, proxyType: 'Any', delay: 0 }] }]]),
}));
jest.mock('@/src/lib/account-choices', () => ({
    accountChoices: () => [],
    upgradesToPure: () => true,
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockClient,
    getHistoricalSubtensorClient: () => null,
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({ isValidSubstrateAddress: () => true }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: {}, text: {} } }),
    spacing: {},
    textStyles: () => ({}),
    typography: { fontSize: {}, fontFamily: {} },
    componentSizes: {},
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { PureAddExistingScreen } =
    require('../PureAddExistingScreen') as typeof import('../PureAddExistingScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const byTestId = (testID: string) => nodes().find(node => node.props?.testID === testID)?.props;
const render = () => mockHarness.render(() => PureAddExistingScreen());
async function checkProxies() {
    byTestId('pure-add-check').onPress();
    await mockHarness.flush();
}

beforeEach(async () => {
    jest.clearAllMocks();
    mockGeneration = 1;
    mockProves = [];
    mockLookup = null;
    mockHarness = new ReactHookHarness();
    render();
    byTestId('pure-add-address').onChangeText(PURE);
    render();
});
afterEach(() => mockHarness.unmount());

describe('proving full control of a pure added by hand', () => {
    it('proves it on the chain through the active client when its proxies are checked', async () => {
        mockProves = [true];
        await checkProxies();
        expect(mockProveFullControl.mock.calls).toEqual([[mockClient, PURE, mockWallets]]);
        expect(byTestId('pure-add-not-controlled')).toBeUndefined();
        expect(byTestId('pure-add-add')).toBeDefined();
    });

    it('says so, and offers no add, when the chain does not prove it', async () => {
        mockProves = [false];
        await checkProxies();
        expect(byTestId('pure-add-not-controlled')).toBeDefined();
        expect(byTestId('pure-add-add')).toBeUndefined();
    });

    it('proves it again at the moment it is added, and adds nothing it no longer controls', async () => {
        mockProves = [true, false];
        await checkProxies();
        byTestId('pure-add-add').onPress();
        await mockHarness.flush();
        expect(mockProveFullControl).toHaveBeenCalledTimes(2);
        expect(mockProveFullControl.mock.calls[1]).toEqual([mockClient, PURE, mockWallets]);
        expect(mockKeep).not.toHaveBeenCalled();
        expect(byTestId('pure-add-not-controlled')).toBeDefined();
    });
});

describe('looking up a creation point', () => {
    async function lookUpBlock() {
        mockProves = [true, true];
        await checkProxies();
        nodes()
            .find(node => node.type === 'Segments')
            .props.onValueChange('block');
        render();
        byTestId('pure-add-block').onChangeText('100');
        render();
        byTestId('pure-add-find').onPress();
        await mockHarness.flush();
    }
    const tab = () => nodes().find(node => node.type === 'Segments')?.props.activeValue;

    it('fills the creation point it found and shows it', async () => {
        await lookUpBlock();
        mockLookup!.resolve({ status: 'found', point: {} });
        await mockHarness.flush();
        expect(tab()).toBe('point');
        expect(byTestId('pure-add-spawner').value).toBe(KEY);
    });

    it('never fills the form on another network than it was read on', async () => {
        await lookUpBlock();
        mockGeneration = 2;
        render();
        mockLookup!.resolve({ status: 'found', point: {} });
        await mockHarness.flush();
        expect(byTestId('pure-add-error')).toBeUndefined();
        // Checked again on the new network: the old network's point is nowhere.
        await checkProxies();
        expect(tab()).toBe('block');
        nodes()
            .find(node => node.type === 'Segments')
            .props.onValueChange('point');
        render();
        expect(byTestId('pure-add-spawner').value).toBe('');
    });
});
