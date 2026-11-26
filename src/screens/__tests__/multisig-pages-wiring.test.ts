import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { key, ss58 } from '@/src/lib/__tests__/fixtures/proxy-test-kit';

/**
 * The Add Multisig pages (§7.6, §7.7, 2026-10-24), driven as a user drives them: Create
 * and Import with their one button, the end on the new account's page, that page's head, the
 * scanner page and the share page. The way in from Add account is drawn in
 * add-account-options.test.ts, the account picker in pick-accounts-screen.test.ts.
 */

let mockHarness: ReactHookHarness<any>;
let mockParams: any = {};
let mockRouteKey = 'page';
let mockRoutes: { key: string; name: string }[] = [];
const mockNavigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    push: jest.fn(),
    popTo: jest.fn(),
    dispatch: jest.fn(),
    isFocused: () => true,
    getState: () => ({ routes: mockRoutes, index: mockRoutes.length - 1 }),
    setParams: jest.fn((params: object) => {
        mockParams = { ...mockParams, ...params };
    }),
    addListener: jest.fn((_event: string, _listener: (event: any) => void) => () => undefined),
};
let mockWallet: any;
let mockVerdict = 'no-signer';
const mockCheckAgain = jest.fn();
const mockKeptHereArgs = jest.fn();
let mockKeep: any = null;
const mockKeepMultisigAccount = jest.fn(async (_input: any) => undefined);
const mockKeepPure = jest.fn(async (_input: any) => undefined);
const mockKeepSharedCall = jest.fn(async (..._args: unknown[]) => undefined);
const mockTakeSetup = jest.fn();
const mockDecode = jest.fn();
// The keyboard listeners still subscribed: one removed no longer hears the keyboard.
const mockKeyboardShown = new Set<() => void>();
const mockClipboardSet = jest.fn(async (_text: string) => true);
let mockDetails: any;
const mockUseAccountDetails = jest.fn((_walletId: string) => mockDetails);
const mockAsAccount = jest.fn((_id: string, open: () => void) => open());
let mockContext: unknown = null;
const mockScope = {
    genesisHash: `0x${'2f'.repeat(32)}`,
    persistence: 'persistent',
};

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        useState: (v: unknown) => mockHarness.useState(v),
        useRef: (v: unknown) => mockHarness.useRef(v),
        useEffect: (fn: () => void | (() => void), deps: unknown[]) =>
            mockHarness.useEffect(fn, deps),
        useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
        useCallback: (fn: () => unknown, deps: unknown[]) => mockHarness.useCallback(fn, deps),
        useContext: (context: unknown) => mockContext ?? actual.useContext(context),
    };
});
jest.mock('react-native', () => ({
    ...jest.requireActual('react-native'),
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
    TouchableOpacity: 'TouchableOpacity',
    RefreshControl: 'RefreshControl',
    StyleSheet: { create: (s: unknown) => s },
    Keyboard: {
        addListener: (event: string, listener: () => void) => {
            if (event === 'keyboardDidShow') mockKeyboardShown.add(listener);
            return { remove: () => mockKeyboardShown.delete(listener) };
        },
    },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('expo-clipboard', () => ({
    getStringAsync: async () => '',
    setStringAsync: (text: string) => mockClipboardSet(text),
}));
// Should the share page ever draw its setup as a QR code again, it shows here by name.
jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('uuid', () => ({ v4: () => 'new-multisig' }));
jest.mock('@react-navigation/native', () => ({
    CommonActions: {
        setParams: (params: unknown) => ({ type: 'SET_PARAMS', payload: { params } }),
    },
    useNavigation: () => mockNavigation,
    useRoute: () => ({ key: mockRouteKey, params: mockParams }),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({
        colors: {
            background: { primary: 'ground', tertiary: 'field' },
            text: { primary: 'ink', secondary: 'ink2', tertiary: 'muted' },
            accent: { primary: 'accent' },
        },
    }),
    spacing: { xs: 4, sm: 8, md: 12, base: 16, lg: 20, xl: 24 },
    typography: { fontSize: {}, fontFamily: {} },
    componentSizes: { touchTarget: 44 },
    textStyles: () => ({ h3: { lineHeight: 28 } }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => ({ sectionGap: 20, radius: { control: 16 } }),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: 1 }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/hooks/useProxyMarks', () => ({ useProxyMarks: () => () => null }));
jest.mock('@/src/hooks/useKeepAboveKeyboard', () => ({
    useKeepAboveKeyboard: () => ({
        fieldProps: {},
        lastRef: { current: null },
        onLastLayout: jest.fn(),
        onScrollLayout: jest.fn(),
    }),
}));
// Who signs a multisig here is pinned in multisig-kept-here-hook.test.ts: here, its verdict.
jest.mock('@/src/hooks/useMultisigKeptHere', () => ({
    useMultisigKeptHere: (input: unknown) => {
        mockKeptHereArgs(input);
        return { verdict: mockVerdict, checkAgain: mockCheckAgain };
    },
}));
// The pages read the keeping hook; the hook itself is driven on its own below.
jest.mock('@/src/hooks/useKeepMultisig', () => {
    const actual = jest.requireActual('@/src/hooks/useKeepMultisig');
    return { ...actual, useKeepMultisig: () => mockKeep ?? actual.useKeepMultisig() };
});
jest.mock('@/src/lib/account-definitions', () => ({
    ...jest.requireActual('@/src/lib/account-definitions'),
    keepMultisigAccount: (input: unknown) => mockKeepMultisigAccount(input),
    keepPureProxyAccount: (input: unknown) => mockKeepPure(input),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    keepSharedCall: (...args: unknown[]) => mockKeepSharedCall(...args),
    preimageReader: async () => () => null,
    loadScopedRecoveryPackage: async () => ({ networks: {} }),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({ getProxyFilterTable: async () => null }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
    isNetworkCacheScopeVerified: () => true,
}));
// Who may keep a share is decided by `takeMultisigSetup`, pinned in definition-rows.test.ts.
jest.mock('@/src/lib/definition-rows', () => ({
    takeMultisigSetup: (input: unknown) => mockTakeSetup(input),
    proveFullControl: jest.fn(),
}));
jest.mock('@/src/lib/taomsig', () => ({
    ...jest.requireActual('@/src/lib/taomsig'),
    decodeTaomsig: (...args: unknown[]) => mockDecode(...args),
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    isValidSubstrateAddress: (a: string) => a.length >= 47 && a.startsWith('5'),
}));

// The account page's own hooks: what it draws comes from its model.
jest.mock('@/src/hooks/useAccountDetails', () => ({
    useAccountDetails: (walletId: string) => mockUseAccountDetails(walletId),
}));
jest.mock('@/src/hooks/useAsAccount', () => ({ useAsAccount: () => mockAsAccount }));
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => jest.fn() }));
// The actions host: whether its rows are decided, and what the page handed it.
let mockActionsReady = true;
let mockActionsInput: any;
const mockOpenActions = jest.fn();
jest.mock('@/src/hooks/useAccountActionsHost', () => ({
    useAccountActionsHost: (input: unknown) => {
        mockActionsInput = input;
        return {
            ready: mockActionsReady,
            open: mockOpenActions,
            close: jest.fn(),
            follow: jest.fn(),
            actionsFor: null,
        };
    },
}));
jest.mock('@/src/hooks/useInlineRename', () => ({
    useInlineRename: () => ({ renaming: null, start: jest.fn() }),
}));
jest.mock('@/src/hooks/useAccountRoutes', () => ({
    useAccountRoutes: () => ({ routes: { status: 'none' }, retry: jest.fn() }),
}));
jest.mock('@/src/hooks/useDefaultRoute', () => ({
    useDefaultRoute: () => ({ preference: null }),
}));
jest.mock('@/src/hooks/useRouteDraft', () => ({
    useRouteLookups: () => ({
        thresholdOf: () => null,
        accountKindOf: () => null,
        walletOf: () => null,
    }),
    useRouteDraft: () => ({}),
}));
jest.mock('@/src/hooks/useRouteUse', () => ({ useRouteUse: () => jest.fn() }));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ useSigningRouteReach: () => 'key' }));
// The overview's own reads are pinned in accounts-overview-provider.test.ts.
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => ({}) }));
jest.mock('@/src/hooks/use-subtensor', () => ({ useSubtensor: () => ({}) }));
jest.mock('@/src/hooks/useValuationInputs', () => ({ useValuationInputs: () => ({}) }));
jest.mock('@/src/hooks/useMinStakeRao', () => ({ useMinStakeRao: () => null }));
jest.mock('@/src/hooks/useAppForeground', () => ({ useAppForeground: () => true }));
jest.mock('@/src/lib/wallet-snapshot-read', () => ({
    readWalletSnapshot: jest.fn(),
    walletSnapshotCache: {},
}));

