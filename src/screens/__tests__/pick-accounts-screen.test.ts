import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockFocused = true;
let mockParams: { purpose: string; title: string; exclude?: readonly string[] };
let mockRoutes: { key: string; name: string }[];
const mockDispatch = jest.fn();
const mockGoBack = jest.fn();
const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const B = '5D4oo3Z5VFUJtFWcK9wtfPqkGnzVubSFMnWnMKUVkDxsrWSj';
const mockWallets = [
    { id: 'b', label: 'Bob', address: B, source: 'created' },
    { id: 'a', label: 'Alice', address: A, source: 'created' },
];
// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
}));
jest.mock('react-native', () => ({
    ScrollView: 'Scroll',
    Text: 'Text',
    TouchableOpacity: 'Touch',
    StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('@react-navigation/native', () => ({
    CommonActions: {
        setParams: (params: unknown) => ({ type: 'SET_PARAMS', payload: { params } }),
    },
    useNavigation: () => ({
        isFocused: () => mockFocused,
        getState: () => ({ routes: mockRoutes, index: mockRoutes.length - 1 }),
        dispatch: mockDispatch,
        goBack: mockGoBack,
    }),
    useRoute: () => ({ key: 'picker', params: mockParams }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: mockWallets }) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: { primary: 'ground' } } }),
    componentSizes: { touchTarget: 44 },
    spacing: { lg: 20 },
    textStyles: () => ({ caption: {} }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/lib/address-format', () => ({ truncateAddress: (a: string) => a }));
jest.mock('@/src/lib/multisig-signatories', () => ({ MAX_SIGNATORIES: 100 }));
// Which accounts a purpose offers is pinned in account-choices.test.ts: here, the field's own
// left out and the rest by name.
jest.mock('@/src/lib/account-choices', () => ({
    accountChoices: (_purpose: string, wallets: any[], exclude: readonly string[] = []) =>
        wallets
            .filter(wallet => !exclude.includes(wallet.address))
            .sort((a, b) => a.label.localeCompare(b.label)),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'Badge',
    // Says what it is handed, so a test sees which badge the words were made from.
    accountBadgeSpeech: (badge: any) => `${badge.wallet.source} ${badge.form} ${badge.proxyMark}`,
}));
jest.mock('@/src/components/ui/AccountListDivider', () => ({ AccountListDivider: 'Divider' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'Check' }));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'Footer' }));
const { PickAccountsScreen } = require('../PickAccountsScreen');

function walk(root: any): any[] {
    if (!root || typeof root !== 'object') return [];
    if (Array.isArray(root)) return root.flatMap(walk);
    return [root, ...walk(root.props?.children), ...walk(root.props?.trailing)];
}
const all = () => walk(mockHarness.output);
const rows = () => all().filter(node => node.type === 'Row');
const row = (address: string) => rows().find(node => node.props.address === address)!.props;

beforeEach(() => {
    jest.clearAllMocks();
    mockFocused = true;
    mockParams = { purpose: 'recipient', title: 'Recipient', exclude: [A] };
    mockRoutes = [
        { key: 'main', name: 'Main' },
        { key: 'send', name: 'Send' },
        { key: 'picker', name: 'PickAccounts' },
    ];
    mockHarness = new ReactHookHarness();
    mockHarness.render(PickAccountsScreen);
});
afterEach(() => mockHarness.unmount());

