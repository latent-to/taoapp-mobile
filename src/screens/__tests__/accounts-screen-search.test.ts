/**
 * Manage accounts searches the way Validators and the Accounts sheet do: a loupe in the page
 * header, there only while the list runs past the screen, and no search row above the list.
 * Its chips by kind come with the loupe, where one of them would narrow the list.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockWindow = { width: 390, height: 844 };
const mockWallets = [
    { id: 'a', label: 'Alice', address: '5Alice', source: 'created' },
    { id: 'b', label: 'Bob', address: '5Bob', source: 'viewonly' },
    { id: 'c', label: 'Charlie', address: '5Charlie', source: 'created' },
    { id: 'd', label: 'Dora', address: '5Dora', source: 'viewonly' },
];
// The accounts the wallet holds now: a new list, as the wallet hands one out on a change.
const mockAccounts = { list: mockWallets };
// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({ useProxyMarks: () => () => null }));
jest.mock('@/src/hooks/useChainWayOut', () => ({ useChainWayOut: () => () => undefined }));
jest.mock('@/src/hooks/useAsAccount', () => ({ useAsAccount: () => async () => undefined }));
// Where the sheet's rows lead is the host's, not this unit's.
const mockOpenActions = jest.fn();
let mockActionsReady = true;
let mockActionsFor: string | null = null;
let mockRename: (walletId: string) => void = () => undefined;
let mockHostRecovery: unknown;
jest.mock('@/src/hooks/useAccountActionsHost', () => ({
    useAccountActionsHost: (input: { rename: (walletId: string) => void; recovery: unknown }) => {
        mockRename = input.rename;
        mockHostRecovery = input.recovery;
        return {
            actionsFor: mockActionsFor,
            ready: mockActionsReady,
            open: mockOpenActions,
            close: jest.fn(),
            follow: jest.fn(),
        };
    },
}));
// The page's one read of the recovery package: read, with nothing kept.
const mockRecovery = {
    pkg: { schema: 1, accounts: {}, networks: {}, quarantine: [] },
    failed: false,
};
jest.mock('@/src/hooks/useRecoveryPackage', () => ({
    useRecoveryPackage: () => mockRecovery,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    FlatList: 'List',
    Keyboard: { addListener: () => ({ remove: () => undefined }), dismiss: () => undefined },
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    Platform: { OS: 'ios' },
    RefreshControl: 'RefreshControl',
    Text: 'Text',
    TouchableOpacity: 'Button',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
    useRoute: () => ({ key: 'Accounts' }),
    useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/ui/ActionSearchHeader', () => ({
    ActionSearchHeader: 'ActionSearchHeader',
}));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'IconButton' }));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({
    useFocusAfterMount: () => ({ current: null }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
// A watched row is a Watch; a key on this phone has no kind.
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'Badge',
    accountBadgeSpeech: ({ wallet }: { wallet: { source: string } }) =>
        wallet.source === 'viewonly' ? 'watch-only' : null,
    describeAccountBadge: (wallet: { source: string }) =>
        wallet.source === 'viewonly'
            ? { label: 'Watch', kind: 'watch' }
            : wallet.source === 'ledger'
              ? { label: 'Ledger', kind: 'ledger' }
              : null,
}));
jest.mock('@/src/components/ui/FilterChips', () => ({ FilterChips: 'FilterChips' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/AccountActionsSheet', () => ({
    AccountActionsSheet: 'AccountActionsSheet',
}));
// Named so a page that drew the add options itself would show them in the tree.
jest.mock('@/src/components/AddAccountOptions', () => ({ AddAccountOptions: 'AddAccountOptions' }));
const mockOpenAddAccount = jest.fn();
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openAddAccount: mockOpenAddAccount }),
}));
// The Pending read is not under test here; nothing waits. A pull is its own.
const mockPull = jest.fn();
jest.mock('@/src/hooks/usePendingAccounts', () => ({
    ACCOUNTS_READS: {},
    usePendingAccounts: () => ({ views: [], pull: mockPull, pulling: false }),
}));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'ScreenFooter' }));
jest.mock('@/src/components/ui/TwoPane', () => ({ TwoPane: 'TwoPane' }));
jest.mock('@/src/components/ui/PageMessage', () => ({ PageMessage: 'PageMessage' }));
jest.mock('@/src/hooks/useListDetail', () => ({
    useListDetail: () => ({ opened: () => undefined }),
}));
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
);
const mockRenameWallet = jest.fn(async () => undefined);
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        renameWallet: mockRenameWallet,
        wallets: mockAccounts.list,
        activeWallet: mockAccounts.list[0],
        isConnected: false,
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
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

// Loaded afresh for each test: the account last chosen this session is the module's own memory.
let AccountsScreen: typeof import('../AccountsScreen').AccountsScreen;

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    // The list is drawn in its pane of the two-pane frame (one pane on a phone).
    return [node, ...elements(node.props?.children), ...elements(node.props?.list)];
}
const find = (type: string) => elements(mockHarness.output).find(node => node.type === type);
const header = () => find('ActionSearchHeader').props;
const list = () => find('List');
const rows = () => list().props.data.map((wallet: { label: string }) => wallet.label);
const chips = () => find('FilterChips')?.props;
/** The row the list draws for an account. */
const rowOf = (item: (typeof mockWallets)[number], index = 0) =>
    elements(list().props.renderItem({ item, index })).find(node => node.type === 'Row').props;
