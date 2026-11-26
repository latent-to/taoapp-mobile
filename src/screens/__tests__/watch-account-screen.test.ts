import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { KeyboardOffsetFrame } from '@/src/components/ui/KeyboardOffsetFrame';
import { appLayout, spacing } from '@/src/theme';
let mockHarness: ReactHookHarness<any>;
let mockFocused = true;
let mockState: any;
let mockNested: any;
// Stored rows the network in view does not show (a pure of another network).
let mockDurable: any[] = [];
const mockAdd = jest.fn();
const mockDispatch = jest.fn();
const mockBack = jest.fn();
const mockRoot = { getState: () => mockState, dispatch: mockDispatch, goBack: mockBack };
const mockNavigation = {
    getParent: () => mockRoot,
    getState: () => mockNested,
    isFocused: () => mockFocused,
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('@react-navigation/native', () => ({
    useIsFocused: () => mockFocused,
    useFocusEffect: (effect: () => void) =>
        mockHarness.useEffect(() => {
            if (mockFocused) effect();
        }, [effect, mockFocused]),
    StackActions: { pop: (count: number) => ({ type: 'POP', payload: { count } }) },
}));
jest.mock('react-native', () => ({
    Keyboard: { dismiss: jest.fn() },
    Platform: { OS: 'ios' },
    StyleSheet: { create: (value: unknown) => value },
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    ScrollView: 'Scroll',
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'Button',
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        addViewOnlyWallet: mockAdd,
        wallets: [],
        walletsDurable: mockDurable,
        puresKnown: true,
        pureKeptOn: () => false,
        walletsRead: true,
        readWalletsAgain: async () => undefined,
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { text: { tertiary: 'muted', secondary: 'secondary' } } }),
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
jest.mock('@/src/components/QRScanner', () => ({ QRScanner: 'Scanner' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/AccountAddressField', () => ({
    AccountAddressField: 'AddressField',
}));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Submit' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'Help' }));
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    isValidSubstrateAddress: (value: string) =>
        ['valid-address', 'scanned-address'].includes(value),
}));
const { WatchAccountScreen } =
    require('../onboarding/WatchAccountScreen') as typeof import('../onboarding/WatchAccountScreen');
function find(predicate: (node: any) => boolean): any {
    function visit(node: any): any {
        if (!node) return;
        if (Array.isArray(node)) return node.map(visit).find(Boolean);
        if (predicate(node)) return node.props;
        return visit(node.props?.children);
    }
    return visit(mockHarness.output);
}

const type = (name: string) => find(node => node.type === name);
const field = (name: string) => find(node => node.props?.testID === `account-sheet-watch-${name}`);
// The camera opens from the address field's own scan icon.
const scan = () => ({ onPress: () => field('address').onScan() });
function deferred() {
    let resolve!: () => void;
    let reject!: (cause: Error) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}
function fill(address = 'valid-address', label = '') {
    field('address').onChangeText(address);
    field('label').onChangeText(label);
    mockHarness.render();
}
beforeEach(() => {
    mockAppStyles = false;
    jest.clearAllMocks();
    mockAdd.mockReset();
    mockFocused = true;
    mockState = {
        key: 'root',
        index: 3,
        routes: [
            { key: 'main', name: 'Main' },
            { key: 'accounts', name: 'Accounts' },
            { key: 'hub', name: 'AddAccount' },
            { key: 'setup', name: 'WalletSetup' },
        ],
    };
    mockNested = { key: 'nested', index: 0, routes: [{ key: 'watch', name: 'WatchAccount' }] };
    mockDurable = [];
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => WatchAccountScreen({ navigation: mockNavigation as any }));
});
afterEach(() => mockHarness.unmount());

