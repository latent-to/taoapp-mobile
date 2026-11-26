import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const mockNavigate = jest.fn();
const mockLedgerAccount = {
    id: 'a',
    label: 'Ledger 1',
    source: 'ledger',
    address: '5Ledger',
    createdAt: '2026-10-08',
    ledger: { deviceId: 'device-1', deviceModel: 'nanoX' },
};

let mockLedgerAccounts = [mockLedgerAccount];

// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (account: { id: string }) => `mark of ${account.id}`,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'SettingsRow',
    SettingsSection: 'SettingsSection',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'AccountListRow' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'AccountBadge' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: mockLedgerAccounts, removeWallets: jest.fn() }),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));
// One stable palette object: the style cache is keyed by its identity.
const mockColors = { text: {}, status: {} };

import { SettingsLedgerAdd, SettingsLedgerDevices } from '../SettingsLedgerDevices';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';

const LEDGER_FLOW = ['WalletSetup', { initialRoute: 'ConnectLedger' }];

/** Every element of a rendered tree, depth first. */
function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const byTestID = (tree: any, testID: string) =>
    elements(tree).find(element => element.props?.testID === testID);

beforeEach(() => {
    mockNavigate.mockReset();
    mockLedgerAccounts = [mockLedgerAccount];
});

describe('adding Ledger accounts from the Ledger devices page', () => {
    it('opens the Ledger flow of Add account from the page’s button', () => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => SettingsLedgerAdd());
        const button = byTestID(mockHarness.output, 'ledger-add');
        button.props.onPress();
        expect(button.props.label).toBe('Add Ledger accounts');
        expect(mockNavigate).toHaveBeenCalledWith(...LEDGER_FLOW);
    });

    it('opens it from a device’s sheet only once the sheet has gone', () => {
        // The page, with the device's sheet open.
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => SettingsLedgerDevices());
        byTestID(mockHarness.output, 'ledger-device-row').props.onPress();
        mockHarness.render();
        const sheet = elements(mockHarness.output).find(
            element => typeof element.type === 'function' && element.props?.group
        );
        const onClose = jest.fn();

        // The sheet itself, drawn on its own.
        const sheetHarness = new ReactHookHarness<any>();
        mockHarness = sheetHarness;
        sheetHarness.render(() => sheet.type({ ...sheet.props, onClose }));
        byTestID(sheetHarness.output, 'ledger-device-add').props.onPress();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(mockNavigate).not.toHaveBeenCalled();

        sheetHarness.output.props.onCloseComplete();
        expect(mockNavigate).toHaveBeenCalledWith(...LEDGER_FLOW);
    });

    it('opens nothing when the sheet closes any other way', () => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => SettingsLedgerDevices());
        byTestID(mockHarness.output, 'ledger-device-row').props.onPress();
        mockHarness.render();
        const sheet = elements(mockHarness.output).find(
            element => typeof element.type === 'function' && element.props?.group
        );
        const sheetHarness = new ReactHookHarness<any>();
        mockHarness = sheetHarness;
        sheetHarness.render(() => sheet.type({ ...sheet.props, onClose: jest.fn() }));
        sheetHarness.output.props.onCloseComplete();
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});

describe('a Ledger device’s sheet', () => {
    /** Opens the device's row and draws the sheet it opens, on a harness of its own. */
    const openDeviceSheet = () => {
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => SettingsLedgerDevices());
        byTestID(mockHarness.output, 'ledger-device-row').props.onPress();
        mockHarness.render();
        const sheet = elements(mockHarness.output).find(
            element => typeof element.type === 'function' && element.props?.group
        );
        mockHarness = new ReactHookHarness<any>();
        mockHarness.render(() => sheet.type({ ...sheet.props, onClose: jest.fn() }));
    };

    it('lists the device’s accounts flat: the shared row, one divider between rows', () => {
        mockLedgerAccounts = [
            mockLedgerAccount,
            { ...mockLedgerAccount, id: 'b', label: 'Ledger 2', address: '5Ledger2' },
            { ...mockLedgerAccount, id: 'c', label: 'Ledger 3', address: '5Ledger3' },
        ];
        openDeviceSheet();
        const drawn = elements(mockHarness.output).filter(
            element => element.type === 'AccountListRow' || element.type === AccountListDivider
        );
        expect(drawn.map(element => element.props.label ?? 'divider')).toEqual([
            'Ledger 1',
            'divider',
            'Ledger 2',
            'divider',
            'Ledger 3',
        ]);
        expect(drawn.every(element => element.props.variant === undefined)).toBe(true);
        expect(
            elements(mockHarness.output).some(element => element.type === 'SubstrateIdenticon')
        ).toBe(false);
    });

    it('hands each account row its badge, its Proxy mark included (the order on the row: account-list-row-a11y)', () => {
        const second = { ...mockLedgerAccount, id: 'b', label: 'Ledger 2', address: '5Ledger2' };
        mockLedgerAccounts = [mockLedgerAccount, second];
        openDeviceSheet();
        const badges = elements(mockHarness.output)
            .filter(element => element.type === 'AccountListRow')
            .map(element => element.props.badge);
        expect(
            badges.map(badge => [badge?.type, badge?.props.wallet, badge?.props.proxyMark])
        ).toEqual([
            ['AccountBadge', mockLedgerAccount, 'mark of a'],
            ['AccountBadge', second, 'mark of b'],
        ]);
    });

    it('keeps the account rows’ own geometry: its rows are to open, not to tick', () => {
        mockLedgerAccounts = [
            mockLedgerAccount,
            { ...mockLedgerAccount, id: 'b', label: 'Ledger 2', address: '5Ledger2' },
        ];
        openDeviceSheet();
        const drawn = elements(mockHarness.output).filter(
            element => element.type === 'AccountListRow' || element.type === AccountListDivider
        );
        expect(drawn).toHaveLength(3);
        expect(drawn.map(element => element.props.flush)).toEqual([
            undefined,
            undefined,
            undefined,
        ]);
    });
});
