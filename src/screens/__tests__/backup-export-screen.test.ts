/**
 * The backup export screen, drawn: it asks first what goes in the file, then how the file is
 * locked, in fields that can reveal the password; it asks the person holding the phone to prove
 * they own it before any secret is read; it reads the seed phrases only inside the run that
 * encrypts them and wipes them, and the cache copy of the file, whether the run succeeded or
 * not; and it never claims the file was saved, since the share sheet cannot say.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { StoredWallet } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
const mockNavigation = { goBack: jest.fn() };
let mockWallets: StoredWallet[] = [];
const mockRequireFreshAuthentication = jest.fn();
const mockReadSecretForBackup = jest.fn();
const mockCreateWalletBackup = jest.fn();
const mockShareAsync = jest.fn();
/** What happened, in order: the share sheet and every touch on the cache file. */
const mockEvents: string[] = [];
const mockFiles: { exists: boolean }[] = [];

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
const RAW_RADII = { sm: 4, base: 8, md: 12, lg: 16, xl: 20, full: 9999 };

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
    KeyboardAvoidingView: 'Keyboard',
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('expo-file-system', () => ({
    Paths: { cache: 'cache' },
    File: class {
        uri = 'file://cache/backup.tawb';
        exists = false;
        constructor() {
            mockFiles.push(this);
        }
        create() {
            this.exists = true;
            mockEvents.push('file:create');
        }
        // Asynchronous, as expo-file-system's is since SDK 58: the content lands a tick later.
        async write() {
            await Promise.resolve();
            mockEvents.push('file:write');
        }
        delete() {
            this.exists = false;
            mockEvents.push('file:delete');
        }
    },
}));
jest.mock('expo-sharing', () => ({
    isAvailableAsync: async () => true,
    shareAsync: (...args: unknown[]) => mockShareAsync(...args),
}));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'Footer' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/CheckboxMark', () => ({ CheckboxMark: 'CheckboxMark' }));
jest.mock('@/src/components/ui/SelectionLine', () => ({ SelectionLine: 'SelectionLine' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Wrapper' }));
jest.mock('@/src/components/ui/PasswordField', () => ({ PasswordField: 'PasswordField' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/SettingsRow', () => ({ settingsSectionStyles: () => ({}) }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'AccountBadge',
    KeptBadge: 'KeptBadge',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'AccountListRow' }));
// Drawn as a plain element, so an identicon the screen drew itself would be seen in its tree.
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'SubstrateIdenticon',
}));
jest.mock('@/src/components/ui/ExpandableList', () => ({ ExpandableList: 'ExpandableList' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => mockLayout }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ walletsDurable: mockWallets }),
}));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({ requireFreshAuthentication: mockRequireFreshAuthentication }),
}));
jest.mock('@/src/lib/in-app-wallet', () => ({
    readSecretForBackup: (id: string) => mockReadSecretForBackup(id),
}));
jest.mock('@/src/lib/wallet-backup', () => ({
    WalletBackupError: class extends Error {},
    createWalletBackup: (...args: unknown[]) => mockCreateWalletBackup(...args),
    makeWalletBackupFilename: () => 'backup.tawb',
    serializeWalletBackup: () => '{}',
}));
jest.mock('@/src/lib/sentry-utils', () => ({ captureError: jest.fn() }));
// What was kept from earlier backups: nothing, unless a test keeps something.
let mockRecovery: unknown = null;
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadRecoveryPackage: async () =>
        mockRecovery ?? jest.requireActual('@/src/lib/wallet-recovery').emptyRecoveryPackage(),
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    relationshipsForExport: async () => ({}),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: mockColors }),
    borderRadius: RAW_RADII,
    componentSizes: { touchTarget: 44 },
    inputCentered: () => ({}),
    spacing: { xs: 4, sm: 8, md: 12, base: 16, lg: 20, xl: 24 },
    textStyles: () => ({ body: {}, caption: {} }),
    typography: { fontSize: { base: 15 }, fontFamily: { semiBold: 'semi-bold' } },
}));

const { BackupExportScreen } =
    require('../BackupExportScreen') as typeof import('../BackupExportScreen');

