/**
 * The Add pages and the option list they share: Add account, the first-start list and Add
 * Multisig, each drawn with the real list. Where restoring a backup is offered (decided
 * 2026-10-08): beside the other ways in on the first-start list, never on the in-app Add
 * account page, which keeps to adding single accounts. Both reach RestoreBackup only through
 * WalletSetup, whose PIN gate is pinned in wallet-setup-transition.test.ts.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const mockDispatch = jest.fn();
const mockNavigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    reset: jest.fn(),
    dispatch: mockDispatch,
    getState: () => ({ key: 'root', index: 1, routes: [] }),
};
let mockRouted = true;
let mockEntry: 'welcome' | undefined;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    const hooks = {
        useState: (value: unknown) => mockHarness.useState(value),
        useRef: (value: unknown) => mockHarness.useRef(value),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
    };
    return { ...actual, ...hooks, __esModule: true, default: { ...actual, ...hooks } };
});
jest.mock('react-native', () => ({
    Alert: { alert: jest.fn() },
    StyleSheet: { create: (value: unknown) => value },
    ScrollView: 'Scroll',
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'Button',
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ key: 'hub', params: { entry: mockEntry } }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: {}, accent: {} } }),
    componentSizes: {},
    spacing: {},
    typography: { fontSize: {}, fontFamily: {} },
    textStyles: () => ({}),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Wrapper' }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ capabilities: {} }) }));
jest.mock('@/src/backendless/features', () => ({ offers: () => mockRouted }));
jest.mock('@/src/lib/launch-reveal', () => ({ markWelcomeCompleted: jest.fn() }));
jest.mock('@/src/lib/notification-navigation', () => ({
    notificationNavigationQueue: { setWelcomeReady: jest.fn() },
}));
jest.mock('@/src/lib/welcome-preference', () => ({
    welcomePreferenceRepository: { complete: jest.fn() },
}));
const { AddAccountOptions } =
    require('@/src/components/AddAccountOptions') as typeof import('@/src/components/AddAccountOptions');
const { AddAccountScreen } =
    require('@/src/screens/AddAccountScreen') as typeof import('@/src/screens/AddAccountScreen');
const { StartOptionsScreen } =
    require('@/src/screens/StartOptionsScreen') as typeof import('@/src/screens/StartOptionsScreen');
const { AddMultisigScreen } =
    require('@/src/screens/AddMultisigScreen') as typeof import('@/src/screens/AddMultisigScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

/** The option list a page hosts, drawn the way the page hands it its props. */
function optionsOn(page: () => unknown) {
    mockHarness = new ReactHookHarness();
    mockHarness.render(page);
    const host = walk(mockHarness.output).find(node => node.type === AddAccountOptions);
    return drawn(AddAccountOptions(host.props));
}

/** What a person reads and taps: the group titles in order, and each group's options. */
function drawn(tree: unknown) {
    const nodes = walk(tree);
    return {
        groups: nodes.filter(node => node.type === 'GroupTitle').map(node => node.props.title),
        keys: nodes
            .filter(node => typeof node.props?.testID === 'string')
            .map(node => node.props.testID.replace('add-option-', '')),
        press: (key: string) =>
            nodes.find(node => node.props?.testID === 'add-option-' + key).props.onPress(),
    };
}

/** Each group as drawn: its title (none on a page of one group) and its options, by title. */
function sections(tree: any) {
    return [tree.props.children].flat().map((group: any) => {
        const nodes = walk(group);
        return {
            title: nodes.find(node => node.type === 'GroupTitle')?.props.title,
            options: nodes
                .filter(node => typeof node.props?.testID === 'string')
                .map(node => [
                    node.props.testID.replace('add-option-', ''),
                    node.props.accessibilityLabel,
                ]),
        };
    });
}

/** The props of the first element of a type the page drew. */
const props = (type: unknown) => walk(mockHarness.output).find(node => node.type === type)?.props;
const textOf = (node: any): string =>
    typeof node === 'string'
        ? node
        : Array.isArray(node)
          ? node.map(textOf).join('')
          : node?.props
            ? textOf(node.props.children)
            : '';

beforeEach(() => {
    jest.clearAllMocks();
    mockRouted = true;
    mockEntry = undefined;
});