describe('the account picker', () => {
    it('carries the field’s title and offers its accounts, the field’s own left out', () => {
        expect(all().find(node => node.type === 'Header').props.title).toBe('Recipient');
        expect(rows().map(node => node.props.label)).toEqual(['Bob']);
        expect(all().some(node => node.type === 'Check')).toBe(false);
    });

    it('says each account’s name and its badge in words, as the row draws it', () => {
        expect(row(B).badge.props).toEqual({ wallet: mockWallets[0], proxyMark: 'mark of b' });
        expect(row(B).accessibilityLabel).toBe('Choose Bob, created icon mark of b');
        mockParams = { purpose: 'signatories', title: 'Add signatories', exclude: [] };
        mockHarness.render();
        expect(row(A).accessibilityLabel).toBe('Add Alice, created icon mark of a');
    });

    it('takes a tapped account back to the field right under this page', () => {
        row(B).onPress();
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'SET_PARAMS',
            payload: { params: { picked: [B] } },
            source: 'send',
        });
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });

    it('finds the field by its own place, not by the top of the stack', () => {
        // Already leaving: the stack no longer ends with this page.
        mockRoutes = [
            { key: 'main', name: 'Main' },
            { key: 'send', name: 'Send' },
        ];
        row(B).onPress();
        expect(mockDispatch).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('takes nothing back once it is not the page in view', () => {
        mockFocused = false;
        row(B).onPress();
        expect(mockDispatch).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('gathers a multisig’s signatories with the boxes and takes them all at once', () => {
        mockParams = { purpose: 'signatories', title: 'Add signatories', exclude: [] };
        mockHarness.render();
        const boxes = all().filter(node => node.type === 'Touch');
        expect(boxes).toHaveLength(2);
        boxes[0].props.onPress();
        boxes[1].props.onPress();
        mockHarness.render();
        all()
            .find(node => node.type === 'Button')
            .props.onPress();
        expect(mockDispatch).toHaveBeenCalledWith(
            expect.objectContaining({ payload: { params: { picked: [A, B] } }, source: 'send' })
        );
    });
});

describe('the account picker for a multisig', () => {
    it('adds one account with a tap on its row, several with the boxes and the button', () => {
        mockRoutes = [
            { key: 'create', name: 'MultisigCreate' },
            { key: 'picker', name: 'PickAccounts' },
        ];
        const back = (picked: string[]) => ({
            type: 'SET_PARAMS',
            payload: { params: { picked } },
            source: 'create',
        });
        const byTestID = (testID: string) =>
            all().find(node => node.props?.testID === testID)?.props;
        // One account: a tap takes it back, and there are no boxes.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockParams = { purpose: 'delegate', title: 'Delegate', exclude: [] };
        mockHarness.render(PickAccountsScreen);
        expect(all().filter(node => node.type === 'Check')).toEqual([]);
        byTestID(`pick-account-${B}`).onPress();
        expect(mockDispatch).toHaveBeenLastCalledWith(back([B]));
        expect(mockGoBack).toHaveBeenCalledTimes(1);

        // Signatories: boxes gather several, and the button appears once one is ticked.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockParams = { purpose: 'signatories', title: 'Add signatories', exclude: [] };
        mockHarness.render(PickAccountsScreen);
        expect(byTestID('pick-accounts-footer')).toBeUndefined();
        byTestID(`pick-account-box-${A}`).onPress();
        mockHarness.render();
        byTestID(`pick-account-box-${B}`).onPress();
        mockHarness.render();
        expect(mockDispatch).toHaveBeenCalledTimes(1);
        const add = byTestID('pick-accounts-add');
        expect(add.label).toBe('Add accounts');
        add.onPress();
        expect(mockDispatch).toHaveBeenLastCalledWith(back([A, B]));
        // A row still takes its one account at once.
        byTestID(`pick-account-${B}`).onPress();
        expect(mockDispatch).toHaveBeenLastCalledWith(back([B]));
    });
});

describe('the account picker’s list', () => {
    it('draws the accounts flat: the shared row, one divider between rows', () => {
        mockParams = { purpose: 'signatories', title: 'Add signatories', exclude: [] };
        mockHarness.render();
        const drawn = all().filter(node => node.type === 'Row' || node.type === 'Divider');
        expect(drawn.map(node => node.type)).toEqual(['Row', 'Divider', 'Row']);
        expect(drawn[1].props.flush).toBe(true);
        expect(rows().every(node => node.props.variant === undefined)).toBe(true);
        expect(all().some(node => node.type === 'SubstrateIdenticon')).toBe(false);
    });

    it('stands the rows its boxes choose on the edges, the line between them edge to edge', () => {
        mockParams = { purpose: 'signatories', title: 'Add signatories', exclude: [] };
        mockHarness.render();
        expect(rows().map(node => node.props.flush)).toEqual(['start', 'start']);
        expect(
            all()
                .filter(node => node.type === 'Divider')
                .map(node => node.props.flush)
        ).toEqual([true]);
    });
});
