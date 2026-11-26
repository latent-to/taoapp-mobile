/**
 * The restore screen, drawn from a pasted backup to its accounts and through a run: the action
 * with the count stays pinned under the scrolling list, the accounts that cannot come in wait
 * behind a closed section, a run that loses accounts keeps the screen and the open backup so a
 * retry costs neither the file nor the password — unless the backup was dropped meanwhile — and
 * the file step offers the extension's codes to someone without a file. An entry whose secret
 * does not reproduce the address the file recorded is refused and named, never added; the
 * password is typed into the field that can reveal it, never a masked input of the screen's own.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { BackupAccountChoice } from '@/src/lib/wallet-backup';
import type { StoredWallet } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
const mockNavigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    canGoBack: () => true,
    getParent: () => undefined,
};
let mockWalletsHere: StoredWallet[] = [];
const mockCompleteSetup = jest.fn();
const mockShowToast = jest.fn();
const mockDecrypt = jest.fn();
const mockImportInAppWallet = jest.fn();
const mockKeepBackupRelations = jest.fn();
const mockAppStateListeners: ((state: string) => void)[] = [];
/** Each phrase derives the address its row recorded, unless a test says otherwise. */
const derivedFromRow = async (secret: string, _cryptoType: string) => ({
    address: `5Addr${secret.replace('phrase-', '')}`,
});
const mockDerive = jest.fn(derivedFromRow);

const mockColors = {
    background: { primary: 'bg-1', secondary: 'bg-2', tertiary: 'bg-3' },
    text: { primary: 'ink-1', secondary: 'ink-2', tertiary: 'ink-3' },
    accent: { primary: 'accent' },
    status: { error: 'error' },
};
/** Corners the mode layout hands out, told apart from the raw tokens by their spelling. */
const mockLayout = {
    radius: { card: 'layout-card', sheet: 'layout-sheet', control: 'layout-control', pill: 'pill' },
    sectionGap: 20,
    screenPadding: 12,
};

let mockChoices: BackupAccountChoice[] = [];
const mockEmptyPackage = () =>
    jest.requireActual('@/src/lib/wallet-recovery').emptyRecoveryPackage();
