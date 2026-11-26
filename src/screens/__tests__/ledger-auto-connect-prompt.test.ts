import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { createPreferenceStore, type PreferenceStore } from '@/src/lib/preference-store';

let mockHarness: ReactHookHarness<any>;
let mockPreference: PreferenceStore<boolean>;
let mockStored: boolean | null;
let mockRoute: any;
let mockFocused = true;
let mockWallet: any;
let mockAdapter: any;
const mockWrite = jest.fn();
const mockFinish = jest.fn();
const mockToast = jest.fn();
const mockColors = { text: {}, background: {}, accent: {} };
const mockRoot = {
    getState: () => ({ index: 0, routes: [{ key: 'setup' }] }),
    addListener: () => () => {},
    goBack: jest.fn(),
};
const mockNavigation = {
    getParent: () => mockRoot,
    getState: () => ({ index: 0, routes: [mockRoute] }),
    isFocused: () => mockFocused,
    addListener: () => () => {},
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useState: (v: unknown) => mockHarness.useState(v),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
jest.mock('react-native', () => ({
    FlatList: 'FlatList',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    Text: 'Text',
    View: 'View',
    TouchableOpacity: 'TouchableOpacity',
    Keyboard: { dismiss: jest.fn() },
    Platform: { OS: 'ios' },
    StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('@react-navigation/native', () => ({
    useRoute: () => mockRoute,
    useFocusEffect: () => {},
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Feather' }));
jest.mock('@/src/lib/environment', () => ({ isExpoGo: false }));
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
jest.mock('@/src/hooks/useWalletSetupCompletion', () => ({
    useWalletSetupCompletion: () => mockFinish,
}));
jest.mock('@/src/wallets/WalletRegistry', () => ({
    WalletRegistry: { getLedgerAdapter: () => mockAdapter },
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('@/src/lib/ledger-auto-connect', () => ({
    get ledgerAutoConnectStore() {
        return mockPreference;
    },
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({
    AccountListRow: 'AccountListRow',
}));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'CheckboxMark' }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'HeaderIconButton' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'AppTextInput' }));
jest.mock('@/src/components/ui/AddressCard', () => ({ AddressCard: 'AddressCard' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/components/ui/OrbitSpinner', () => ({ OrbitSpinner: 'OrbitSpinner' }));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({
    useFocusAfterMount: () => ({}),
    useKeyboardDone: () => ({}),
}));
// The other Settings items are not part of this flow.
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({}));
jest.mock('@/src/contexts/AppLockContext', () => ({}));
jest.mock('@/src/contexts/AppModeContext', () => ({}));
jest.mock('@/src/contexts/NetworkContext', () => ({}));
jest.mock('@/src/hooks/useDefaultPage', () => ({}));
jest.mock('@/src/hooks/useUsdToggle', () => ({}));
jest.mock('@/src/lib/app-lock-preference', () => ({}));
jest.mock('@/src/lib/ask-savant', () => ({}));
jest.mock('@/src/lib/screen-background', () => ({}));
jest.mock('@/src/lib/screenshot-protection', () => ({}));
jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({
    readmitDappRequests: () => undefined,
    requestLeftToSheet: () => null,
}));
jest.mock('@/src/lib/secret-clipboard', () => ({}));
jest.mock('@/src/lib/biometric-label', () => ({}));

import { ConnectLedgerScreen } from '../wallet/ConnectLedgerScreen';
import { appLayout } from '@/src/theme';
import { useLedgerAutoConnectSwitch } from '@/src/settings/items';
import { encodeAddress } from '@polkadot/util-crypto';
const device = { id: 'ble-1', name: 'Ledger', model: 'nanoX' };
const account = {
    address: encodeAddress(new Uint8Array(32).fill(1), 42),
    descriptor: {
        version: 1,
        protocol: 'generic',
        app: 'Polkadot',
        cryptoType: 'ed25519',
        ss58Prefix: 42,
        publicKey: '0x' + '01'.repeat(32),
        derivationPath: "m/44'/354'/0'/0'/0'",
        accountIndex: 0,
        addressOffset: 0,
        deviceId: device.id,
    },
};
function elements(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const sheet = () => elements(mockHarness.output).find(n => n.type === 'BottomModal').props;
const find = (id: string, tree = mockHarness.output) =>
    elements(tree).find(n => n.props?.testID === id)?.props;
const header = () =>
    elements(mockHarness.output).find(n => n.type === 'FlatList').props.ListHeaderComponent;
async function render() {
    mockHarness.render(() => ConnectLedgerScreen({ navigation: mockNavigation as any }));
    await mockHarness.flush();
}
async function connect() {
    await render();
    expect(sheet().visible).toBe(false);
    find('ledger-search').onPress();
    await mockHarness.flush();
    await find('ledger-device-ble-1', header()).onPress();
    await mockHarness.flush();
}
async function add() {
    await connect();
    expect(sheet().visible).toBe(false);
    const list = elements(mockHarness.output).find(n => n.type === 'FlatList').props;
    list.renderItem({ item: list.data[0] }).props.children.props.onPress();
    await mockHarness.flush();
    find('ledger-register').onPress();
    await mockHarness.flush();
}
beforeEach(() => {
    mockStored = null;
    mockFocused = true;
    mockRoute = { key: 'ledger', params: {} };
    mockHarness = new ReactHookHarness();
    mockFinish.mockReset();
    mockToast.mockReset();
    mockWrite.mockReset().mockImplementation(async (value: boolean) => {
        mockStored = value;
    });
    mockPreference = createPreferenceStore({
        read: async () => mockStored,
        write: value => mockWrite(value),
        fallback: false,
    });
    mockWallet = {
        wallets: [],
        activeWallet: null,
        beginLedgerOperation: () => {
            const controller = new AbortController();
            return {
                signal: controller.signal,
                isCurrent: () => !controller.signal.aborted,
                cancel: () => controller.abort(),
            };
        },
        registerLedgerWallets: jest.fn(async () => [account]),
        linkLedgerDevice: jest.fn(async () => 1),
        reconnect: jest.fn(async () => account.address),
    };
    mockAdapter = {
        isAvailable: async () => true,
        isCleanupPending: () => false,
        discoverDevices: (next: any) => {
            next([device]);
            return () => {};
        },
        selectDevice: jest.fn(async () => {}),
        observeDeviceStatus: (next: any) => {
            next('ready');
            return () => {};
        },
        getAccount: async (index: number) => ({
            ...account,
            address: index === 0 ? account.address : 'address-' + index,
            descriptor: { ...account.descriptor, accountIndex: index },
        }),
    };
});
afterEach(() => mockHarness.unmount());

it.each(['on', 'off', 'dismiss'])(
    'asks after saved Bluetooth accounts, then remembers %s for a second Ledger',
    async answer => {
        await add();
        expect(mockWallet.registerLedgerWallets).toHaveBeenCalledTimes(1);
        expect(sheet().visible).toBe(true);
        expect(mockFinish).not.toHaveBeenCalled();
        expect(mockStored).toBe(false);
        if (answer === 'dismiss') sheet().onClose();
        else find('ledger-auto-connect-' + answer).onPress();
        await mockHarness.flush();
        expect(mockStored).toBe(answer === 'on');
        expect(sheet().visible).toBe(false);
        expect(mockFinish).not.toHaveBeenCalled();
        sheet().onCloseComplete();
        expect(mockFinish).toHaveBeenCalledTimes(1);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        await add();
        expect(sheet().visible).toBe(false);
        expect(mockFinish).toHaveBeenCalledTimes(2);
    }
);

it.each([false, true])('never asks with saved choice %s', async stored => {
    mockStored = stored;
    await add();
    expect(sheet().visible).toBe(false);
    expect(mockFinish).toHaveBeenCalledTimes(1);
    expect(mockWrite).not.toHaveBeenCalled();
});

it('never asks after the settings store is flipped on and back off', async () => {
    const screen = mockHarness;
    mockHarness = new ReactHookHarness();
    mockHarness.render(useLedgerAutoConnectSwitch);
    expect(mockHarness.output.value).toBe(false);
    mockHarness.output.onToggle();
    await mockHarness.flush();
    mockHarness.render();
    expect(mockHarness.output.value).toBe(true);
    mockHarness.output.onToggle();
    await mockHarness.flush();
    mockHarness.render();
    expect(mockHarness.output.value).toBe(false);
    expect(mockPreference.hasValue()).toBe(true);
    mockHarness.unmount();
    mockHarness = screen;
    await add();
    expect(sheet().visible).toBe(false);
    expect(mockFinish).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
    'manual reconnect asks only when it first links a restored account; saved device=%s',
    async savedDevice => {
        mockRoute.params.existingWalletId = 'restored';
        mockWallet.activeWallet = {
            id: 'restored',
            source: 'ledger',
            address: account.address,
            ledger: { ...account.descriptor, deviceId: savedDevice ? device.id : undefined },
        };
        mockWallet.wallets = [mockWallet.activeWallet];
        const saving = Promise.withResolvers<string>();
        mockWallet.reconnect.mockReturnValue(saving.promise);
        await connect();
        expect(mockWallet.reconnect).toHaveBeenCalled();
        expect(sheet().visible).toBe(false);
        saving.resolve(account.address);
        await mockHarness.flush();
        expect(sheet().visible).toBe(!savedDevice);
        expect(mockFinish).toHaveBeenCalledTimes(savedDevice ? 1 : 0);
    }
);

it('asks after restored accounts have been linked and saved', async () => {
    mockRoute.params.linkWalletIds = ['restored'];
    mockWallet.wallets = [
        {
            id: 'restored',
            source: 'ledger',
            address: account.address,
            ledger: { ...account.descriptor, deviceId: undefined },
        },
    ];
    const saving = Promise.withResolvers<number>();
    mockWallet.linkLedgerDevice.mockReturnValue(saving.promise);
    await connect();
    expect(mockWallet.linkLedgerDevice).toHaveBeenCalled();
    expect(sheet().visible).toBe(false);
    saving.resolve(1);
    await mockHarness.flush();
    expect(sheet().visible).toBe(true);
});

it.each(['connection', 'registration', 'link', 'empty-link'])(
    'does not ask after %s without saved accounts',
    async failure => {
        if (failure === 'connection')
            mockAdapter.selectDevice.mockRejectedValue(new Error('failed'));
        if (failure === 'registration')
            mockWallet.registerLedgerWallets.mockRejectedValue(new Error('failed'));
        if (failure === 'link' || failure === 'empty-link') {
            mockRoute.params.linkWalletIds = ['restored'];
            if (failure === 'link') {
                mockWallet.wallets = [
                    {
                        id: 'restored',
                        source: 'ledger',
                        address: account.address,
                        ledger: account.descriptor,
                    },
                ];
                mockWallet.linkLedgerDevice.mockResolvedValue(0);
            }
        }
        if (failure === 'registration') await add();
        else await connect();
        expect(sheet().visible).toBe(false);
        expect(mockPreference.hasValue()).toBe(false);
    }
);

it('does not display a late prompt over a replacement route', async () => {
    const saving = Promise.withResolvers<void>();
    mockWrite.mockReturnValueOnce(saving.promise);
    await add();
    mockFocused = false;
    saving.resolve();
    await mockHarness.flush();
    expect(sheet().visible).toBe(false);
    expect(mockFinish).not.toHaveBeenCalled();
});

it('keeps the prompt open if turning on fails to save', async () => {
    await add();
    mockWrite.mockRejectedValueOnce(new Error('disk unavailable'));
    find('ledger-auto-connect-on').onPress();
    await mockHarness.flush();
    expect(sheet().visible).toBe(true);
    expect(mockStored).toBe(false);
    expect(mockPreference.getCached()).toBe(false);
    expect(mockToast).toHaveBeenCalledWith('Setting not saved', { type: 'error' });
});

it('skips the prompt and finishes if another sheet is already present', async () => {
    const { registerSheet } = require('@/src/lib/sheet-presence');
    const remove = registerSheet({
        id: 'other-sheet',
        owner: 'other',
        dismiss: () => false,
        back: () => undefined,
    });
    try {
        await add();
        expect(sheet().visible).toBe(false);
        expect(mockWrite).not.toHaveBeenCalled();
        expect(mockFinish).toHaveBeenCalledTimes(1);
    } finally {
        remove();
    }
});

it('checks sheet presence again after saving the reservation', async () => {
    const { registerSheet } = require('@/src/lib/sheet-presence');
    const saving = Promise.withResolvers<void>();
    mockWrite.mockReturnValueOnce(saving.promise);
    await add();
    const remove = registerSheet({
        id: 'other-sheet',
        owner: 'other',
        dismiss: () => false,
        back: () => undefined,
    });
    try {
        saving.resolve();
        await mockHarness.flush();
        expect(sheet().visible).toBe(false);
        expect(mockFinish).toHaveBeenCalledTimes(1);
        expect(mockToast).not.toHaveBeenCalledWith('Setting not saved', expect.anything());
    } finally {
        remove();
    }
});

it('does not prompt or overwrite a stored true when reading fails', async () => {
    mockStored = true;
    mockPreference = createPreferenceStore({
        read: async () => {
            throw new Error('Read failed');
        },
        write: value => mockWrite(value),
        fallback: false,
    });
    await add();
    expect(sheet().visible).toBe(false);
    expect(mockStored).toBe(true);
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockFinish).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
    'releases the prompt after focus loss during save (success=%s)',
    async success => {
        await add();
        const saving = Promise.withResolvers<void>();
        mockWrite.mockReturnValueOnce(saving.promise);
        const enable = find('ledger-auto-connect-on').onPress;
        enable();
        enable();
        await mockHarness.flush();
        expect(sheet().dismissBlocked).toBe(true);
        expect(mockWrite).toHaveBeenCalledTimes(2); // Reservation plus one explicit answer.
        mockFocused = false;
        if (success) saving.resolve();
        else saving.reject(new Error('disk unavailable'));
        await mockHarness.flush();
        expect(sheet().dismissBlocked).toBe(false);
        expect(find('ledger-auto-connect-on').disabled).toBe(false);
        expect(find('ledger-auto-connect-off').disabled).toBe(false);
        expect(mockPreference.getCached()).toBe(success);
        expect(mockFinish).not.toHaveBeenCalled();
        expect(mockToast).not.toHaveBeenCalled();
        mockFocused = true;
        sheet().onClose();
        await mockHarness.flush();
        expect(sheet().visible).toBe(false);
        sheet().onCloseComplete();
        expect(mockFinish).toHaveBeenCalledTimes(1);
    }
);

it('does not complete or toast after unmount during the auto-connect write', async () => {
    await add();
    const saving = Promise.withResolvers<void>();
    mockWrite.mockReturnValueOnce(saving.promise);
    find('ledger-auto-connect-on').onPress();
    await mockHarness.flush();
    mockHarness.unmount();
    saving.resolve();
    await mockHarness.flush();
    expect(mockFinish).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockPreference.getCached()).toBe(true);
});

it('lists the Ledger’s accounts flat, each checkbox on the right, the mark alone saying chosen', async () => {
    await connect();
    const list = () => elements(mockHarness.output).find(n => n.type === 'FlatList').props;
    expect(list().data.length).toBeGreaterThan(1);
    // One flush divider between rows, drawn by the list.
    const separator = list().ItemSeparatorComponent();
    expect(separator.type).toBe('AccountListDivider');
    expect(separator.props.flush).toBe(true);
    const rows = () =>
        list().data.map((item: unknown) =>
            elements(list().renderItem({ item })).find(n => n.type === 'AccountListRow')
        );
    const marks = () =>
        rows().map((row: any) => ({
            variant: row.props.variant,
            leading: row.props.leading,
            selected: row.props.selected,
            checked: elements(row.props.trailing).find(n => n.type === 'CheckboxMark')?.props
                .checked,
        }));
    const unticked = { variant: undefined, leading: undefined, selected: undefined };
    expect(marks()).toEqual(list().data.map(() => ({ ...unticked, checked: false })));

    rows()[0].props.onPress();
    await mockHarness.flush();
    expect(marks()[0]).toEqual({ ...unticked, checked: true });
    expect(
        marks()
            .slice(1)
            .every((mark: any) => mark.checked === false)
    ).toBe(true);
});

it('frames its own title under the notch, by the gutter its setup stack leaves out', async () => {
    await render();
    const title = elements(mockHarness.output).find(n => n.type === 'ScreenHeader');
    const band = elements(mockHarness.output).find(
        n => n.type === 'View' && [n.props.children].flat().includes(title)
    );
    const style = Object.assign({}, ...[band.props.style].flat(Infinity));
    expect(style.paddingTop).toBe(appLayout.screenPadding);
    expect(style.paddingHorizontal).toBe(appLayout.screenPadding);
});

it('stands the accounts chosen by their checkboxes on the edges, the line between them edge to edge', async () => {
    await connect();
    const list = elements(mockHarness.output).find(n => n.type === 'FlatList').props;
    const rows = list.data.map(
        (item: unknown) =>
            elements(list.renderItem({ item })).find(n => n.type === 'AccountListRow').props
    );
    expect(rows.map((row: any) => row.flush)).toEqual(list.data.map(() => 'start'));
    expect(list.ItemSeparatorComponent().props.flush).toBe(true);
});