describe('Add account options', () => {
    it('lists the standard ways in, then Advanced where the network signs through it, then external — no restore', () => {
        const onNavigate = jest.fn();
        const add = drawn(AddAccountOptions({ variant: 'add', advanced: true, onNavigate }));
        expect(add.groups).toEqual(['Standard accounts', 'Advanced', 'External']);
        expect(add.keys).toEqual([
            'create',
            'import',
            'watch',
            'add-proxy',
            'multisig',
            'transfer-from-extension',
            'ledger',
        ]);

        const plain = drawn(AddAccountOptions({ variant: 'add', onNavigate }));
        expect(plain.groups).toEqual(['Standard accounts', 'External']);
        expect(plain.keys).not.toContain('restore-backup');
    });

    it('opens Watch inside the setup flow, on both lists, never as a form of its own', () => {
        const onNavigate = jest.fn();
        drawn(AddAccountOptions({ variant: 'add', onNavigate })).press('watch');
        drawn(AddAccountOptions({ variant: 'start', entry: 'welcome', onNavigate })).press('watch');
        expect(onNavigate.mock.calls).toEqual([
            [{ name: 'WalletSetup', params: { initialRoute: 'WatchAccount', entry: undefined } }],
            [{ name: 'WalletSetup', params: { initialRoute: 'WatchAccount', entry: 'welcome' } }],
        ]);
    });

    it('groups the ways in by where the account comes from, under stable keys', () => {
        const page = AddAccountOptions({ variant: 'add', advanced: true, onNavigate: jest.fn() });
        expect(sections(page)).toEqual([
            {
                title: 'Standard accounts',
                options: [
                    ['create', 'Create'],
                    ['import', 'Import Existing'],
                    ['watch', 'Watch Only'],
                ],
            },
            {
                title: 'Advanced',
                options: [
                    ['add-proxy', 'Add Proxy'],
                    ['multisig', 'Add Multisig'],
                ],
            },
            {
                title: 'External',
                options: [
                    ['transfer-from-extension', 'Transfer from extension'],
                    ['ledger', 'Ledger'],
                ],
            },
        ]);
    });

    it('lists the Add Proxy page in the extension’s order, each option opening its flow', () => {
        const onNavigate = jest.fn();
        const page = AddAccountOptions({ variant: 'proxy', onNavigate });
        expect(sections(page)).toEqual([
            {
                title: undefined,
                options: [
                    ['proxy', 'Create Proxy'],
                    ['pure-proxy', 'Create Pure Proxy'],
                    ['import-proxy', 'Import Proxy'],
                    ['import-pure-proxy', 'Import Pure Proxy'],
                    ['find-accounts-to-act-for', 'Find accounts to act for'],
                ],
            },
        ]);
        const proxy = drawn(page);
        for (const key of proxy.keys) proxy.press(key);
        expect(onNavigate.mock.calls.map(([route]) => route)).toEqual([
            { name: 'AccountOperation', params: { op: 'add-proxy', from: 'add-account' } },
            { name: 'AccountOperation', params: { op: 'create-pure', from: 'add-account' } },
            { name: 'ActAsAccount', params: { from: 'add-account' } },
            { name: 'PureAddExisting', params: { from: 'add-account' } },
            { name: 'FindAccountsToActFor', params: { from: 'add-account' } },
        ]);
    });

    it('ends the first-start list with Recovery, whose restore opens the setup flow', () => {
        const onNavigate = jest.fn();
        const start = drawn(AddAccountOptions({ variant: 'start', entry: 'welcome', onNavigate }));
        expect(start.groups).toEqual(['Standard accounts', 'External', 'Recovery']);
        expect(start.keys.at(-1)).toBe('restore-backup');
        start.press('restore-backup');
        expect(onNavigate).toHaveBeenCalledWith({
            name: 'WalletSetup',
            params: { initialRoute: 'RestoreBackup', entry: 'welcome' },
        });
    });

    it('offers no restore on the Add account page, on any network', () => {
        for (const routed of [true, false]) {
            mockRouted = routed;
            const page = optionsOn(() => AddAccountScreen());
            expect(page.groups).not.toContain('Recovery');
            expect(page.keys).not.toContain('restore-backup');
            mockHarness.unmount();
        }
    });

    it('offers restore on the first-start page and opens it inside WalletSetup', () => {
        const page = optionsOn(() => StartOptionsScreen());
        expect(page.groups).toEqual(['Standard accounts', 'External', 'Recovery']);
        page.press('restore-backup');
        expect(mockNavigation.navigate).toHaveBeenCalledWith('WalletSetup', {
            initialRoute: 'RestoreBackup',
            entry: 'welcome',
        });
        mockHarness.unmount();
    });

    it('opens Add Multisig from Add account, with create and import as the extension lists them', () => {
        const onNavigate = jest.fn();
        drawn(AddAccountOptions({ advanced: true, onNavigate })).press('multisig');
        expect(onNavigate).toHaveBeenLastCalledWith({ name: 'AddMultisig' });

        // Add Multisig lists the multisig ways, each opening its own page.
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => AddMultisigScreen());
        const options = walk(mockHarness.output).filter(node => node.type === AddAccountOptions);
        expect(options).toHaveLength(1);
        expect(options[0].props.variant).toBe('multisig');
        const nodes = walk(AddAccountOptions(options[0].props));
        const rows = nodes
            .filter(node => node.type === 'Button')
            .map(node => ({
                title: node.props.accessibilityLabel,
                words: walk(node)
                    .filter(text => text.type === 'Text')
                    .map(textOf),
                press: node.props.onPress,
            }));
        expect(rows.map(({ title, words }) => [title, words])).toEqual([
            ['Create Multisig', ['Create Multisig', 'Create a new multisig account']],
            [
                'Import Multisig Setup',
                ['Import Multisig Setup', 'Import shared multisig configuration'],
            ],
        ]);
        rows[0].press();
        rows[1].press();
        expect(mockNavigation.navigate.mock.calls).toEqual([
            ['MultisigCreate'],
            ['MultisigImport'],
        ]);
        mockHarness.unmount();
    });
});