/** The package saved on the phone, read when the backup opens and again after the keep. */
let mockStoredPackage: () => unknown = mockEmptyPackage;
/** The package the opened file carries (`recoveryFromBackup`). */
let mockFilePackage: () => unknown = mockEmptyPackage;
const mockAddViewOnlyWallet = jest.fn();
const mockRestoreLedgerWallet = jest.fn();

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    const hooks = {
        useState: (value: unknown) => mockHarness.useState(value),
        useRef: (value: unknown) => mockHarness.useRef(value),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
    return { ...actual, ...hooks, __esModule: true, default: { ...actual, ...hooks } };
});
jest.mock('react-native', () => ({
    ActivityIndicator: 'Spinner',
    AppState: {
        addEventListener: (_event: string, listener: (state: string) => void) => {
            mockAppStateListeners.push(listener);
            return { remove: () => undefined };
        },
    },
    KeyboardAvoidingView: 'Keyboard',
    Platform: { OS: 'ios' },
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('expo-haptics', () => ({
    notificationAsync: async () => undefined,
    NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'Footer' }));
jest.mock('@/src/components/ui/AppButton', () => ({
    AppButton: 'AppButton',
    variantColors: () => ({ background: 'danger', ink: 'danger-ink' }),
}));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'SettingsRow',
    SettingsSection: 'SettingsSection',
}));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/PasswordField', () => ({ PasswordField: 'PasswordField' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'AccountBadge' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'AccountListRow' }));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'CheckboxMark' }));
jest.mock('@/src/components/ui/SelectionLine', () => ({ SelectionLine: 'SelectionLine' }));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({
    useKeyboardDone: () => ({ inputAccessoryViewID: undefined, doneBar: null }),
}));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/ChoiceField', () => ({ ChoiceField: 'ChoiceField' }));
jest.mock('@/src/components/QrTransferScanner', () => ({ QrTransferScanner: 'Scanner' }));
jest.mock('@/src/components/TransferCodeField', () => ({ TransferCodeField: 'CodeField' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useWalletSetupCompletion', () => ({
    useWalletSetupCompletion: () => mockCompleteSetup,
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => mockLayout }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        walletsDurable: mockWalletsHere,
        wallets: mockWalletsHere,
        importInAppWallet: mockImportInAppWallet,
        addViewOnlyWallet: mockAddViewOnlyWallet,
        restoreLedgerWallet: mockRestoreLedgerWallet,
        reloadWallets: jest.fn(),
    }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ capabilities: {} }) }));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({ state: { status: 'disabled' } }),
}));
jest.mock('@/src/lib/wallet-backup', () => ({
    WalletBackupError: class extends Error {},
    parseWalletBackupJson: () => ({
        createdAt: '2026-11-01T00:00:00.000Z',
        accountCount: mockChoices.length,
        hint: null,
    }),
    isAccountTransfer: () => false,
    decryptWalletBackup: (...args: unknown[]) => mockDecrypt(...args),
    listBackupAccounts: () => mockChoices,
    keptAccountCount: () => 0,
    recoveryFromBackup: () => mockFilePackage(),
    relationsFromBackup: () => ({}),
    keepBackupRelations: () => mockKeepBackupRelations(),
    getBackupAccountSecret: (_vault: unknown, id: string) => ({
        secret: `phrase-${id}`,
        cryptoType: 'sr25519',
    }),
    getBackupLedgerAccount: () => null,
}));
jest.mock('@/src/lib/in-app-wallet', () => ({
    deriveAddressFromSecret: (secret: string, cryptoType: string) => mockDerive(secret, cryptoType),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    keepInRecoveryPackage: jest.fn(),
    loadRecoveryPackage: jest.fn(async () => mockStoredPackage()),
    RecoveryPackageFullError: class extends Error {},
}));
jest.mock('@/src/lib/route-preferences', () => ({ mergeRoutePreferences: async () => undefined }));
jest.mock('@/src/hooks/useDefinitionRows', () => ({ listDefinitionRowsHere: async () => [] }));
jest.mock('@/src/lib/routed-signing', () => ({ proveRoutes: jest.fn() }));
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: jest.fn() }));
jest.mock('@/src/lib/multisig-signatories', () => ({ signsInWallet: () => false }));
jest.mock('@/src/lib/wallet-store', () => ({
    attachSignerToWatched: jest.fn(),
    getWallets: async () => [],
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: jest.fn(),
    writeRefusalOf: () => null,
}));
jest.mock('@/src/backendless/features', () => ({ offers: () => false }));
jest.mock('@/src/lib/sentry-utils', () => ({ captureError: jest.fn() }));
jest.mock('@/src/lib/preference-store', () => ({ usePreference: () => [] }));
jest.mock('@/src/lib/dev-accounts', () => ({
    devAccountAddress: jest.fn(),
    enabledDevAccountsStore: { getCached: () => [], set: async () => true },
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({ forgetDevAccountsRecords: jest.fn() }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: mockColors }),
    alpha: { tint: '1a' },
    borderRadius: { sm: 4, base: 8, md: 12, lg: 16, xl: 20, full: 9999 },
    componentSizes: { touchTarget: 44, textArea: { backup: 120 } },
    spacing: { xxs: 2, xs: 4, sm: 8, md: 12, base: 16, lg: 20, xl: 24 },
    textStyles: () => ({ body: {}, caption: {} }),
    typography: { fontFamily: { medium: 'medium', semiBold: 'semi-bold' } },
}));

const { RestoreBackupScreen } =
    require('../onboarding/RestoreBackupScreen') as typeof import('../onboarding/RestoreBackupScreen');

const choice = (
    id: string,
    label: string,
    blockedReason: string | null = null,
    overrides: Partial<BackupAccountChoice> = {}
): BackupAccountChoice => ({
    id,
    label,
    address: `5Addr${id}`,
    kind: 'software',
    importable: blockedReason === null,
    blockedReason,
    note: null,
    name: label,
    ...overrides,
});
const here = (id: string): StoredWallet => ({
    id: `here-${id}`,
    label: `Here ${id}`,
    source: 'created',
    address: `5Addr${id}`,
    createdAt: '2026-08-01T00:00:00.000Z',
});

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const textOf = (node: any): string =>
    [node, ...walk(node.props?.children)]
        .flatMap(item =>
            [item.props?.children]
                .flat()
                .filter((child: unknown) => typeof child === 'string' || typeof child === 'number')
        )
        .join('');