const PASSWORD = 'Strong-pass1!';
const stored = (id: string, label: string, source: StoredWallet['source']): StoredWallet => ({
    id,
    label,
    source,
    address: `5Address${id}`,
    createdAt: '2026-08-01T00:00:00.000Z',
});
/** Two keys, a Ledger and a watched address: only the keys have a phrase to read. */
const WALLETS: StoredWallet[] = [
    stored('1', 'Alpha', 'created'),
    { ...stored('2', 'Bravo', 'imported'), cryptoType: 'ed25519' },
    { ...stored('3', 'Charlie', 'ledger'), ledger: { path: 'ledger-record' } as any },
    stored('4', 'Delta', 'viewonly'),
];
const secretOf = (id: string) => `phrase-of-account-${id}`;

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
/** Every element in a tree, those handed down in any prop (an avatar, a badge) included. */
function everyElement(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(everyElement);
    if (!('type' in node && 'props' in node)) return [];
    return [node, ...Object.values(node.props ?? {}).flatMap(everyElement)];
}
const textOf = (node: any): string =>
    walk(node.props?.children)
        .concat([node])
        .flatMap(item =>
            [item.props?.children]
                .flat()
                .filter((child: unknown) => typeof child === 'string' || typeof child === 'number')
        )
        .join('');
const footer = () => nodes().find(node => node.type === 'Footer');
const scroll = () => nodes().find(node => node.type === 'Scroll');
/** The screen's one action: the first button in the pinned footer. */
const primary = () => walk(footer()).find(node => node.type === 'Touch');
const primaryLabel = () => textOf(primary());
const rows = () => nodes().filter(node => node.type === 'AccountListRow');
const field = (testID: string) => nodes().find(node => node.props?.testID === testID);
const header = () => nodes().find(node => node.type === 'Header');
const alerts = () =>
    nodes()
        .filter(node => node.props?.accessibilityRole === 'alert')
        .map(node => textOf(node));

async function press(node: any) {
    node.props.onPress();
    await mockHarness.flush();
}
async function toPasswordStep() {
    await press(primary());
    field('export-password').props.onChangeText(PASSWORD);
    field('export-password-repeat').props.onChangeText(PASSWORD);
    await mockHarness.flush();
}

/** Every string anywhere under a value, cycles and functions skipped. */
function stringsIn(value: unknown, seen = new Set<unknown>()): string[] {
    if (typeof value === 'string') return [value];
    if (!value || typeof value !== 'object' || seen.has(value)) return [];
    seen.add(value);
    return Object.values(value as object).flatMap(item => stringsIn(item, seen));
}

beforeEach(async () => {
    jest.clearAllMocks();
    mockEvents.length = 0;
    mockFiles.length = 0;
    mockWallets = WALLETS;
    mockRecovery = null;
    mockRequireFreshAuthentication.mockResolvedValue({ ok: true });
    mockReadSecretForBackup.mockImplementation(async (id: string) => secretOf(id));
    mockCreateWalletBackup.mockImplementation(async (accounts: { secret?: string }[]) => {
        mockEvents.push('encrypt:' + accounts.map(account => account.secret ?? '-').join(','));
        return { createdAt: '2026-11-06T00:00:00.000Z' };
    });
    mockShareAsync.mockImplementation(async () => {
        mockEvents.push('share');
    });
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => BackupExportScreen());
    await mockHarness.flush();
});
afterEach(() => mockHarness.unmount());

