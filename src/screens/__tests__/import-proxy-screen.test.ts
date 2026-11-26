import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockParams: { delegate?: string; from?: 'add-account'; picked?: readonly string[] } = {};
const mockProve = jest.fn();
const mockFinish = jest.fn();
const mockAttach = jest.fn(async () => true);
const mockSetParams = jest.fn();
const mockNavigate = jest.fn();
// As the navigator does: one object, and set params land on the route.
const mockNavigation = {
    goBack: jest.fn(),
    navigate: mockNavigate,
    setParams: (params: object) => {
        mockSetParams(params);
        mockParams = { ...mockParams, ...params };
    },
};
const REAL = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const MINE = '5D4oo3Z5VFUJtFWcK9wtfPqkGnzVubSFMnWnMKUVkDxsrWSj';
const OTHER = '5FRYKhbmfXPDoHdUUDMx27E3HuMvAzwjzFMMq3rNurUhAyS9';
const watchedReal = () => ({ id: 'real', address: REAL, label: 'Real', source: 'viewonly' });
const mine = () => ({ id: 'mine', address: MINE, label: 'Mine', source: 'created' });
let mockWallet: any;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('react-native', () => ({
    ScrollView: 'Scroll',
    View: 'View',
    StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        walletsDurable: [],
        puresKnown: true,
        pureKeptOn: () => false,
        walletsRead: true,
        readWalletsAgain: async () => undefined,
        ...mockWallet,
    }),
}));
jest.mock('@/src/hooks/useAddAccountEnding', () => ({ useAddAccountEnding: () => mockFinish }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ sectionGap: 20 }) }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: 1 }),
}));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/lib/account-label', () => ({
    accountLabelOf: () => (a: string) => a,
    accountNameOf: () => () => null,
}));
jest.mock('@/src/lib/proxy-relations', () => ({ accountSs58: (a: string) => a }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/lib/account-choices', () => ({
    accountChoices: (_purpose: string, wallets: unknown[]) => wallets,
    actAsStanding: (address: string, wallets: any[]) => {
        const row = wallets.find(wallet => wallet.address === address);
        return !row ? 'new' : row.source === 'viewonly' ? 'watched' : 'own';
    },
}));
jest.mock('@/src/lib/address-format', () => ({
    isSameAccount: (a: string, b: string) => a === b,
    truncateAddress: (a: string) => a,
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    isValidSubstrateAddress: (a: string) => a.length === 48,
}));
jest.mock('@/src/lib/account-definitions', () => ({ definitionRefusal: () => null }));
// The pair's own rule is pinned in account-operation.test.ts: here, its plain reading.
jest.mock('@/src/lib/account-operation', () => ({
    pairRoutes: (routes: any[], delegate: string) => {
        const seen = new Set<string>();
        return routes.filter(found => {
            const id = JSON.stringify(found.hops);
            if (!found.accounts.slice(1).includes(delegate) || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    },
    routeSearchSentence: (refusal: string) =>
        refusal === 'search-truncated' ? 'Too many routes to search. Nothing was found.' : null,
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadRecoveryPackage: async () => null,
    loadScopedRecoveryPackage: async () => null,
}));
jest.mock('@/src/lib/routed-signing', () => ({
    proveRoutes: (...args: unknown[]) => mockProve(...args),
}));
jest.mock('@/src/lib/signer-descriptor', () => ({ signerDescriptorOf: () => null }));
jest.mock('@/src/lib/multisig-signatories', () => ({
    signsInWallet: (row: { source: string }) => row.source !== 'viewonly',
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: () => ({}) }));
jest.mock('@/src/lib/wallet-store', () => ({
    attachSignerToWatched: (...args: unknown[]) => (mockAttach as any)(...args),
    getWallets: async () => [{ ...watchedReal(), signer: { v: 1, kind: 'delegated' } }],
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: { primary: 'ground' } } }),
    spacing: { sm: 8, md: 12, lg: 20 },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/AccountAddressField', () => ({ AccountAddressField: 'Field' }));
jest.mock('@/src/components/AccountChoiceField', () => ({ AccountChoiceField: 'Choice' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/QRScanner', () => ({ QRScanner: 'Scanner' }));
jest.mock('@/src/components/proxy/RouteLine', () => ({ RouteLine: 'Route' }));
const { ActAsAccountScreen } = require('../ActAsAccountScreen');

function walk(root: any): any[] {
    if (!root || typeof root !== 'object') return [];
    if (Array.isArray(root)) return root.flatMap(walk);
    return [root, ...walk(root.props?.children)];
}
const all = () => walk(mockHarness.output);
const byType = (type: string) => all().filter(node => node.type === type);
const button = (testID: string) =>
    byType('Button').find(node => node.props.testID === testID)?.props;
const route = (delegate: string, proxyType = 'Any') => ({
    hops: [{ kind: 'proxy', real: REAL, delegate, proxyType, delay: 0 }],
    accounts: [REAL, delegate],
});

/** The real account typed, the delegate picked on the account picker. */
async function search(real: string, delegate: string) {
    byType('Field')[0].props.onChangeText(real);
    mockHarness.render();
    byType('Choice')[0].props.onPress();
    mockParams = { ...mockParams, picked: [delegate] };
    mockHarness.render();
    button('act-as-check').onPress();
    await mockHarness.flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { from: 'add-account' };
    mockWallet = {
        activeWallet: watchedReal(),
        wallets: [watchedReal(), mine()],
        reloadWallets: jest.fn(async () => {}),
    };
    mockHarness = new ReactHookHarness();
    mockHarness.render(ActAsAccountScreen);
});
afterEach(() => mockHarness.unmount());

describe('Import Proxy', () => {
    it('types the real account, and picks the delegate from this phone’s signers only', () => {
        expect(byType('Field')[0].props.title).toBe('Real account');
        expect(byType('Choice')[0].props.title).toBe('Delegate');
        byType('Field')[0].props.onChangeText(REAL);
        mockHarness.render();
        byType('Choice')[0].props.onPress();
        expect(mockNavigate).toHaveBeenCalledWith('PickAccounts', {
            purpose: 'signer',
            title: 'Delegate',
            exclude: [REAL],
        });
        // A typed outsider is no delegate: only a signer of this phone is.
        mockParams = { ...mockParams, picked: [OTHER] };
        mockHarness.render();
        expect(byType('Choice')[0].props.account).toBeNull();
        expect(button('act-as-check').disabled).toBe(true);
    });

    it('draws the delegate as an account that signs nothing here: no Ledger state in its badge', () => {
        byType('Field')[0].props.onChangeText(REAL);
        mockHarness.render();
        byType('Choice')[0].props.onPress();
        mockParams = { ...mockParams, picked: [MINE] };
        mockHarness.render();
        const choice = byType('Choice')[0].props;
        expect(choice.account).toEqual(expect.objectContaining({ address: MINE }));
        expect(choice.signing).toBeFalsy();
    });

    it('shows only the pair’s relations, and adds the real account through them', async () => {
        mockProve.mockResolvedValue({
            proven: true,
            routes: [route(MINE, 'Any'), route(MINE, 'Staking'), route(OTHER)],
            truncated: false,
        });
        await search(REAL, MINE);
        expect(byType('Route')).toHaveLength(2);
        button('act-as-add').onPress();
        await mockHarness.flush();
        // Kept where the network keeps it: Finney's, for good.
        expect(mockAttach).toHaveBeenCalledWith(
            REAL,
            { v: 1, kind: 'delegated' },
            { scope: expect.objectContaining({ persistence: 'persistent' }) }
        );
        expect(mockFinish).toHaveBeenCalledWith('real');
    });

    it('imports through a delegate further down the route, one of this phone’s signers', async () => {
        const MIDDLE = '5HiFDVTcgoSRpWmMuqvtkSrMNYN6ZDnBK8DQSMKhNiASzQxG';
        mockProve.mockResolvedValue({
            proven: true,
            routes: [
                {
                    hops: [
                        { kind: 'proxy', real: REAL, delegate: MIDDLE, proxyType: 'Any', delay: 0 },
                        { kind: 'proxy', real: MIDDLE, delegate: MINE, proxyType: 'Any', delay: 0 },
                    ],
                    accounts: [REAL, MIDDLE, MINE],
                },
            ],
            truncated: false,
        });
        await search(REAL, MINE);
        expect(byType('Route')).toHaveLength(1);
        expect(button('act-as-add')).toBeDefined();
    });

    it('says so when no route reaches it through this delegate', async () => {
        mockProve.mockResolvedValue({ proven: true, routes: [route(OTHER)], truncated: false });
        await search(REAL, MINE);
        expect(byType('Route')).toHaveLength(0);
        expect(button('act-as-add')).toBeUndefined();
        expect(byType('Notice').map(node => node.props.text)).toContain(
            'None of your accounts reaches it through this delegate.'
        );
    });

    it('says the search was cut short rather than that nothing is there', async () => {
        mockProve.mockResolvedValue({ proven: true, routes: [], truncated: true });
        await search(REAL, MINE);
        expect(byType('Notice').map(node => node.props.text)).toContain(
            'Too many routes to search. Nothing was found.'
        );
    });

    it('searches an account already here too, with nothing to add', async () => {
        mockWallet.wallets = [...mockWallet.wallets, { ...mine(), id: 'own', address: OTHER }];
        mockHarness.render();
        mockProve.mockResolvedValue({
            proven: true,
            routes: [{ ...route(MINE), hops: [{ ...route(MINE).hops[0], real: OTHER }] }],
            truncated: false,
        });
        await search(OTHER, MINE);
        expect(byType('Route')).toHaveLength(1);
        expect(button('act-as-add')).toBeUndefined();
        expect(all().some(node => node.props?.testID === 'act-as-here')).toBe(true);
    });

    it('refuses the same account as delegate and real', () => {
        byType('Field')[0].props.onChangeText(MINE);
        mockHarness.render();
        byType('Choice')[0].props.onPress();
        mockParams = { ...mockParams, picked: [MINE] };
        mockHarness.render();
        expect(byType('Choice')[0].props.error).toBe(
            'Delegate and real account cannot be the same.'
        );
        expect(button('act-as-check').disabled).toBe(true);
    });
});