const byText = (text: string) =>
    nodes().find(node => node.type === 'Touch' && textOf(node) === text);
const byLabel = (label: string) => nodes().find(node => node.props?.accessibilityLabel === label);
const footer = () => nodes().find(node => node.type === 'Footer');
const scroll = () => nodes().find(node => node.type === 'Scroll');
const action = () => walk(footer()).find(node => node.type === 'Touch');
const rows = () => nodes().filter(node => node.type === 'AccountListRow');
const labels = () => rows().map(row => row.props.label);
const failureBlock = () =>
    nodes().find(node => node.type === 'View' && node.props?.accessibilityRole === 'alert');
const passwordField = () => nodes().find(node => node.props?.testID === 'backup-password');
const allText = () =>
    nodes()
        .filter(node => node.type === 'Text')
        .map(textOf)
        .join('\n');

async function press(node: any) {
    node.props.onPress();
    await mockHarness.flush();
}

function draw(mode: 'file' | 'transfer' = 'file') {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => RestoreBackupScreen({ navigation: mockNavigation as any, mode }));
}

/** Pasted, unlocked: the accounts step of a file backup. */
async function openBackup() {
    draw();
    await press(byLabel('Paste backup instead'));
    byLabel('Backup file contents').props.onChangeText('{"sealed":true}');
    await mockHarness.flush();
    await press(byText('Read backup'));
    passwordField().props.onChangeText('backup password');
    await mockHarness.flush();
    await press(byText('Open backup'));
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAppStateListeners.length = 0;
    mockDerive.mockImplementation(derivedFromRow);
    // Bravo and Alpha can come in; Charlie is here already; Delta the phone cannot keep.
    mockChoices = [
        choice('B', 'Bravo'),
        choice('A', 'Alpha'),
        choice('C', 'Charlie'),
        choice('D', 'Delta', 'Not supported on this phone'),
    ];
    mockWalletsHere = [here('C')];
    mockDecrypt.mockResolvedValue({ vault: true });
    mockImportInAppWallet.mockResolvedValue(undefined);
    mockKeepBackupRelations.mockResolvedValue('kept');
    mockStoredPackage = mockEmptyPackage;
    mockFilePackage = mockEmptyPackage;
    mockAddViewOnlyWallet.mockResolvedValue(undefined);
});
afterEach(() => mockHarness.unmount());