describe('backup export screen', () => {
    it('reads each phrase only inside the run, and wipes them and the file once encrypted', async () => {
        await toPasswordStep();
        // Nothing has been read while the accounts were chosen and the password typed.
        expect(mockReadSecretForBackup).not.toHaveBeenCalled();

        await press(primary());
        // Asked to prove it is the owner, then only the two keys' phrases read.
        expect(mockRequireFreshAuthentication).toHaveBeenCalledWith('Back up accounts');
        expect(mockReadSecretForBackup.mock.calls.map(([id]) => id).sort()).toEqual(['1', '2']);
        // Encrypted with the phrases, then the file shared and its cache copy removed.
        expect(mockEvents).toEqual([
            `encrypt:${secretOf('1')},${secretOf('2')},-,-`,
            'file:create',
            'file:write',
            'share',
            'file:delete',
        ]);
        expect(mockFiles.every(file => !file.exists)).toBe(true);

        // The very objects handed to encryption hold no phrase any more.
        const [accounts] = mockCreateWalletBackup.mock.calls[0];
        expect(accounts.map((account: { secret?: string }) => account.secret)).toEqual([
            '',
            '',
            undefined,
            undefined,
        ]);
        // And none is left anywhere the screen keeps or draws.
        const kept = stringsIn((mockHarness as any).slots).concat(stringsIn(nodes()));
        expect(kept.filter(text => text.includes('phrase-of-account'))).toEqual([]);
    });

    it('wipes the phrases and the file when sharing fails too', async () => {
        mockShareAsync.mockImplementation(async () => {
            mockEvents.push('share');
            throw new Error('Sharing broke.');
        });
        await toPasswordStep();
        await press(primary());

        expect(mockEvents.slice(-2)).toEqual(['share', 'file:delete']);
        const [accounts] = mockCreateWalletBackup.mock.calls[0];
        expect(accounts.filter((account: { secret?: string }) => account.secret)).toEqual([]);
        expect(
            nodes().some(node => node.props?.accessibilityRole === 'alert' && textOf(node))
        ).toBe(true);
    });

    it('reads no phrase when the owner does not confirm it is them', async () => {
        mockRequireFreshAuthentication.mockResolvedValue({ ok: false, reason: 'failed' });
        await toPasswordStep();
        await press(primary());
        expect(mockReadSecretForBackup).not.toHaveBeenCalled();
        expect(mockCreateWalletBackup).not.toHaveBeenCalled();
    });

    it('asks what goes in the file first, then how it is locked, with Back between them', async () => {
        // The choice: every account a row, no password yet.
        expect(rows().map(row => row.props.label)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
        expect(field('export-password')).toBeUndefined();
        expect(primaryLabel()).toBe('Continue with 4 accounts');

        rows()[3].props.onPress();
        await mockHarness.flush();
        expect(primaryLabel()).toBe('Continue with 3 accounts');

        // The lock: the password fields, no rows, nothing to create until the password holds.
        await press(primary());
        expect(rows()).toEqual([]);
        expect(field('export-password')).toBeDefined();
        expect(primaryLabel()).toBe('Create backup file');
        expect(primary().props.disabled).toBe(true);

        // Back returns to the choice, as it was left, without leaving the screen.
        header().props.onBack();
        await mockHarness.flush();
        expect(mockNavigation.goBack).not.toHaveBeenCalled();
        expect(rows()).toHaveLength(4);
        expect(primaryLabel()).toBe('Continue with 3 accounts');

        // Back from the choice leaves.
        header().props.onBack();
        expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    });

    it('never says the file was saved: after sharing, the person ends with Done', async () => {
        await toPasswordStep();
        await press(primary());

        // The share sheet resolved; the screen stays and hands over the ending.
        expect(mockNavigation.goBack).not.toHaveBeenCalled();
        expect(primaryLabel()).toBe('Done');
        const again = nodes().find(
            node => node.props?.accessibilityLabel === 'Share the backup file again'
        );
        expect(again).toBeDefined();

        // A changed password makes a different file: back to creating one.
        field('export-password').props.onChangeText(PASSWORD + 'x');
        await mockHarness.flush();
        expect(primaryLabel()).toBe('Create backup file');
        field('export-password').props.onChangeText(PASSWORD);
        await mockHarness.flush();
        await press(primary());
        expect(primaryLabel()).toBe('Done');

        await press(primary());
        expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    });

    it('pins its action in the footer, outside the scrolling list, on both steps', async () => {
        for (const step of ['accounts', 'password']) {
            expect(primary()).toBeDefined();
            expect(walk(scroll()).includes(footer())).toBe(false);
            expect(walk(scroll()).some(node => node.type === 'Touch')).toBe(false);
            if (step === 'accounts') await press(primary());
        }
    });

    it('draws its corners from the mode layout, never a raw radius', async () => {
        const radii = () =>
            nodes()
                .flatMap(node => [node.props?.style].flat(Infinity))
                .filter(style => style && typeof style === 'object' && 'borderRadius' in style)
                .map(style => style.borderRadius);
        const layoutRadii = Object.values(mockLayout.radius);
        for (const step of ['accounts', 'password']) {
            expect(radii().length).toBeGreaterThan(0);
            expect(radii().filter(radius => !layoutRadii.includes(radius))).toEqual([]);
            if (step === 'accounts') await toPasswordStep();
        }
        expect(primary().props.style.flat()[0].borderRadius).toBe(mockLayout.radius.control);
    });

    it('draws the accounts as one flat list: shared rows, one divider between them', () => {
        const siblings = walk(scroll()).filter(
            node => node.type === 'AccountListRow' || node.type === 'AccountListDivider'
        );
        expect(siblings.map(node => node.type)).toEqual([
            'AccountListRow',
            'AccountListDivider',
            'AccountListRow',
            'AccountListDivider',
            'AccountListRow',
            'AccountListDivider',
            'AccountListRow',
        ]);
        expect(rows().every(row => row.props.variant === undefined)).toBe(true);
        // The identicon is the shared row's: each row is handed its address and no avatar of
        // its own, and the screen draws no identicon anywhere, in a prop or a child.
        expect(rows().every(row => row.props.address && row.props.avatar === undefined)).toBe(true);
        expect(
            everyElement(mockHarness.output).filter(node => node.type === 'SubstrateIdenticon')
        ).toEqual([]);
    });

    it('stands the rows chosen by their checkboxes on the edges, the line between them edge to edge', () => {
        expect(rows().map(row => row.props.flush)).toEqual(['start', 'start', 'start', 'start']);
        const lines = walk(scroll()).filter(node => node.type === 'AccountListDivider');
        expect(lines.map(line => line.props.flush)).toEqual([true, true, true]);
    });

    it('puts each row’s checkbox on the right, the mark alone saying it is ticked', async () => {
        const marks = () =>
            rows().map(row => ({
                role: row.props.accessibilityRole,
                checked: row.props.accessibilityState.checked,
                leading: row.props.leading,
                selected: row.props.selected,
                mark: row.props.trailing?.type,
                markChecked: row.props.trailing?.props.checked,
                markDisabled: row.props.trailing?.props.disabled,
            }));
        const ticked = (checked: boolean) => ({
            role: 'checkbox',
            checked,
            leading: undefined,
            selected: undefined,
            mark: 'CheckboxMark',
            markChecked: checked,
            markDisabled: false,
        });
        expect(marks()).toEqual([ticked(true), ticked(true), ticked(true), ticked(true)]);

        rows()[1].props.onPress();
        await mockHarness.flush();
        expect(marks()).toEqual([ticked(true), ticked(false), ticked(true), ticked(true)]);
    });
});

describe('the badges on the backup’s accounts', () => {
    it('badges a row by the account it is on this phone, a kept one by its kind', async () => {
        const { encodeAddress } = jest.requireActual('@polkadot/util-crypto');
        const { validateUntrustedDefinitions } = jest.requireActual('@/src/lib/wallet-recovery');
        mockRecovery = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                {
                    id: 'p',
                    label: 'Echo',
                    address: encodeAddress(new Uint8Array(32).fill(21), 42),
                    signer: { kind: 'pure_proxy' },
                },
            ],
            networks: {},
        });
        // Read when the screen opens: opened again, with the kept account.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => BackupExportScreen());
        await mockHarness.flush();
        // The kept section folds its rows into a list that draws them from its items.
        const kept = nodes()
            .filter(node => node.type === 'ExpandableList')
            .flatMap(list => walk(list.props.items.map(list.props.render)))
            .filter(node => node.type === 'AccountListRow');
        const badges = Object.fromEntries(
            [...rows(), ...kept].map(row => [
                row.props.label,
                [row.props.badge?.type, row.props.badge?.props],
            ])
        );
        expect(badges).toEqual({
            ...Object.fromEntries(
                WALLETS.map(wallet => [wallet.label, ['AccountBadge', { wallet }]])
            ),
            Echo: ['KeptBadge', { label: 'Pure proxy', kind: 'pure' }],
        });
    });
});