describe('the Add account page', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => AddAccountScreen());
    });
    afterEach(() => mockHarness.unmount());

    describe('navigation', () => {
        it.each([undefined, 'welcome' as const])(
            'opens the watch page without closing its hub: %s',
            entry => {
                mockEntry = entry;
                mockHarness.render();
                props(AddAccountOptions).onNavigate({
                    name: 'WalletSetup',
                    params: { initialRoute: 'WatchAccount', entry },
                });
                expect(mockNavigation.navigate).toHaveBeenCalledWith('WalletSetup', {
                    initialRoute: 'WatchAccount',
                    entry,
                });
                expect(props('Watch')).toBeUndefined();
                expect(mockDispatch).not.toHaveBeenCalled();
            }
        );
        it('keeps setup cancellation local to the setup navigator', () => {
            props(AddAccountOptions).onNavigate({
                name: 'WalletSetup',
                params: { initialRoute: 'CreateIntro' },
            });
            expect(mockNavigation.navigate).toHaveBeenCalledWith('WalletSetup', {
                initialRoute: 'CreateIntro',
            });
            expect(mockDispatch).not.toHaveBeenCalled();
        });
        it('opens a proxy, a pure proxy or a multisig in the app, past nothing', () => {
            const options = () => props(AddAccountOptions);
            options().onNavigate({
                name: 'AccountOperation',
                params: { op: 'create-pure', from: 'add-account' },
            });
            options().onNavigate({ name: 'AddMultisig' });
            options().onNavigate({ name: 'AddProxy' });
            options().onNavigate({ name: 'ActAsAccount', params: { from: 'add-account' } });
            options().onNavigate({ name: 'PureAddExisting', params: { from: 'add-account' } });
            options().onNavigate({
                name: 'FindAccountsToActFor',
                params: { from: 'add-account' },
            });
            expect(mockNavigation.navigate.mock.calls).toEqual([
                ['AccountOperation', { op: 'create-pure', from: 'add-account' }],
                ['AddMultisig'],
                ['AddProxy'],
                ['ActAsAccount', { from: 'add-account' }],
                ['PureAddExisting', { from: 'add-account' }],
                ['FindAccountsToActFor', { from: 'add-account' }],
            ]);
        });
        it('offers them only where the network signs through them', () => {
            expect(props(AddAccountOptions).advanced).toBe(true);
            mockRouted = false;
            mockHarness.render();
            expect(props(AddAccountOptions).advanced).toBe(false);
        });
    });

    describe('completion', () => {
        it('hands its options only a way to navigate: each flow it opens finishes itself', () => {
            const callbacks = Object.entries(props(AddAccountOptions))
                .filter(([, value]) => typeof value === 'function')
                .map(([key]) => key);
            expect(callbacks).toEqual(['onNavigate']);
            props(AddAccountOptions).onNavigate({
                name: 'WalletSetup',
                params: { initialRoute: 'WatchAccount' },
            });
            // Opening a flow neither closes the page nor leads anywhere else.
            expect(mockNavigation.goBack).not.toHaveBeenCalled();
            expect(mockDispatch).not.toHaveBeenCalled();
            expect(mockNavigation.navigate.mock.calls).toEqual([
                ['WalletSetup', { initialRoute: 'WatchAccount' }],
            ]);
        });
    });
});