describe('restore backup screen', () => {
    it('pins the import action under the scrolling list, carrying the count being decided', async () => {
        await openBackup();
        expect(footer()).toBeDefined();
        expect(walk(scroll()).includes(footer())).toBe(false);
        expect(textOf(action())).toBe('Import 2 accounts');

        rows()[0].props.onPress();
        await mockHarness.flush();
        expect(textOf(action())).toBe('Import 1 account');
    });

    it('keeps the accounts it cannot import behind a section that starts closed', async () => {
        await openBackup();
        // What can come in, by name; nothing else yet.
        expect(labels()).toEqual(['Alpha', 'Bravo']);
        const toggle = byLabel('2 accounts cannot be imported');
        expect(toggle.props.accessibilityState).toEqual({ expanded: false });

        await press(toggle);
        expect(byLabel('2 accounts cannot be imported').props.accessibilityState).toEqual({
            expanded: true,
        });
        expect(labels()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
        expect(rows().map(row => [row.props.label, row.props.note, row.props.disabled])).toEqual([
            ['Alpha', undefined, false],
            ['Bravo', undefined, false],
            ['Charlie', 'Already in your accounts', true],
            ['Delta', 'Not supported on this phone', true],
        ]);
    });

    it('leaves on its own after a clean run', async () => {
        await openBackup();
        await press(action());
        expect(mockImportInAppWallet.mock.calls.map(([secret]) => secret)).toEqual([
            'phrase-B',
            'phrase-A',
        ]);
        expect(mockCompleteSetup).toHaveBeenCalledTimes(1);
    });

    it('keeps the screen and the open backup when an account fails, so a retry asks for nothing again', async () => {
        mockImportInAppWallet.mockImplementation(async (secret: string) => {
            if (secret === 'phrase-B') throw new Error('Keychain is full');
        });
        await openBackup();
        await press(action());

        // The screen stays, naming the account and its reason; only it stays ticked.
        expect(mockCompleteSetup).not.toHaveBeenCalled();
        expect(textOf(failureBlock())).toContain('One account could not be imported');
        expect(textOf(failureBlock())).toContain('BravoKeychain is full');
        expect(textOf(action())).toBe('Try again with 1 account');
        expect(rows().map(row => [row.props.label, row.props.accessibilityState.checked])).toEqual([
            ['Alpha', false],
            ['Bravo', true],
        ]);

        // The retry runs from the backup still open: no file, no password, only Bravo.
        mockImportInAppWallet.mockClear();
        mockImportInAppWallet.mockResolvedValue(undefined);
        await press(action());
        expect(mockDecrypt).toHaveBeenCalledTimes(1);
        expect(mockImportInAppWallet.mock.calls.map(([secret]) => secret)).toEqual(['phrase-B']);
        expect(mockCompleteSetup).toHaveBeenCalledTimes(1);
    });

    it('offers nothing to retry once the backup was dropped during the run', async () => {
        let fail!: (cause: Error) => void;
        mockImportInAppWallet.mockImplementation(
            (secret: string) =>
                new Promise<void>((resolve, reject) => {
                    if (secret === 'phrase-B') fail = reject;
                    else resolve();
                })
        );
        await openBackup();
        action().props.onPress();
        await mockHarness.flush();

        // The app goes to the background while Bravo is being added, and it fails.
        mockAppStateListeners.forEach(listener => listener('background'));
        await mockHarness.flush();
        fail(new Error('Keychain is full'));
        await mockHarness.flush();

        expect(failureBlock()).toBeUndefined();
        expect(mockCompleteSetup).not.toHaveBeenCalled();
        // Back on the password: the opened keys are gone, the sealed file stays.
        expect(rows()).toEqual([]);
        expect(passwordField()).toBeDefined();
    });

    it('stays and says so when the rest of the file could not be kept', async () => {
        mockKeepBackupRelations.mockResolvedValue('failed');
        await openBackup();
        await press(action());

        expect(mockCompleteSetup).not.toHaveBeenCalled();
        const alert = nodes().find(
            node => node.type === 'Text' && node.props?.accessibilityRole === 'alert'
        );
        expect(textOf(alert)).toContain('proxy records could not be kept');
        expect(byLabel('Finish without retrying')).toBeDefined();
    });

    it('offers the extension’s codes on the file step, for someone without a file', async () => {
        draw('file');
        const section = nodes().find(node => node.type === 'SettingsSection');
        expect(section.props.title).toBe('No backup file?');
        const row = walk(section).find(node => node.type === 'SettingsRow');
        await press(row);
        expect(mockNavigation.navigate).toHaveBeenCalledWith('TransferFromExtension');
        mockHarness.unmount();

        // The transfer itself opens on the camera, with no such offer.
        draw('transfer');
        expect(nodes().some(node => node.type === 'Scanner')).toBe(true);
        expect(nodes().some(node => node.type === 'SettingsSection')).toBe(false);
    });

    it('draws the accounts as one flat list, each checkbox on the right', async () => {
        await openBackup();
        await press(byLabel('2 accounts cannot be imported'));
        const drawn = walk(scroll()).filter(
            node => node.type === 'AccountListRow' || node.type === 'AccountListDivider'
        );
        // One divider between rows, in each group.
        expect(drawn.map(node => node.type)).toEqual([
            'AccountListRow',
            'AccountListDivider',
            'AccountListRow',
            'AccountListRow',
            'AccountListDivider',
            'AccountListRow',
        ]);
        expect(nodes().some(node => node.type === 'SubstrateIdenticon')).toBe(false);
        expect(
            rows().map(row => ({
                variant: row.props.variant,
                leading: row.props.leading,
                selected: row.props.selected,
                role: row.props.accessibilityRole,
                mark: row.props.trailing.type,
                checked: row.props.trailing.props.checked,
                disabled: row.props.trailing.props.disabled,
            }))
        ).toEqual(
            [
                [true, false],
                [true, false],
                [false, true],
                [false, true],
            ].map(([checked, disabled]) => ({
                variant: undefined,
                leading: undefined,
                selected: undefined,
                role: 'checkbox',
                mark: 'CheckboxMark',
                checked,
                disabled,
            }))
        );

        rows()[1].props.onPress();
        await mockHarness.flush();
        expect(rows()[1].props.trailing.props.checked).toBe(false);
    });

    it('badges each account by the kind it will be here: a key wears none', async () => {
        mockChoices = [
            choice('W', 'Watcher', null, { kind: 'watch_only' }),
            choice('L', 'Ledgerer', null, { kind: 'ledger' }),
            choice('K', 'Keyed'),
        ];
        await openBackup();
        const badges = Object.fromEntries(
            rows().map(row => [
                row.props.label,
                row.props.badge && [row.props.badge.type, row.props.badge.props.wallet],
            ])
        );
        expect(badges).toEqual({
            Watcher: ['AccountBadge', { source: 'viewonly' }],
            Ledgerer: ['AccountBadge', { source: 'ledger' }],
            Keyed: undefined,
        });
    });

    it('stands the rows chosen by their checkboxes on the edges, the line between them edge to edge', async () => {
        await openBackup();
        await press(byLabel('2 accounts cannot be imported'));
        expect(rows().map(row => row.props.flush)).toEqual(['start', 'start', 'start', 'start']);
        const dividers = walk(scroll()).filter(node => node.type === 'AccountListDivider');
        expect(dividers.map(node => node.props.flush)).toEqual([true, true]);
    });

    it('frames its own page on the gutter, and keeps a pasted backup off its field’s edges', async () => {
        draw('file');
        await press(byLabel('Paste backup instead'));
        const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity));
        // Drawn under the setup navigator, which hands it no gutter.
        expect(flat(scroll().props.contentContainerStyle).padding).toBe(mockLayout.screenPadding);
        const pasted = flat(byLabel('Backup file contents').props.style);
        expect(pasted.paddingHorizontal).toBe(16);
        for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
            expect(pasted[side]).toBeUndefined();
    });

    it('draws the line over the accounts from the one selection line, in its words', async () => {
        await openBackup();
        const line = () => nodes().find(node => node.type === 'SelectionLine');
        expect(line().props).toMatchObject({
            text: '2 of 4 can be imported',
            selectable: 2,
            allSelected: true,
        });
        expect(
            nodes()
                .filter(node => node.type === 'Text')
                .map(textOf)
                .filter(text => /^(Clear|Select all|Deselect all)$/.test(text))
        ).toEqual([]);
        line().props.onToggleAll();
        await mockHarness.flush();
        expect(line().props.allSelected).toBe(false);
        expect(textOf(action())).toBe('Import 0 accounts');
        line().props.onToggleAll();
        await mockHarness.flush();
        expect(line().props.allSelected).toBe(true);
        expect(textOf(action())).toBe('Import 2 accounts');
    });

    it('draws its corners from the mode layout, never a raw radius', async () => {
        const radii = () =>
            nodes()
                .flatMap(node => [node.props?.style].flat(Infinity))
                .filter(style => style && typeof style === 'object' && 'borderRadius' in style)
                .map(style => style.borderRadius);
        const layoutRadii = Object.values(mockLayout.radius);

        draw('file');
        await press(byLabel('Paste backup instead'));
        expect(radii().length).toBeGreaterThan(0);
        expect(radii().filter(radius => !layoutRadii.includes(radius))).toEqual([]);
        mockHarness.unmount();

        mockImportInAppWallet.mockRejectedValue(new Error('Keychain is full'));
        await openBackup();
        await press(action());
        expect(failureBlock()).toBeDefined();
        expect(radii().filter(radius => !layoutRadii.includes(radius))).toEqual([]);
    });
});