const pick = (key: string) => {
    chips().onToggle(key);
    mockHarness.render();
};

/** Measured as the screen measures itself: the list's viewport, then its content. */
function measure(content: number) {
    list().props.onLayout({ nativeEvent: { layout: { height: 400 } } });
    list().props.onContentSizeChange(0, content);
    mockHarness.render();
}

beforeEach(() => {
    mockWindow = { width: 390, height: 844 };
    mockActionsReady = true;
    mockActionsFor = null;
    mockOpenActions.mockClear();
    mockAppStyles = false;
    mockAccounts.list = mockWallets;
    jest.isolateModules(() => {
        AccountsScreen = require('../AccountsScreen').AccountsScreen;
    });
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => AccountsScreen());
});
afterEach(() => mockHarness.unmount());

describe('the Manage accounts search', () => {
    it('folds into the page header, with the title and its test id kept', () => {
        expect(header()).toMatchObject({
            title: 'Manage accounts',
            testID: 'AccountsTitle',
            placeholder: 'Search accounts',
            actions: [],
            searchTestID: 'accounts-search',
            fieldTestID: 'accounts-search-field',
        });
        expect(typeof header().onBack).toBe('function');
    });

    it('shows the loupe only when the list runs past the screen', () => {
        measure(300);
        expect(header().searchable).toBe(false);
        measure(900);
        expect(header().searchable).toBe(true);
        // The loupe takes nothing from the list, so showing it cannot hide it again.
        mockHarness.render();
        expect(header().searchable).toBe(true);
    });

    it('reads what waits on every account, and its relations, on a pull', () => {
        const control = find('List').props.refreshControl;
        expect(control.props).toMatchObject({ onRefresh: mockPull, refreshing: false });
    });

    it('draws no search row above the list', () => {
        measure(900);
        expect(
            elements(mockHarness.output).filter(node => /Search(Field)?$/.test(String(node.type)))
        ).toEqual([]);
    });

    it('stands nothing between its header and the list but the chips that come with the loupe', () => {
        const column = () =>
            [find('KeyboardAvoidingView').props.children]
                .flat()
                .filter(Boolean)
                .map((node: any) => (node.type === 'View' ? node.props.children.type : node.type));
        measure(300);
        expect(column()).toEqual(['ActionSearchHeader', 'List', 'ScreenFooter']);
        measure(900);
        expect(column()).toEqual(['ActionSearchHeader', 'FilterChips', 'List', 'ScreenFooter']);
    });

    it('filters the list and keeps the loupe while a query is in progress', () => {
        measure(900);
        header().onQueryChange('bob');
        mockHarness.render();
        expect(header().query).toBe('bob');
        expect(rows()).toEqual(['Bob']);
        measure(100);
        expect(header().searchable).toBe(true);
    });

    it('shows the matches of a new query from the first one', () => {
        measure(900);
        const scrollToOffset = jest.fn();
        const ref = list().props.ref;
        ref.current = { scrollToOffset };
        header().onQueryChange('a');
        mockHarness.render();
        expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
        // The same query with a trailing space reads nothing new: the list stays put.
        scrollToOffset.mockClear();
        header().onQueryChange('a ');
        mockHarness.render();
        expect(scrollToOffset).not.toHaveBeenCalled();
    });
});