describe('the line over the backup’s accounts', () => {
    const line = () => nodes().find(node => node.type === 'SelectionLine');
    const words = () =>
        walk(scroll())
            .flatMap(node => [node.props?.children].flat())
            .filter((child: unknown) => typeof child === 'string');

    it('is the one selection line, saying what is chosen and choosing all or none', async () => {
        expect(line().props).toMatchObject({
            text: '4 of 4 selected',
            selectable: 4,
            allSelected: true,
        });
        // Its words are the line's own: the screen writes no command of its own beside it.
        expect(words().filter(text => /^(Clear|Select all|Deselect all)$/.test(text))).toEqual([]);
        line().props.onToggleAll();
        await mockHarness.flush();
        expect(line().props).toMatchObject({ text: '0 of 4 selected', allSelected: false });
        expect(rows().every(row => row.props.accessibilityState.checked === false)).toBe(true);
        line().props.onToggleAll();
        await mockHarness.flush();
        expect(line().props).toMatchObject({ text: '4 of 4 selected', allSelected: true });
    });

    it('keeps the page to its title, the line and the list: no paragraph, no multisig line', () => {
        const above = walk(scroll()).filter(
            node => node.type === 'Text' || node.type === 'HelpHint' || node.type === 'FieldLabel'
        );
        expect(above).toEqual([]);
        expect(stringsIn(mockHarness.output)).not.toContain('multisig-backup-only');
    });

    it('marks the password with its (!) only when the file holds a key someone could spend from', async () => {
        const label = () => nodes().find(node => node.type === 'FieldLabel').props;
        await press(primary());
        expect(label()).toMatchObject({ title: 'Backup password', help: 'backup-password' });
        // Only the Ledger and the watched address ticked: nothing in the file spends.
        header().props.onBack();
        await mockHarness.flush();
        rows()[0].props.onPress();
        rows()[1].props.onPress();
        await mockHarness.flush();
        await press(primary());
        expect(label().help).toBeUndefined();
    });
});

