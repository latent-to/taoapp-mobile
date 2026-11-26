import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
// The hook's own callback, or the success screen's element tree.
let mockHarness: ReactHookHarness<any>;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (value: unknown) => mockHarness.useRef(value),
}));
jest.mock('@react-navigation/native', () => ({
    StackActions: { pop: (count: number) => ({ type: 'POP', payload: { count } }) },
}));
const mockCompleteWelcomeEntry = jest.fn(async () => {});
jest.mock('@/src/lib/welcome-entry', () => ({
    completeWelcomeEntry: () => mockCompleteWelcomeEntry(),
}));
// The success screen, drawn with the real completion hook: only what it draws with is faked.
jest.mock('@/src/hooks', () => ({
    useWallet: () => ({
        activeWallet: {
            id: 'w1',
            label: 'New',
            address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        },
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { status: {} } }),
    componentSizes: {},
    spacing: {},
    typography: { fontSize: {}, fontFamily: {} },
    textStyles: () => ({}),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('react-native', () => ({
    StyleSheet: { create: (s: unknown) => s },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
const { useWalletSetupCompletion } =
    require('../useWalletSetupCompletion') as typeof import('../useWalletSetupCompletion');
const { WalletSuccessScreen } =
    require('@/src/screens/onboarding/WalletSuccessScreen') as typeof import('@/src/screens/onboarding/WalletSuccessScreen');
type TestState = {
    key: string;
    index: number;
    routes: { key: string; name: string; params?: { entry: 'welcome' } }[];
};
let state: TestState;
let nested: TestState;
const dispatch = jest.fn();
const popTo = jest.fn();
const navigate = jest.fn();
const root = { getState: () => state, dispatch, popTo, navigate };
const navigation = { getParent: () => root, getState: () => nested };
function stack(names: string[], welcome: boolean) {
    state = {
        key: 'root',
        index: names.length - 1,
        routes: names.map((name, i) => ({
            name,
            key: `${name}-${i}`,
            ...(welcome && name === 'WalletSetup' ? { params: { entry: 'welcome' as const } } : {}),
        })),
    };
    nested = { key: 'setup', index: 0, routes: [{ name: 'WalletSuccess', key: 'success' }] };
}
function render(names: string[], welcome = false, openWallet = false) {
    stack(names, welcome);
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => useWalletSetupCompletion(navigation as any, { openWallet }));
}
beforeEach(() => {
    dispatch.mockClear();
    popTo.mockClear();
    navigate.mockClear();
    mockCompleteWelcomeEntry.mockClear();
});
afterEach(() => mockHarness.unmount());
describe('WalletSetup completion integration', () => {
    it('ends a setup that added one account on that account’s page, over the wallet', () => {
        render(['Main', 'AddAccount', 'WalletSetup'], false, true);
        mockHarness.output('w1');
        mockHarness.output('w1');
        expect(dispatch).not.toHaveBeenCalled();
        expect(popTo).toHaveBeenCalledTimes(1);
        expect(popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
        expect(navigate).toHaveBeenCalledWith('AccountDetails', { walletId: 'w1' });
    });
    it('keeps the first start’s own entrance even with one account', async () => {
        render(['Main', 'AddAccount', 'WalletSetup'], true, true);
        mockHarness.output('w1');
        await Promise.resolve();
        expect(navigate).not.toHaveBeenCalled();
        expect(dispatch).toHaveBeenCalledTimes(1);
    });
    it.each([
        [['Main', 'AddAccount', 'WalletSetup'], 2],
        [['Main', 'Accounts', 'AddAccount', 'WalletSetup'], 2],
        [['Main', 'SettingsPage', 'WalletSetup'], 1],
    ])('captures root setup and caller destination: %s', (names, count) => {
        render(names as string[]);
        mockHarness.output();
        mockHarness.output();
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch.mock.calls[0][0].payload.count).toBe(count);
    });
    it('returns welcome restore to existing Main, retiring Welcome first', async () => {
        render(['Main', 'AddAccount', 'WalletSetup'], true);
        mockHarness.output();
        // The entrance is recorded before the navigation lands: the reveal
        // and the notification queue must not see a first-run user with a
        // wallet already on screen.
        expect(mockCompleteWelcomeEntry).toHaveBeenCalledTimes(1);
        await Promise.resolve();
        expect(dispatch.mock.calls[0][0].payload.count).toBe(2);
    });

    it('leaves Welcome alone for a setup that did not come from it', () => {
        render(['Main', 'AddAccount', 'WalletSetup']);
        mockHarness.output();
        expect(mockCompleteWelcomeEntry).not.toHaveBeenCalled();
        expect(dispatch).toHaveBeenCalledTimes(1);
    });
    it.each([
        [['Main', 'AddAccount', 'WalletSetup']],
        [['Main', 'SubnetDetail', 'WalletSetup']],
        [['Main', 'SavantChat', 'AddAccount', 'WalletSetup']],
    ])('lands a finished flow on the one Wallet tab, never a second Main: %s', names => {
        render(names as string[], false, true);
        mockHarness.output();
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(popTo).toHaveBeenCalledTimes(1);
        expect(popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
        expect(dispatch.mock.invocationCallOrder[0]).toBeLessThan(
            popTo.mock.invocationCallOrder[0]
        );
        expect(navigate).not.toHaveBeenCalled();
    });
    it('lands a finished welcome flow on Wallet after Welcome is retired', async () => {
        render(['Main', 'AddAccount', 'WalletSetup'], true, true);
        mockHarness.output();
        expect(popTo).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
        expect(navigate).not.toHaveBeenCalled();
    });
    it('stays where the flow returns to without openWallet', () => {
        render(['Main', 'AddAccount', 'WalletSetup']);
        mockHarness.output();
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(popTo).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
    });
    it('rejects a completion callback under a newly opened page', () => {
        render(['Main', 'AddAccount', 'WalletSetup']);
        const finish = mockHarness.output;
        state.routes.push({ name: 'Accounts', key: 'new' });
        state.index += 1;
        finish();
        expect(dispatch).not.toHaveBeenCalled();
    });
    it('rejects an old callback after setup was replaced by a new setup', () => {
        render(['Main', 'AddAccount', 'WalletSetup']);
        const finish = mockHarness.output;
        state.routes[state.index].key = 'replacement';
        mockHarness.render();
        finish();
        mockHarness.output();
        expect(dispatch).not.toHaveBeenCalled();
    });
    it('rejects a success callback after backing out inside the same setup', () => {
        render(['Main', 'AddAccount', 'WalletSetup']);
        const finish = mockHarness.output;
        nested.routes[0] = { name: 'ImportIntro', key: 'intro' };
        finish();
        expect(dispatch).not.toHaveBeenCalled();
    });
    it('never recaptures an initially missing owner on a later render', () => {
        render(['Main', 'Accounts']);
        state.routes.push({ name: 'WalletSetup', key: 'unrelated' });
        state.index += 1;
        mockHarness.render();
        mockHarness.output();
        expect(dispatch).not.toHaveBeenCalled();
    });
});

describe('WalletSuccess screen', () => {
    function walk(node: any): any[] {
        if (!node || typeof node !== 'object') return [];
        if (Array.isArray(node)) return node.flatMap(walk);
        return [node, ...walk(node.props?.children)];
    }
    function pressDone(names: string[], welcome = false) {
        stack(names, welcome);
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            WalletSuccessScreen({
                navigation: navigation as any,
                route: { key: 'success', name: 'WalletSuccess', params: { flow: 'create' } } as any,
            })
        );
        walk(mockHarness.output)
            .find(node => node.props?.testID === 'wallet-success-done')
            .props.onPress();
    }

    it.each([[['Main', 'AddAccount', 'WalletSetup']], [['Main', 'SettingsPage', 'WalletSetup']]])(
        'Done lands on the new account’s page over the Wallet tab, from any flow: %s',
        names => {
            pressDone(names as string[]);
            expect(popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
            expect(navigate).toHaveBeenCalledWith('AccountDetails', { walletId: 'w1' });
            expect(popTo.mock.invocationCallOrder[0]).toBeLessThan(
                navigate.mock.invocationCallOrder[0]
            );
        }
    );

    it('Done at the first start lands on the Wallet tab once Welcome is retired', async () => {
        pressDone(['Main', 'AddAccount', 'WalletSetup'], true);
        await Promise.resolve();
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
        expect(navigate).not.toHaveBeenCalled();
    });
});