describe('the Manage accounts chips', () => {
    it('come with the loupe, counted over the whole list', () => {
        measure(300);
        expect(chips()).toBeUndefined();
        measure(900);
        expect(chips()).toMatchObject({
            chips: [{ key: 'watch', label: 'Watch', count: 2 }],
            total: 4,
            disabled: false,
        });
        expect([...chips().chosen]).toEqual([]);
    });

    it('stay away where no chip would narrow the list', () => {
        mockAccounts.list = [mockWallets[1], mockWallets[3]];
        mockHarness.render();
        measure(900);
        expect(header().searchable).toBe(true);
        expect(chips()).toBeUndefined();
    });

    it('count their own height while they are drawn', () => {
        measure(900);
        const frame = elements(mockHarness.output).find(
            node => node.type === 'View' && node.props.children?.type === 'FilterChips'
        );
        frame.props.onLayout({ nativeEvent: { layout: { height: 60 } } });
        mockHarness.render();
        // The list's 400 is what is left beside them: without them it would have 460.
        measure(500);
        expect(header().searchable).toBe(true);
        measure(440);
        expect(header().searchable).toBe(false);
        expect(chips()).toBeUndefined();
    });

    it('take nothing from the list once they are gone, though the loupe stays', () => {
        measure(900);
        const frame = elements(mockHarness.output).find(
            node => node.type === 'View' && node.props.children?.type === 'FilterChips'
        );
        frame.props.onLayout({ nativeEvent: { layout: { height: 60 } } });
        mockHarness.render();
        // The list comes to hold no kind a chip would narrow: they go, the loupe stays.
        mockAccounts.list = [mockWallets[1], mockWallets[3]];
        mockHarness.render();
        expect(chips()).toBeUndefined();
        // Past the list's 400 with nothing above it, though not past the 460 it had beside them.
        measure(440);
        expect(header().searchable).toBe(true);
    });

    it('narrow the list to the kinds chosen, from its first row, and All brings it back', () => {
        measure(900);
        const scrollToOffset = jest.fn();
        list().props.ref.current = { scrollToOffset };
        pick('watch');
        expect(rows()).toEqual(['Bob', 'Dora']);
        expect([...chips().chosen]).toEqual(['watch']);
        expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
        // A chosen kind keeps the chips and the loupe, however short the list grows.
        measure(100);
        expect(chips()).toBeDefined();
        // A second tap on the chip lets it go.
        pick('watch');
        expect(rows()).toEqual(['Alice', 'Bob', 'Charlie', 'Dora']);
        measure(900);
        pick('watch');
        pick('all');
        expect(rows()).toEqual(['Alice', 'Bob', 'Charlie', 'Dora']);
        expect([...chips().chosen]).toEqual([]);
    });

    it('name themselves when the query matches only outside them, and offer the whole list', () => {
        measure(900);
        pick('watch');
        header().onQueryChange('alice');
        mockHarness.render();
        expect(rows()).toEqual([]);
        const empty = list().props.ListEmptyComponent;
        expect(elements(empty).find(node => node.type === 'Text').props.children).toBe(
            'No Watch accounts match “alice”.'
        );
        const showAll = elements(empty).find(node => node.type === 'AppButton');
        expect(showAll.props.label).toBe('Show all');
        showAll.props.onPress();
        mockHarness.render();
        expect(rows()).toEqual(['Alice']);
    });

    it('say nothing of themselves when the query matches nothing at all', () => {
        measure(900);
        pick('watch');
        header().onQueryChange('zed');
        mockHarness.render();
        const empty = list().props.ListEmptyComponent;
        expect(elements(empty).find(node => node.type === 'AppButton')).toBeUndefined();
        expect(elements(empty).find(node => node.type === 'Text').props.children).toBe(
            'No accounts match “zed”.'
        );
    });

    it('let go before an account is added, so it is seen whatever its kind', () => {
        measure(900);
        pick('watch');
        find('ScreenFooter').props.children.props.onPress();
        mockHarness.render();
        expect(mockOpenAddAccount).toHaveBeenCalled();
        expect(rows()).toEqual(['Alice', 'Bob', 'Charlie', 'Dora']);
    });

    it('wait, muted, while a row is renamed', () => {
        measure(900);
        expect(chips().disabled).toBe(false);
        mockRename('a');
        mockHarness.render();
        expect(chips().disabled).toBe(true);
    });

    it('let go of a kind the list no longer holds, so it never comes back on by itself', () => {
        measure(900);
        pick('watch');
        expect(rows()).toEqual(['Bob', 'Dora']);
        // The last watched accounts removed: the list is whole again.
        mockAccounts.list = [mockWallets[0], mockWallets[2]];
        mockHarness.render();
        expect(rows()).toEqual(['Alice', 'Charlie']);
        // A watched one added again stays in a whole list.
        mockAccounts.list = mockWallets;
        mockHarness.render();
        expect(rows()).toEqual(['Alice', 'Bob', 'Charlie', 'Dora']);
    });

    it('end a rename whose row the list no longer shows, keeping the name typed', () => {
        measure(900);
        mockRename('a');
        mockHarness.render();
        expect(chips().disabled).toBe(true);
        expect(rows()).toContain('Alice');
        // The name typed, then a query that leaves Alice out: leaving the row is leaving the field.
        const renameField = elements(
            list().props.renderItem({ item: mockWallets[0], index: 0 })
        ).find(node => node.type === 'Row').props.labelContent;
        renameField.props.onChangeText('Alice main');
        mockHarness.render();
        header().onQueryChange('bob');
        mockHarness.render();
        mockHarness.render();
        expect(rows()).toEqual(['Bob']);
        expect(mockRenameWallet).toHaveBeenCalledWith('a', 'Alice main');
        // Nothing waits on a field no longer drawn.
        expect(chips().disabled).toBe(false);
    });
});