// Every drawn piece is a named element: the test reads its props.
const named = (...names: string[]) => Object.fromEntries(names.map(name => [name, name]));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/AccountAddressField', () => ({
    AccountAddressField: 'AccountAddressField',
}));
jest.mock('@/src/components/QRScanner', () => ({ QRScanPage: 'QRScanPage' }));
jest.mock('@/src/components/QrTransferScanner', () => ({ QrTransferScanner: 'QrTransferScanner' }));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsRow: 'SettingsRow' }));
jest.mock('@/src/components/AccountActionsSheet', () => ({
    AccountActionsSheet: 'AccountActionsSheet',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'AccountBadge',
    accountBadgeSpeech: () => '',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({
    AccountListRow: 'AccountListRow',
    accountListMarkSize: 40,
}));
jest.mock('@/src/components/ui/CopyGlyph', () => ({
    COPY_ADDRESS_HINT: 'Copies the address',
    COPY_VALUE_HINT: 'Copies the value',
}));
jest.mock('@/src/components/ui/ItemHead', () => ({ ItemHead: 'ItemHead', FactRow: 'FactRow' }));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'SubstrateIdenticon',
}));
for (const [path, name] of [
    ['AddressCard', 'AddressCard'],
    ['AppButton', 'AppButton'],
    ['AppTextInput', 'AppTextInput'],
    ['CurrencyToggleButton', 'CurrencyToggleButton'],
    ['Divider', 'Divider'],
    ['EntryActions', 'EntryActions'],
    ['FieldLabel', 'FieldLabel'],
    ['GroupTitle', 'GroupTitle'],
    ['HeaderIconButton', 'HeaderIconButton'],
    ['HelpHint', 'HelpHint'],
    ['InlineNotice', 'InlineNotice'],
    ['LoadingState', 'LoadingState'],
    ['NumberStepper', 'NumberStepper'],
    ['PageMessage', 'PageMessage'],
    ['PasswordField', 'PasswordField'],
    ['RawBytes', 'RawBytes'],
    ['ScreenFooter', 'ScreenFooter'],
    ['ScreenHeader', 'ScreenHeader'],
    // The app's segments of tabs, named so a row of them drawn on a page shows.
    ['SegmentedControl', 'SegmentedControl'],
    ['InlineSegmented', 'InlineSegmented'],
    ['FilterChips', 'FilterChips'],
]) {
    jest.doMock(`@/src/components/ui/${path}`, () => named(name));
}
for (const name of [
    'AccountDefaultRoute',
    'AccountDetailsSheet',
    'AccountSection',
    'AccountPending',
    'AccountPureIntents',
    'PureIntentSheet',
    'RealPaysFeesRows',
    'RetryLine',
]) {
    jest.doMock(`@/src/components/account-details/${name}`, () => named(name));
}
jest.mock('@/src/components/proxy/RouteChooserSheet', () => ({
    RouteChooserSheet: 'RouteChooserSheet',
}));