describe('Watch account page', () => {
    it('frames the page for the keyboard, measured where it starts, under the safe area', () => {
        // The offset behaviour itself is pinned by keyboard-offset-frame.test.ts.
        const frame = mockHarness.output;
        expect(frame.type).toBe(KeyboardOffsetFrame);
        expect(frame.props.behavior).toBe('padding');
        expect(frame.props.style).toEqual([undefined, { paddingBottom: 34 }]);
    });
    it('frames its own page on the gutter, and keeps a name off its field’s edges', () => {
        mockAppStyles = true;
        mockHarness.render();
        const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity));
        // Drawn under the setup navigator, which hands it no gutter.
        expect(flat(type('Scroll').contentContainerStyle).padding).toBe(appLayout.screenPadding);
        const name = flat(field('label').style);
        expect(name.paddingHorizontal).toBe(spacing.base);
        for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
            expect(name[side]).toBeUndefined();
    });
    it('knows an address held as a row this network does not show', () => {
        const hidden = { id: 'pure', label: 'Pure', source: 'viewonly', address: '5Pure' };
        mockDurable = [hidden];
        mockHarness.render();
        // The field names the account it already is, as for any row shown.
        expect(field('address').wallets).toEqual([hidden]);
    });
    it('rejects empty and invalid addresses even if submit is invoked directly', async () => {
        expect(type('Submit').disabled).toBe(true);
        type('Submit').onPress();
        fill('bad');
        expect(type('Submit').disabled).toBe(true);
        type('Submit').onPress();
        await mockHarness.flush();
        expect(mockAdd).not.toHaveBeenCalled();
    });
    it.each([undefined, 'welcome' as const])(
        'adds once and returns to its caller: %s',
        async entry => {
            // Mount ownership with the entry marker already present.
            mockHarness.unmount();
            mockState.routes[3].params = { entry };
            mockHarness = new ReactHookHarness();
            mockHarness.render(() => WatchAccountScreen({ navigation: mockNavigation as any }));
            fill(' valid-address ', ' Observed ');
            const add = deferred();
            mockAdd.mockReturnValue(add.promise);
            const submit = type('Submit').onPress;
            submit();
            submit();
            mockHarness.render();
            expect(type('Submit').disabled).toBe(true);
            // The address field stands still while the account is added.
            expect(field('address').busy).toBe(true);
            expect(mockAdd).toHaveBeenCalledTimes(1);
            expect(mockAdd).toHaveBeenCalledWith('valid-address', 'Observed');
            add.resolve();
            await mockHarness.flush();
            submit();
            expect(mockAdd).toHaveBeenCalledTimes(1);
            expect(mockDispatch).toHaveBeenCalledTimes(1);
            expect(mockDispatch).toHaveBeenCalledWith({
                type: 'POP',
                payload: { count: entry ? 3 : 2 },
                source: 'setup',
                target: 'root',
            });
        }
    );
    it('leaves automatic naming to the wallet and keeps failures available for retry', async () => {
        fill();
        mockAdd.mockRejectedValueOnce(new Error('Already exists'));
        type('Submit').onPress();
        await mockHarness.flush();
        expect(mockAdd).toHaveBeenCalledWith('valid-address', undefined);
        expect(find(node => node.props?.testID === 'account-sheet-error').children).toBe(
            'Already exists'
        );
        expect(type('Submit').disabled).toBe(false);
        expect(mockDispatch).not.toHaveBeenCalled();
        mockAdd.mockResolvedValue(undefined);
        type('Submit').onPress();
        await mockHarness.flush();
        expect(mockDispatch).toHaveBeenCalledTimes(1);
    });
    it('retains form fields across scan cancellation and replaces only the scanned address', () => {
        fill('valid-address', 'Observed');
        scan().onPress();
        mockHarness.render();
        expect(type('Submit')).toBeUndefined();
        type('Header').onBack();
        mockHarness.render();
        expect(field('label').value).toBe('Observed');
        expect(field('address').value).toBe('valid-address');
        scan().onPress();
        mockHarness.render();
        type('Scanner').onScanned('scanned-address');
        mockHarness.render();
        expect(field('label').value).toBe('Observed');
        expect(field('address').value).toBe('scanned-address');
        expect(mockBack).not.toHaveBeenCalled();
    });
    it('unmounts the camera when another page covers it', () => {
        scan().onPress();
        mockHarness.render();
        expect(type('Scanner')).toBeDefined();
        mockFocused = false;
        mockHarness.render();
        expect(type('Scanner')).toBeUndefined();
    });
    it('finishes itself: the setup and the Add account page that opened it both close', async () => {
        fill();
        mockAdd.mockResolvedValue(undefined);
        type('Submit').onPress();
        await mockHarness.flush();
        expect(mockDispatch).toHaveBeenCalledTimes(1);
        expect(mockDispatch.mock.calls[0][0]).toEqual(
            expect.objectContaining({ type: 'POP', payload: { count: 2 }, source: 'setup' })
        );
    });
    it('backs out to Add account without adding or completing', () => {
        type('Header').onBack();
        expect(mockBack).toHaveBeenCalledTimes(1);
        expect(mockAdd).not.toHaveBeenCalled();
        expect(mockDispatch).not.toHaveBeenCalled();
    });
    it.each(['success', 'failure'])('ignores late %s after leaving the page', async outcome => {
        fill();
        const add = deferred();
        mockAdd.mockReturnValue(add.promise);
        const submit = type('Submit').onPress;
        submit();
        mockHarness.unmount();
        if (outcome === 'success') add.resolve();
        else add.reject(new Error('Late error'));
        await new Promise<void>(resolve => setImmediate(resolve));
        submit();
        expect(mockAdd).toHaveBeenCalledTimes(1);
        expect(mockDispatch).not.toHaveBeenCalled();
    });
    it('waits for refocus before consuming completion under another page', async () => {
        fill();
        const add = deferred();
        mockAdd.mockReturnValue(add.promise);
        type('Submit').onPress();
        mockFocused = false;
        mockState.routes.push({ key: 'other', name: 'SavantChat' });
        mockState.index++;
        mockHarness.render();
        add.resolve();
        await mockHarness.flush();
        expect(mockDispatch).not.toHaveBeenCalled();
        mockState.routes.pop();
        mockState.index--;
        mockFocused = true;
        mockHarness.render();
        expect(mockDispatch).toHaveBeenCalledTimes(1);
    });
    it('does not close a replacement setup on a late success', async () => {
        fill();
        const add = deferred();
        mockAdd.mockReturnValue(add.promise);
        type('Submit').onPress();
        mockState.routes[3].key = 'replacement';
        add.resolve();
        await mockHarness.flush();
        expect(mockDispatch).not.toHaveBeenCalled();
    });
});