describe('adding an account from Manage accounts', () => {
    it('opens the Add account page, listing no ways in of its own', () => {
        mockOpenAddAccount.mockClear();
        expect(find('AddAccountOptions')).toBeUndefined();
        const add = elements(mockHarness.output).find(
            node => node.props?.testID === 'accounts-add-button'
        );
        add.props.onPress();
        expect(mockOpenAddAccount).toHaveBeenCalledTimes(1);
        mockHarness.render();
        expect(find('AddAccountOptions')).toBeUndefined();
    });
});

describe('the Manage accounts list', () => {
    const emptyText = () =>
        elements(list().props.ListEmptyComponent).find(node => node.type === 'Text').props.children;
    /** The row the list draws at this place. */
    const rowAt = (index: number) => rowOf(list().props.data[index], index);

    it('lists every account for management, in label order, whatever its kind', () => {
        mockAccounts.list = [
            { id: 'z', label: 'Zed', address: '5Zed', source: 'ledger' },
            ...[...mockWallets].reverse(),
            { id: 's', label: 'Session', address: '5Session', source: 'created', ephemeral: true },
        ] as typeof mockWallets;
        mockHarness.render();
        expect(rows()).toEqual(['Alice', 'Bob', 'Charlie', 'Dora', 'Session', 'Zed']);
    });

    it('names the empty account list by cause', () => {
        mockAccounts.list = [];
        mockHarness.render();
        expect(emptyText()).toBe('No accounts yet.');

        mockAccounts.list = [
            ...mockWallets,
            { id: 'z', label: 'Zed', address: '5Zed', source: 'ledger' },
        ];
        mockHarness.render();
        header().onQueryChange('nobody ');
        mockHarness.render();
        expect(emptyText()).toBe('No accounts match “nobody”.');

        // Every kind chosen is named, in the chips' own order.
        measure(900);
        pick('watch');
        pick('ledger');
        header().onQueryChange('alice');
        mockHarness.render();
        expect(emptyText()).toBe('No Ledger or Watch accounts match “alice”.');
    });

    it('opens an account’s actions from its whole row, except the row being renamed', () => {
        rowAt(1).onPress();
        expect(mockOpenActions).toHaveBeenLastCalledWith('b');
        mockOpenActions.mockClear();
        mockRename('a');
        mockHarness.render();
        expect(rowAt(0).onPress).toBeUndefined();
        // The others wait, muted, until the name is set.
        expect(rowAt(1).disabled).toBe(true);
        expect(mockOpenActions).not.toHaveBeenCalled();
    });

    it('hands its one read of the recovery package to the actions host and its sheet', () => {
        expect(mockHostRecovery).toBe(mockRecovery);
        expect(find('AccountActionsSheet').props.recovery).toBe(mockRecovery);
    });
});