describe('the backup export’s password', () => {
    it('lets every backup password be revealed while it is typed', async () => {
        expect(primary().props.disabled).toBe(false);
        await press(primary());

        const fields = nodes().filter(node => node.type === 'PasswordField');
        expect(fields.map(node => node.props.testID)).toEqual([
            'export-password',
            'export-password-repeat',
        ]);
        expect(nodes().some(node => node.props?.secureTextEntry !== undefined)).toBe(false);
        // What is typed into them is the password the file is made with.
        fields[0].props.onChangeText('a long backup password');
        fields[1].props.onChangeText('a long backup password');
        mockHarness.render();
        expect(
            nodes()
                .filter(node => node.type === 'PasswordField')
                .map(node => node.props.value)
        ).toEqual(['a long backup password', 'a long backup password']);
    });
});

describe('backing accounts up', () => {
    type Auth = { ok: true } | { ok: false; reason: string };
    /** Ticks stay as they open, the password step is filled, and the export is asked for. */
    async function exportWith(auth: Auth) {
        mockRequireFreshAuthentication.mockResolvedValue(auth);
        await toPasswordStep();
        expect(primary().props.disabled).toBe(false);
        await press(primary());
    }

    it('asks for a fresh challenge before any secret is read', async () => {
        await exportWith({ ok: true });
        expect(mockRequireFreshAuthentication).toHaveBeenCalledWith('Back up accounts');
        expect(mockRequireFreshAuthentication.mock.invocationCallOrder[0]).toBeLessThan(
            mockReadSecretForBackup.mock.invocationCallOrder[0]
        );
        expect(mockReadSecretForBackup).toHaveBeenCalledWith('1');
        expect(mockShareAsync).toHaveBeenCalledTimes(1);
    });

    it('reads nothing and writes nothing when the challenge fails', async () => {
        await exportWith({ ok: false, reason: 'failed' });
        expect(mockReadSecretForBackup).not.toHaveBeenCalled();
        expect(mockCreateWalletBackup).not.toHaveBeenCalled();
        expect(mockShareAsync).not.toHaveBeenCalled();
        expect(alerts()).toContain('Could not confirm it is you. Try again.');
    });

    it('treats a passing hiccup as a retry, never a way past the challenge', async () => {
        await exportWith({ ok: false, reason: 'unavailable' });
        expect(mockReadSecretForBackup).not.toHaveBeenCalled();
        expect(mockShareAsync).not.toHaveBeenCalled();
    });

    it('stays quiet on a cancelled challenge and reads nothing', async () => {
        await exportWith({ ok: false, reason: 'cancelled' });
        expect(mockReadSecretForBackup).not.toHaveBeenCalled();
        expect(mockShareAsync).not.toHaveBeenCalled();
        expect(alerts()).toEqual([]);
    });

    it('goes on unchallenged only on a device with nothing enrolled to ask', async () => {
        await exportWith({ ok: false, reason: 'not-configured' });
        expect(mockReadSecretForBackup).toHaveBeenCalledWith('1');
        expect(mockShareAsync).toHaveBeenCalledTimes(1);
    });
});