describe('restoring the accounts of a backup file', () => {
    const STRANGER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const CREATED = '2026-10-01T00:00:00.000Z';

    async function importSelected(label: string) {
        expect(textOf(action())).toBe(label);
        await press(action());
    }

    it('imports an entry whose secret reproduces its address, under the backup’s name', async () => {
        mockChoices = [choice('A', 'Savings', null, { createdAt: CREATED })];
        await openBackup();
        await importSelected('Import 1 account');
        expect(mockDerive).toHaveBeenCalledWith('phrase-A', 'sr25519');
        expect(mockImportInAppWallet).toHaveBeenCalledTimes(1);
        expect(mockImportInAppWallet).toHaveBeenCalledWith('phrase-A', 'Savings', 'sr25519', {
            id: 'A',
            createdAt: CREATED,
        });
        expect(mockShowToast).toHaveBeenCalledWith('Imported 1 account.', { type: 'success' });
        expect(mockCompleteSetup).toHaveBeenCalledTimes(1);
    });

    it('lets the app name an entry the backup gave no name', async () => {
        mockChoices = [
            choice('A', 'Savings', null, { name: undefined, createdAt: CREATED, pinned: false }),
        ];
        await openBackup();
        await importSelected('Import 1 account');
        expect(mockImportInAppWallet).toHaveBeenCalledWith('phrase-A', '', 'sr25519', {
            id: 'A',
            createdAt: CREATED,
            pinned: false,
        });
    });

    it('refuses a backup entry whose seed does not match its address', async () => {
        mockChoices = [choice('A', 'Savings')];
        mockDerive.mockImplementation(async () => ({ address: STRANGER }));
        await openBackup();
        await importSelected('Import 1 account');
        // Nothing is added, the screen stays, and the account is named with its reason.
        expect(mockImportInAppWallet).not.toHaveBeenCalled();
        expect(mockCompleteSetup).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith('Could not import 1 account.', {
            type: 'error',
        });
        expect(allText()).toContain('One account could not be imported');
        expect(allText()).toContain('Savings');
        expect(allText()).toContain('The secret does not match the address in the backup');
        // Not selected again: the file says the same on every try, so no retry is offered.
        expect(rows()[0].props.accessibilityState.checked).toBe(false);
        expect(byText('Try again with 1 account')).toBeUndefined();
    });

    it('imports the matching entries of a file and refuses only the stranger', async () => {
        // The second entry records an address its secret does not derive.
        mockChoices = [
            choice('A', 'Savings'),
            choice('S', 'Stranger', null, { address: STRANGER }),
        ];
        await openBackup();
        await importSelected('Import 2 accounts');
        expect(mockImportInAppWallet).toHaveBeenCalledTimes(1);
        expect(mockImportInAppWallet.mock.calls[0][1]).toBe('Savings');
        expect(allText()).toContain('Stranger');
        expect(allText()).toContain('The secret does not match the address in the backup');
        expect(mockCompleteSetup).not.toHaveBeenCalled();
    });

    it('selects again for a retry only what a second try can cure', async () => {
        // One entry fails for a reason that may pass next time, the other can never match.
        mockChoices = [
            choice('A', 'Savings'),
            choice('S', 'Stranger', null, { address: STRANGER }),
        ];
        mockImportInAppWallet.mockRejectedValueOnce(new Error('Keychain is full'));
        await openBackup();
        await importSelected('Import 2 accounts');
        expect(rows().map(row => [row.props.label, row.props.accessibilityState.checked])).toEqual([
            ['Savings', true],
            ['Stranger', false],
        ]);
        expect(byText('Try again with 1 account')!.props.disabled).toBe(false);
    });
});