describe('the Manage accounts rows', () => {
    const icons = (row: any) =>
        elements(row.trailing)
            .filter(node => node.type === 'Icon')
            .map(node => node.props.name);

    it('say what each account is, and that the row opens its actions', () => {
        mockAccounts.list = [
            mockWallets[0],
            { ...mockWallets[1], hiddenFromPortfolio: true } as (typeof mockWallets)[number],
        ];
        mockHarness.render();
        const [alice, bob] = mockAccounts.list.map(rowOf);
        expect(alice).toMatchObject({
            accessibilityLabel: 'Alice, active',
            accessibilityHint: "Opens the account's actions",
            accessibilityState: { selected: true },
            testID: 'account-row-a',
            disabled: false,
        });
        expect(bob).toMatchObject({
            accessibilityLabel: 'Bob, watch-only, hidden from portfolio',
            accessibilityState: { selected: false },
            testID: 'account-row-b',
        });
        // ⋯ is a mark, the row the one control; a closed eye before it marks a hidden account.
        expect(icons(alice)).toEqual(['more']);
        expect(icons(bob)).toEqual(['hidden-account', 'more']);
        bob.onPress();
        expect(mockOpenActions).toHaveBeenLastCalledWith('b');
    });

    it('wear each account’s badge before its address', () => {
        const badges = mockWallets.map((item, index) => {
            const { badge } = rowOf(item, index);
            return [badge?.type, badge?.props.wallet];
        });
        expect(badges).toEqual(mockWallets.map(wallet => ['Badge', wallet]));
    });

    it('leave the list as it is while one is renamed, the others waiting', () => {
        mockRename('a');
        mockHarness.render();
        expect(rows()).toEqual(['Alice', 'Bob', 'Charlie', 'Dora']);
        const [alice, bob] = mockWallets.map(rowOf);
        // The renamed row is its field and its Save, and opens nothing.
        expect(alice.onPress).toBeUndefined();
        expect(alice.disabled).toBe(false);
        expect(alice.labelContent.props.testID).toBe('account-rename-input');
        expect(alice.trailing.props.testID).toBe('account-rename-save');
        expect(bob.disabled).toBe(true);
        expect(icons(bob)).toEqual(['more']);
    });

    it('draw the accounts as one flat list: the shared row, the one divider between rows', () => {
        expect(list().props.ItemSeparatorComponent).toBe('AccountListDivider');
        const drawn = mockWallets.map(item =>
            list().props.renderItem({ item, index: mockWallets.indexOf(item) })
        );
        expect(drawn.map(row => row.type)).toEqual(['Row', 'Row', 'Row', 'Row']);
        expect(drawn.every(row => row.props.variant === undefined)).toBe(true);
        expect(
            [...elements(mockHarness.output), ...drawn.flatMap(elements)].some(
                node => node.type === 'SubstrateIdenticon'
            )
        ).toBe(false);
    });

    it('hand the list one separator across renders, so its rows are never drawn anew', () => {
        const separator = list().props.ItemSeparatorComponent;
        measure(900);
        header().onQueryChange('o');
        mockHarness.render();
        expect(list().props.ItemSeparatorComponent).toBe(separator);
    });

    it('start right under the header’s own gap: the list adds nothing on top', () => {
        mockAppStyles = true;
        mockHarness.render();
        const style = Object.assign({}, ...[list().props.contentContainerStyle].flat(Infinity));
        expect(style.paddingTop ?? 0).toBe(0);
        expect(style.marginTop ?? 0).toBe(0);
        expect(style.padding).toBeUndefined();
        expect(style.paddingVertical).toBeUndefined();
    });
});