const { MultisigCreateScreen } = require('../MultisigCreateScreen');
const { MultisigImportScreen } = require('../MultisigImportScreen');
const { MultisigShareScreen } = require('../MultisigShareScreen');
const { AccountDetailsScreen } = require('../AccountDetailsScreen');
const { AccountHead } = require('@/src/components/account-details/AccountHead');
const { MULTISIG_ALREADY_HERE, useKeepMultisig } = require('@/src/hooks/useKeepMultisig');
const { useAccountHoldings } = require('@/src/contexts/AccountsOverviewContext');
const { TAOMSIG_PREFIX, TAOMSIG_MIN_PASSPHRASE } = require('@/src/lib/taomsig');
const { deriveMultisigAddress } = require('@/src/lib/wallet-recovery');

const ALICE = ss58(key('multisig pages alice'));
const BOB = ss58(key('multisig pages bob'));
const CAROL = ss58(key('multisig pages carol'));
const PURE = ss58(key('multisig pages pure'));
const alice = () => ({ id: 'alice', address: ALICE, label: 'Alice', source: 'created' });
const bob = () => ({ id: 'bob', address: BOB, label: 'Bob', source: 'created' });

/** Every element under the root, inside props that hold elements too (`trailing`, `status`). */
function walk(root: any): any[] {
    if (!root || typeof root !== 'object') return [];
    if (Array.isArray(root)) return root.flatMap(walk);
    if (!('props' in root)) return [];
    const inner = Object.entries(root.props ?? {})
        .filter(([name]) => name !== 'style')
        .flatMap(([, value]) => walk(value));
    return [root, ...inner];
}
const all = () => walk(mockHarness.output);
const byType = (type: unknown) => all().filter(node => node.type === type);
const byTestID = (testID: string) => all().find(node => node.props?.testID === testID)?.props;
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
    mockParams = {};
    mockRouteKey = 'page';
    mockRoutes = [];
    mockKeep = null;
    mockVerdict = 'no-signer';
    mockKeyboardShown.clear();
    mockContext = null;
    mockActionsReady = true;
    mockWallet = {
        wallets: [alice(), bob()],
        walletsDurable: [],
        labelsOnDevice: ['Alice', 'Bob'],
        activeWallet: alice(),
        reloadWallets: jest.fn(async () => undefined),
        isConnected: false,
        isHydrated: true,
        puresKnown: true,
    };
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the Add Multisig pages (§7.6, §7.7, 2026-10-24)', () => {
    it('pins each page’s button under its content, above the keyboard, with no tabs on top', () => {
        for (const [page, footer] of [
            [MultisigCreateScreen, 'multisig-create-footer'],
            [MultisigImportScreen, 'multisig-import-footer'],
        ] as const) {
            mockHarness.unmount();
            mockHarness = new ReactHookHarness();
            mockHarness.render(page);
            const [avoiding] = byType('KeyboardAvoidingView');
            expect(avoiding.props.behavior).toBe('padding');
            const children = [avoiding.props.children].flat().filter(Boolean);
            expect(children.map((child: any) => child.type)).toEqual([
                'ScrollView',
                'ScreenFooter',
            ]);
            expect(children[1].props.testID).toBe(footer);
            // Nothing over the form but its header: no segment of tabs.
            expect(
                all()
                    .map(node => node.type)
                    .filter(type =>
                        ['SegmentedControl', 'InlineSegmented', 'FilterChips'].includes(type)
                    )
            ).toEqual([]);
            expect(byType('ScreenHeader')).toHaveLength(1);
        }
    });

    describe('Create Multisig', () => {
        const keepNew = jest.fn(async (_input: unknown) => undefined);
        let kept: string[];
        beforeEach(() => {
            kept = [];
            mockKeep = {
                isKept: (address: string) => kept.includes(address),
                keepNew,
                keepExtras: jest.fn(),
            };
            mockHarness.render(MultisigCreateScreen);
        });
        const field = () => byType('AccountAddressField')[0].props;
        const button = () => byTestID('multisig-create');
        const addBoth = () => {
            field().onAdd(ALICE);
            mockHarness.render();
            field().onAdd(CAROL);
            mockHarness.render();
        };

        it('keeps Add multisig shown and enabled only once a signatory signs here', () => {
            mockVerdict = 'by-itself';
            mockHarness.render();
            // One signatory makes no multisig: nothing to add yet.
            field().onAdd(ALICE);
            mockHarness.render();
            expect(button().disabled).toBe(true);
            field().onAdd(CAROL);
            mockHarness.render();
            const derived = deriveMultisigAddress([ALICE, CAROL], 2);
            // Who signs it here is asked of the address the definition derives.
            expect(mockKeptHereArgs).toHaveBeenLastCalledWith(
                expect.objectContaining({ address: derived, signatories: [ALICE, CAROL] })
            );
            const face = (verdict: string) => {
                mockVerdict = verdict;
                mockHarness.render();
                return { label: button().label, disabled: button().disabled };
            };
            expect(face('by-itself')).toEqual({ label: 'Add multisig', disabled: false });
            expect(face('kept')).toEqual({ label: 'Add multisig', disabled: false });
            expect(face('refused')).toEqual({ label: 'Add multisig', disabled: true });
            expect(face('no-signer')).toEqual({ label: 'Add multisig', disabled: true });
            expect(face('checking')).toEqual({ label: 'Checking…', disabled: true });
            // A route not read offers to check again, and adds nothing.
            expect(face('unread')).toEqual({ label: 'Check again', disabled: false });
            button().onPress();
            expect(mockCheckAgain).toHaveBeenCalledTimes(1);
            expect(keepNew).not.toHaveBeenCalled();
            face('kept');
            button().onPress();
            expect(keepNew).toHaveBeenCalledWith({
                signatories: [ALICE, CAROL],
                threshold: 2,
                label: '',
                source: 'local',
            });
        });

        it('says a multisig already in the wallet in the button’s place', () => {
            mockVerdict = 'by-itself';
            kept = [deriveMultisigAddress([ALICE, CAROL], 2)];
            addBoth();
            expect(button()).toBeUndefined();
            const notice = byTestID('multisig-create-kept');
            expect(notice.text).toBe(MULTISIG_ALREADY_HERE);
            // Nothing is asked of a multisig already kept.
            expect(mockKeptHereArgs).toHaveBeenLastCalledWith(
                expect.objectContaining({ enabled: false })
            );
        });

        it('picks the wallet’s signatories on a page of their own, the listed ones left out', () => {
            field().onAdd(ALICE);
            mockHarness.render();
            field().onPickAccounts();
            expect(mockNavigation.navigate).toHaveBeenCalledWith('PickAccounts', {
                purpose: 'signatories',
                title: 'Add signatories',
                exclude: [ALICE],
            });
        });

        // Create Multisig warns of a lone signatory exactly when the threshold it will create
        // with is one approval — the threshold shown, which the signatories' count caps.
        describe('the lone signatory warning', () => {
            const LONE = 'Any one signatory can move its funds alone.';
            const stepper = () => byType('NumberStepper')[0]?.props;
            const warnsLone = () => byType('InlineNotice').some(node => node.props.text === LONE);
            const created = () => byType('AddressCard')[0]?.props.address;
            const add = async (address: string) => {
                field().onAdd(address);
                await mockHarness.flush();
            };
            const setThreshold = async (value: number) => {
                stepper().onChange(value);
                await mockHarness.flush();
            };
            beforeEach(() => {
                mockVerdict = 'by-itself';
                mockHarness.render();
            });

            it('warns exactly at one approval, and not at two or more', async () => {
                await add(ALICE);
                await add(BOB);
                await add(CAROL);
                expect(stepper().value).toBe(2);
                expect(warnsLone()).toBe(false);
                await setThreshold(1);
                expect(warnsLone()).toBe(true);
                expect(created()).toBe(deriveMultisigAddress([ALICE, BOB, CAROL], 1));
                await setThreshold(3);
                expect(warnsLone()).toBe(false);
            });

            it('judges the threshold shown, which the signatories left cap', async () => {
                await add(ALICE);
                await add(BOB);
                await add(CAROL);
                await setThreshold(3);
                byTestID(`multisig-remove-${CAROL}`).onPress();
                await mockHarness.flush();
                expect(stepper().value).toBe(2);
                expect(created()).toBe(deriveMultisigAddress([ALICE, BOB], 2));
                expect(warnsLone()).toBe(false);
                await setThreshold(1);
                expect(warnsLone()).toBe(true);
            });

            it('warns of nothing with one signatory left over a stored threshold of more, and creates with the threshold shown once a second is back', async () => {
                mockKeptHereArgs.mockClear();
                await add(ALICE);
                await add(BOB);
                await add(CAROL);
                await setThreshold(3);
                byTestID(`multisig-remove-${BOB}`).onPress();
                await mockHarness.flush();
                byTestID(`multisig-remove-${CAROL}`).onPress();
                await mockHarness.flush();
                // One signatory makes no multisig: no threshold to judge, so no warning either,
                // though the one shown is one approval.
                expect(stepper()).toBeUndefined();
                expect(warnsLone()).toBe(false);
                expect(created()).toBeUndefined();
                // A second one back: the stored three is capped to the two now listed.
                await add(BOB);
                expect(stepper()).toMatchObject({ value: 2, max: 2 });
                expect(warnsLone()).toBe(false);
                expect(created()).toBe(deriveMultisigAddress([ALICE, BOB], 2));
                expect(mockKeptHereArgs).toHaveBeenLastCalledWith(
                    expect.objectContaining({ threshold: 2 })
                );
                byTestID('multisig-create').onPress();
                await mockHarness.flush();
                expect(keepNew).toHaveBeenLastCalledWith({
                    signatories: [ALICE, BOB],
                    threshold: 2,
                    label: '',
                    source: 'local',
                });
            });
        });
    });

    describe('Import Multisig Setup', () => {
        const SHARE = `${TAOMSIG_PREFIX}${PURE}:sealed`;
        const opened = { status: 'ok', address: PURE, signatories: [ALICE, CAROL], threshold: 2 };
        let keep: { isKept: jest.Mock; keepNew: jest.Mock; keepExtras: jest.Mock };
        beforeEach(() => {
            keep = {
                isKept: jest.fn(() => false),
                keepNew: jest.fn(async () => undefined),
                keepExtras: jest.fn(async () => true),
            };
            mockKeep = keep;
            mockDecode.mockResolvedValue({ address: PURE });
            mockTakeSetup.mockResolvedValue({ taken: opened });
            mockHarness.render(MultisigImportScreen);
        });
        const share = () => byTestID('multisig-share');
        const passphrase = () => byTestID('multisig-passphrase');
        const button = () => byTestID('multisig-import');
        const fill = (text: string, words: string) => {
            share().onChangeText(text);
            mockHarness.render();
            passphrase().onChangeText(words);
            mockHarness.render();
        };

        it('imports in one step, once the input reads as a share and a passphrase that could seal it', async () => {
            // The scheme and version this build reads, from the codec itself.
            expect(share().placeholder).toBe(
                `Paste the ${TAOMSIG_PREFIX}... string shared by a co-signer.`
            );
            expect(button()).toMatchObject({ label: 'Import multisig', disabled: true });
            fill('not a share', 'x'.repeat(TAOMSIG_MIN_PASSPHRASE));
            expect(button().disabled).toBe(true);
            fill(SHARE, 'x'.repeat(TAOMSIG_MIN_PASSPHRASE - 1));
            expect(button().disabled).toBe(true);
            fill(SHARE, 'x'.repeat(TAOMSIG_MIN_PASSPHRASE));
            expect(button().disabled).toBe(false);
            let release!: () => void;
            mockDecode.mockReturnValue(
                new Promise(resolve => {
                    release = () => resolve({ address: PURE });
                })
            );
            button().onPress();
            mockHarness.render();
            // Neither field changes while it is opened.
            expect(button()).toMatchObject({ label: 'Importing…', disabled: true });
            expect(share().editable).toBe(false);
            expect(passphrase().editable).toBe(false);
            release();
            await mockHarness.flush();
            expect(mockDecode).toHaveBeenCalledWith(SHARE, 'x'.repeat(TAOMSIG_MIN_PASSPHRASE));
            expect(keep.keepNew).toHaveBeenCalledWith(
                expect.objectContaining({
                    signatories: [ALICE, CAROL],
                    threshold: 2,
                    source: 'taomsig',
                })
            );
        });

        it('says what the setup decision refuses, and keeps nothing', async () => {
            mockTakeSetup.mockResolvedValue({ refused: 'None of its signatories signs here.' });
            fill(SHARE, 'x'.repeat(TAOMSIG_MIN_PASSPHRASE));
            button().onPress();
            await mockHarness.flush();
            expect(byType('InlineNotice').map(node => node.props.text)).toContain(
                'None of its signatories signs here.'
            );
            expect(keep.keepNew).not.toHaveBeenCalled();
            expect(keep.keepExtras).not.toHaveBeenCalled();
        });

        it('says a share of a multisig here that brings nothing new in the button’s place', async () => {
            keep.isKept.mockReturnValue(true);
            keep.keepExtras.mockResolvedValue(false);
            fill(SHARE, 'x'.repeat(TAOMSIG_MIN_PASSPHRASE));
            button().onPress();
            await mockHarness.flush();
            expect(keep.keepExtras).toHaveBeenCalledWith(opened, mockScope.genesisHash);
            expect(keep.keepNew).not.toHaveBeenCalled();
            expect(button()).toBeUndefined();
            expect(byTestID('multisig-import-kept').text).toBe(MULTISIG_ALREADY_HERE);
            // An edit brings the button back.
            passphrase().onChangeText('y'.repeat(TAOMSIG_MIN_PASSPHRASE));
            mockHarness.render();
            expect(button()).toMatchObject({ label: 'Import multisig', disabled: false });
        });

        it('keeps the button where the share brought something new', async () => {
            keep.isKept.mockReturnValue(true);
            fill(SHARE, 'x'.repeat(TAOMSIG_MIN_PASSPHRASE));
            button().onPress();
            await mockHarness.flush();
            expect(keep.keepExtras).toHaveBeenCalledTimes(1);
            expect(byTestID('multisig-import-kept')).toBeUndefined();
            expect(button()).toBeDefined();
        });
    });

    describe('keeping a multisig', () => {
        let api: any;
        const probe = () => {
            api = useKeepMultisig();
            return null;
        };

        it('ends on the new account’s page over the wallet', async () => {
            mockHarness.render(probe);
            await api.keepNew({
                signatories: [ALICE, CAROL],
                threshold: 2,
                label: 'Team',
                source: 'local',
            });
            expect(mockKeepMultisigAccount).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'new-multisig', label: 'Team', threshold: 2 })
            );
            const order = mockNavigation.popTo.mock.invocationCallOrder[0];
            expect(mockNavigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
            expect(mockNavigation.navigate).toHaveBeenCalledWith('AccountDetails', {
                walletId: 'new-multisig',
            });
            // Back from the account's page is the wallet: the wallet first, the page over it.
            expect(order).toBeLessThan(mockNavigation.navigate.mock.invocationCallOrder[0]);
        });

        const share = (linkedPures: object[], callData: Record<string, string> = {}) => ({
            status: 'ok',
            address: deriveMultisigAddress([ALICE, CAROL], 2),
            signatories: [ALICE, CAROL],
            threshold: 2,
            linkedPures,
            callData,
            announcementCallData: {},
        });
        const pure = {
            address: PURE,
            meta: { spawner: ALICE, proxyType: 'Any', index: 0, height: 1, extIndex: 1 },
        };

        it('takes a linked pure whose address is only watched here, not one kept', async () => {
            // Watched: the pure is not kept yet, and the share brings it.
            mockWallet.wallets = [
                alice(),
                { id: 'watched', address: PURE, label: 'Pure', source: 'viewonly' },
            ];
            mockHarness.render(probe);
            expect(await api.keepExtras(share([pure]), mockScope.genesisHash)).toBe(true);
            expect(mockKeepPure).toHaveBeenCalledTimes(1);
            // An account of its own already stands at the address: nothing new.
            mockKeepPure.mockClear();
            mockWallet.wallets = [
                alice(),
                { id: 'own', address: PURE, label: 'Pure', source: 'created' },
            ];
            mockHarness.render();
            expect(await api.keepExtras(share([pure]), mockScope.genesisHash)).toBe(false);
            expect(mockKeepPure).not.toHaveBeenCalled();
        });

        it('says a share that brings something none of which could be kept', async () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
            mockKeepPure.mockRejectedValue(new Error('refused'));
            mockKeepSharedCall.mockRejectedValue(new Error('refused'));
            mockHarness.render(probe);
            await expect(
                api.keepExtras(share([pure], { '0x01': '0x00' }), mockScope.genesisHash)
            ).rejects.toThrow('Nothing new in the setup could be added here.');
            expect(mockWallet.reloadWallets).not.toHaveBeenCalled();
            mockKeepPure.mockImplementation(async () => undefined);
            mockKeepSharedCall.mockImplementation(async () => undefined);
            warn.mockRestore();
        });
    });

    describe('the account page', () => {
        const ACCOUNT = deriveMultisigAddress([ALICE, CAROL], 2);
        const multisigRow = () => ({
            id: 'ms',
            address: ACCOUNT,
            label: 'Team',
            source: 'viewonly',
            signer: { v: 1, kind: 'multisig', signatories: [ALICE, CAROL], threshold: 2 },
        });
        const model = () => ({
            head: { caption: null, warnings: [] },
            facts: [
                { role: 'Address', value: ACCOUNT, copy: ACCOUNT },
                { role: 'Threshold', value: '2 of 2 signatories' },
            ],
            sections: [{ id: 'proxy-delegates' }],
            pureIntents: [],
            realPaysFees: [{ delegate: BOB, on: false }],
            defaultRoute: null,
            sheet: { technical: [] },
        });
        beforeEach(() => {
            mockParams = { walletId: 'ms' };
            mockUseAccountDetails.mockImplementation((_walletId: string) => mockDetails);
            mockWallet.wallets = [alice(), multisigRow()];
            mockDetails = {
                wallet: multisigRow(),
                model: model(),
                ready: true,
                labelOf: (a: string) => a,
                currency: { toggle: null },
                retry: { proxies: jest.fn(), pending: jest.fn(), holdings: jest.fn() },
                waiting: [],
                recovery: { pkg: undefined, failed: true },
                pendingViews: new Map(),
                proxyState: null,
                holdingsFailed: false,
                pulling: false,
                pull: jest.fn(),
            };
            mockHarness.render(AccountDetailsScreen);
        });

        it('opens its actions only once its rows are decided, from its one recovery read', () => {
            const more = () => byTestID('account-details-actions');
            // The page's read of the package is the one its actions host decides rows from.
            expect(mockActionsInput.recovery).toBe(mockDetails.recovery);
            expect(more().disabled).toBe(false);
            more().onPress();
            expect(mockOpenActions).toHaveBeenCalledWith('ms');
            // The host has not decided its rows yet: the slot stays, inactive.
            mockActionsReady = false;
            mockHarness.render();
            expect(more().disabled).toBe(true);
            mockActionsReady = true;
            // The page's own figures not read yet: inactive too.
            mockDetails = { ...mockDetails, ready: false };
            mockHarness.render();
            expect(more().disabled).toBe(true);
        });

        it('shows the account page’s badge in its head and its rows from the account', () => {
            // The model itself, run on the account the page asks it for: what the head draws is
            // that account's, whichever account is active.
            const { accountDetails } = jest.requireActual('@/src/lib/account-details');
            const { truncateAddress } = jest.requireActual('@/src/lib/address-format');
            const detailsOf = (wallet: any) => ({
                ...mockDetails,
                wallet,
                model: accountDetails({
                    wallet,
                    wallets: mockWallet.wallets,
                    routedSigning: true,
                    networkName: null,
                    holdings: null,
                    money: { taoUsdRate: null, isUsd: false, fiat: null },
                    proxies: { state: 'loading' },
                    storedRelations: [],
                    intents: [],
                    intentsChecked: new Set(),
                    coldkey: 'loading',
                    delegateReach: () => null,
                    signsAtOnce: () => false,
                    preference: null,
                    removed: null,
                    relationsOf: new Map(),
                    expectedViews: new Set(),
                    pendingFailed: false,
                    creationPoint: null,
                    sites: null,
                    labelOf: (address: string) => address,
                }),
            });
            const byId: Record<string, unknown> = {
                ms: detailsOf(multisigRow()),
                alice: detailsOf(alice()),
            };
            mockUseAccountDetails.mockImplementation((walletId: string) => byId[walletId]);
            /** The head the page draws, drawn in turn: its badge's account and its fact rows. */
            const headFor = (walletId: string) => {
                mockParams = { walletId };
                mockHarness.unmount();
                mockHarness = new ReactHookHarness();
                mockHarness.render(AccountDetailsScreen);
                const [head] = byType(AccountHead);
                // Its kind is the badge the head draws for that very account, not a row of its own.
                expect(all().filter(node => node.props?.title === 'Kind')).toEqual([]);
                mockHarness.render(() => AccountHead(head.props));
                return {
                    badge: byType('AccountBadge').map(node => node.props.wallet.id),
                    facts: byType('FactRow').map(node => [node.props.role, node.props.value]),
                };
            };
            // The page opened for the multisig, while Alice is the active account.
            expect(headFor('ms')).toEqual({
                badge: ['ms'],
                facts: [
                    ['Address', truncateAddress(ACCOUNT)],
                    ['Threshold', '2 of 2 signatories'],
                ],
            });
            // The same page opened for Alice: her rows, no threshold.
            expect(headFor('alice')).toEqual({
                badge: ['alice'],
                facts: [['Address', truncateAddress(ALICE)]],
            });
        });

        it('changes who pays fees on the page’s own account, never the active one', () => {
            const [fees] = byType('RealPaysFeesRows');
            fees.props.onChange(BOB, true);
            // Made the active account first, then the operation opens for it by id.
            expect(mockAsAccount).toHaveBeenCalledWith('ms', expect.any(Function));
            expect(mockNavigation.navigate).toHaveBeenCalledWith('AccountOperation', {
                op: 'fee-consent',
                delegate: BOB,
                on: true,
                walletId: 'ms',
            });
        });

        it('reads its own account only, while the page asks', () => {
            const release = jest.fn();
            const want = jest.fn((_address: string) => release);
            const acquire = jest.fn();
            // The demand and the overview the provider hands down, as one value for both.
            mockContext = {
                want,
                acquire,
                release: jest.fn(),
                rowOf: () => null,
                retry: jest.fn(),
            };
            mockHarness.unmount();
            mockHarness = new ReactHookHarness();
            mockHarness.render(() => useAccountHoldings(ACCOUNT));
            expect(want.mock.calls).toEqual([[ACCOUNT]]);
            // Not the whole overview.
            expect(acquire).not.toHaveBeenCalled();
            mockHarness.unmount();
            expect(release).toHaveBeenCalledTimes(1);
        });
    });

    describe('the scanner page', () => {
        const SETUP = `${TAOMSIG_PREFIX}${PURE}:sealed`;
        const message = (setup: string) =>
            JSON.stringify({ format: 'taoapp-multisig-setup', version: 1, setup });
        beforeEach(() => {
            mockKeep = { isKept: () => false, keepNew: jest.fn(), keepExtras: jest.fn() };
            mockHarness.render(MultisigImportScreen);
            byType('EntryActions')[0].props.onScan();
            mockHarness.render();
        });

        it('scans a setup on a page of its own: its title, the way out, and where the codes are', () => {
            expect(byType('ScreenHeader')[0].props.title).toBe('Scan multisig setup');
            expect(byType('QrTransferScanner')[0].props.subject).toBe('multisig-setup');
            expect(byType('Text').map(textOf)).toContain(
                'Scan the QR codes in the TAOApp extension.'
            );
            expect(byType('HelpHint')[0].props.topic).toBe('multisig-scan');
            const close = byType('HeaderIconButton')[0].props;
            expect(close.icon).toBe('close');
            close.onPress();
            mockHarness.render();
            expect(byTestID('multisig-share')).toBeDefined();
        });

        it('brings a scanned setup back at the page’s end, the passphrase focused until the keyboard is up', () => {
            byType('QrTransferScanner')[0].props.onComplete(message(SETUP));
            mockHarness.render();
            expect(byTestID('multisig-share').value).toBe(SETUP);
            expect(byTestID('multisig-passphrase').autoFocus).toBe(true);
            const [scroll] = byType('ScrollView');
            const scrollToEnd = jest.fn();
            scroll.props.ref.current = { scrollToEnd };
            scroll.props.onContentSizeChange();
            expect(scrollToEnd).toHaveBeenCalledWith({ animated: true });
            // The keyboard the focused field opened is up.
            expect(mockKeyboardShown.size).toBe(1);
            mockKeyboardShown.forEach(listener => listener());
            mockHarness.render();
            expect(scrollToEnd).toHaveBeenCalledTimes(2);
            expect(byTestID('multisig-passphrase').autoFocus).toBe(false);
            // Laid out again later, the page no longer jumps to its end.
            byType('ScrollView')[0].props.onContentSizeChange();
            expect(scrollToEnd).toHaveBeenCalledTimes(2);
        });

        it('says a series of another kind, never putting it in the field', () => {
            byType('QrTransferScanner')[0].props.onComplete(
                JSON.stringify({ format: 'taoapp-accounts', version: 1 })
            );
            mockHarness.render();
            expect(byTestID('multisig-share').value).toBe('');
            expect(byType('InlineNotice').map(node => node.props.text)).toContain(
                'These QR codes are not a multisig setup.'
            );
        });

        it.each([
            ['Import', MultisigImportScreen, () => byType('EntryActions')[0].props.onScan()],
            ['Create', MultisigCreateScreen, () => byType('AccountAddressField')[0].props.onScan()],
        ])('closes the scanner, not the page, on back: %s', (_name, page, openScanner) => {
            mockHarness.unmount();
            mockHarness = new ReactHookHarness();
            mockNavigation.addListener.mockClear();
            mockHarness.render(page);
            expect(mockNavigation.addListener).not.toHaveBeenCalled();
            openScanner();
            mockHarness.render();
            const [event, listener] = mockNavigation.addListener.mock.calls.at(-1)!;
            expect(event).toBe('beforeRemove');
            const preventDefault = jest.fn();
            listener({ preventDefault });
            mockHarness.render();
            expect(preventDefault).toHaveBeenCalledTimes(1);
            expect(byTypeIn(page)).toBe(true);
        });
    });

    it('shares the setup from the phone as text only', async () => {
        const ACCOUNT = deriveMultisigAddress([ALICE, CAROL], 2);
        mockParams = { address: ACCOUNT };
        mockWallet.wallets = [
            {
                id: 'ms',
                address: ACCOUNT,
                label: 'Team',
                source: 'viewonly',
                signer: { v: 1, kind: 'multisig', signatories: [ALICE, CAROL], threshold: 2 },
            },
        ];
        const encode = jest
            .spyOn(jest.requireMock('@/src/lib/taomsig'), 'encodeTaomsig')
            .mockResolvedValue(`${TAOMSIG_PREFIX}${ACCOUNT}:sealed`);
        mockHarness.render(MultisigShareScreen);
        byTestID('multisig-share-passphrase').onChangeText('x'.repeat(TAOMSIG_MIN_PASSPHRASE));
        mockHarness.render();
        byTestID('multisig-share-make').onPress();
        await mockHarness.flush();
        expect(byTestID('multisig-share-text').hex).toBe(`${TAOMSIG_PREFIX}${ACCOUNT}:sealed`);
        expect(byType('QRCode')).toEqual([]);
        await byTestID('multisig-share-copy').onPress();
        expect(mockClipboardSet).toHaveBeenCalledWith(`${TAOMSIG_PREFIX}${ACCOUNT}:sealed`);
        encode.mockRestore();
    });
});

/** The form is back in view: its field is drawn, not the scanner. */
function byTypeIn(page: unknown): boolean {
    return page === MultisigImportScreen
        ? byTestID('multisig-share') !== undefined
        : byTestID('multisig-signatory') !== undefined;
}