describe('the backup password on the restore screen', () => {
    it('is typed into the field that can reveal it, never a masked input of its own', async () => {
        draw('file');
        await press(byLabel('Paste backup instead'));
        byLabel('Backup file contents').props.onChangeText('{}');
        await mockHarness.flush();
        await press(byText('Read backup'));
        const field = nodes().find(node => node.type === 'PasswordField');
        expect(field?.props.testID).toBe('backup-password');
        expect(nodes().some(node => node.props?.secureTextEntry !== undefined)).toBe(false);
    });
});

describe('a kept account the restore can watch', () => {
    const MULTISIG = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const NANO_S = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const definition = (address: string, signer: Record<string, unknown>) => ({
        address,
        id: `file-${address.slice(0, 4)}`,
        label: 'Kept',
        createdAt: '2026-10-01T00:00:00.000Z',
        signer,
    });
    const multisigSigner = {
        kind: 'multisig',
        signatories: [NANO_S, '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y'],
        threshold: 2,
    };
    const ledgerSigner = {
        kind: 'ledger',
        publicKeyHex: '0x00',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
        ledgerDeviceName: 'Nano S',
    };
    const withAccounts =
        (...defs: ReturnType<typeof definition>[]) =>
        () => ({
            ...mockEmptyPackage(),
            accounts: Object.fromEntries(defs.map(def => [def.address, def])),
        });
    const keep = () =>
        (require('@/src/lib/wallet-recovery-store') as { keepInRecoveryPackage: jest.Mock })
            .keepInRecoveryPackage;

    beforeEach(() => {
        mockChoices = [
            choice('A', 'Alpha'),
            choice(
                'M',
                'Treasury',
                'Multisig — becomes an account when one of its signers is here',
                {
                    kind: 'multisig',
                    address: MULTISIG,
                }
            ),
            choice('N', 'Old Nano', 'Ledger Nano S has no Bluetooth — cannot sign on this phone', {
                kind: 'ledger',
                address: NANO_S,
            }),
        ];
        mockWalletsHere = [];
        mockFilePackage = withAccounts(
            definition(MULTISIG, multisigSigner),
            definition(NANO_S, ledgerSigner)
        );
        // The run's keep is what the phone holds afterwards.
        mockStoredPackage = mockFilePackage;
    });

    it('stays under the folded section, unticked, saying it can be watched', async () => {
        await openBackup();
        expect(labels()).toEqual(['Alpha']);
        expect(textOf(action())).toBe('Import 1 account');
        await press(byLabel('2 accounts cannot be imported'));
        expect(rows().map(row => [row.props.label, row.props.note, row.props.disabled])).toEqual([
            ['Alpha', undefined, false],
            [
                'Old Nano',
                'Ledger Nano S has no Bluetooth — cannot sign on this phone. Tick to watch it',
                false,
            ],
            [
                'Treasury',
                'Multisig — becomes an account when one of its signers is here. Tick to watch it',
                false,
            ],
        ]);
        expect(
            rows()
                .slice(1)
                .map(row => row.props.accessibilityState.checked)
        ).toEqual([false, false]);
    });

    it('is added as watch-only when ticked — a USB-only Ledger never as a Ledger', async () => {
        await openBackup();
        await press(byLabel('2 accounts cannot be imported'));
        await press(rows()[1]);
        await press(rows()[2]);
        await press(action());
        expect(mockAddViewOnlyWallet.mock.calls.map(([address]) => address).sort()).toEqual(
            [MULTISIG, NANO_S].sort()
        );
        expect(mockAddViewOnlyWallet).toHaveBeenCalledWith(NANO_S, 'Old Nano', {
            activate: 'if-none',
            kept: { id: 'N' },
        });
        expect(mockRestoreLedgerWallet).not.toHaveBeenCalled();
        // Only Alpha went the secret's way.
        expect(mockImportInAppWallet.mock.calls.map(([secret]) => secret)).toEqual(['phrase-A']);
    });

    it('is not added when the run could not keep its record, and stays ticked to retry', async () => {
        keep().mockRejectedValueOnce(new Error('disk full'));
        await openBackup();
        await press(byLabel('2 accounts cannot be imported'));
        await press(rows()[2]);
        await press(action());
        expect(mockAddViewOnlyWallet).not.toHaveBeenCalled();
        expect(textOf(failureBlock())).toContain('Its record could not be saved — not added');
    });

    it('is not offered where the phone keeps another definition of the address', async () => {
        // A watched record already kept wins the file's multisig: watching would write that.
        mockStoredPackage = withAccounts(definition(MULTISIG, { kind: 'watch_only' }));
        await openBackup();
        await press(byLabel('2 accounts cannot be imported'));
        const treasury = rows().find(row => row.props.label === 'Treasury');
        expect(treasury.props.disabled).toBe(true);
        expect(treasury.props.note).toBe(
            'Multisig — becomes an account when one of its signers is here'
        );
    });
});