describe('Manage accounts beside the chosen account’s actions', () => {
    const frame = () => mockHarness.output.props.children[0];

    it('opens the actions sheet over the list on a phone', () => {
        expect(frame().props.twoPane).toBe(false);
        rowOf(mockWallets[1]).onPress();
        expect(mockOpenActions).toHaveBeenCalledWith('b');
    });

    it('chooses the account on a window with room, its actions a page beside the list', () => {
        mockWindow = { width: 852, height: 883 };
        mockHarness.render();
        expect(frame().props.twoPane).toBe(true);
        expect(frame().props.detail.props.children.props.text).toBe('Choose an account');
        rowOf(mockWallets[1]).onPress();
        mockHarness.render();
        expect(mockOpenActions).not.toHaveBeenCalled();
        expect(frame().props.detail.props).toMatchObject({
            presentation: 'pane',
            walletId: 'b',
            host: 'manage',
        });
    });

    it('draws the chosen account’s rows only once the package is read, as the sheet waits', () => {
        mockWindow = { width: 852, height: 883 };
        mockActionsReady = false;
        mockHarness.render();
        rowOf(mockWallets[2]).onPress();
        mockHarness.render();
        expect(frame().props.detail.props.presentation).toBeUndefined();
        mockActionsReady = true;
        mockHarness.render();
        expect(frame().props.detail.props).toMatchObject({ presentation: 'pane', walletId: 'c' });
    });

    it('draws the rows once: not in the pane while the sheet still shows them across a fold', () => {
        mockWindow = { width: 852, height: 883 };
        mockHarness.render();
        rowOf(mockWallets[2]).onPress();
        mockActionsFor = 'c';
        mockHarness.render();
        expect(frame().props.detail.props.presentation).toBeUndefined();
        // Closed, the sheet still slides away: the pane waits until it has fully gone.
        mockActionsFor = null;
        mockHarness.render();
        expect(frame().props.detail.props.presentation).toBeUndefined();
        mockHarness.output.props.children[1].props.onClosed();
        mockHarness.render();
        expect(frame().props.detail.props).toMatchObject({ presentation: 'pane', walletId: 'c' });
        // Its own instance per account: no step of the one chosen before carries over.
        expect(frame().props.detail.key).toBe('c');
    });
});
