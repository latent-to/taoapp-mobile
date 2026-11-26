/**
 * Remove kept records: what the page hands its rules and its stores. A kept record goes from
 * the durable stores only, a sweep takes the unreadable entries only with its switch on, and
 * whatever a write could not do is said on the page.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
const KEPT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
let mockUnowned = { orphaned: 0, unreadable: 0 };
let mockRelationsReadable = true;
const mockForgetAccountRecords = jest.fn(async (_address: string, _scope: string) => true);
const mockForgetRelationshipsNaming = jest.fn(async (_address: string, _scope: string) => {});
const mockDropUnownedPackage = jest.fn(async (_includeUnreadable: boolean) => {});
const mockDropUnownedRelations = jest.fn(async (_includeUnreadable: boolean) => {});
const mockAddViewOnlyWallet = jest.fn(async (..._args: unknown[]) => {});
const mockShowToast = jest.fn();
const SIGNATORY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const mockDefinition = {
    address: KEPT,
    id: 'file-id',
    label: 'Treasury',
    createdAt: '2026-10-04T12:00:00.000Z',
    signer: {
        kind: 'multisig',
        signatories: [SIGNATORY, '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y'],
        threshold: 2,
    },
};

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    ScrollView: 'Scroll',
    View: 'View',
    StyleSheet: { create: (value: unknown) => value },
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn() }) }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Wrapper' }));
jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'SettingsRow',
    settingsSectionStyles: () => ({}),
}));
jest.mock('@/src/components/swap/DetailsGroup', () => ({
    DetailsAccountRow: 'DetailsAccountRow',
    DetailsGroup: 'DetailsGroup',
    DetailsRow: 'DetailsRow',
}));
jest.mock('@/src/components/ui/SheetBlocks', () => ({ SheetBlocks: 'SheetBlocks' }));
jest.mock('@/src/contexts/ToastContext', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({ KeptBadge: 'KeptBadge' }));
jest.mock('@/src/components/ui/AccountListDivider', () => ({ AccountListDivider: 'Divider' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Loading' }));
jest.mock('@/src/components/ui/PaginatedListShell', () => ({ ListEmptyState: 'Empty' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/ToggleRow', () => ({ ToggleRow: 'Toggle' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ walletsDurable: [], addViewOnlyWallet: mockAddViewOnlyWallet }),
}));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ colors: { background: {} } }), spacing: {} }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/lib/sentry-utils', () => ({ captureError: jest.fn() }));
// One kept record on the page; which records a package keeps is backup-export's own test.
jest.mock('@/src/lib/backup-export', () => ({
    backupRows: () => ({
        phone: [],
        kept: [
            {
                key: KEPT,
                address: KEPT,
                label: 'Treasury',
                definition: mockDefinition,
            },
        ],
    }),
    keptBadgeOf: () => ({}),
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    relationshipsForExport: async () => ({}),
    countUnownedRelations: async () =>
        mockRelationsReadable ? { orphaned: 0, unreadable: 0 } : null,
    forgetRelationshipsNaming: (address: string, scope: string) =>
        mockForgetRelationshipsNaming(address, scope),
    dropUnownedRelations: (includeUnreadable: boolean) =>
        mockDropUnownedRelations(includeUnreadable),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadRecoveryPackage: async () => ({
        ...jest.requireActual('@/src/lib/wallet-recovery').emptyRecoveryPackage(),
        accounts: { [KEPT]: mockDefinition },
    }),
    countUnownedPackage: async () => mockUnowned,
    subscribeRecoveryPackage: () => () => undefined,
    isFreshOwnMark: () => false,
    forgetAccountRecords: (address: string, scope: string) =>
        mockForgetAccountRecords(address, scope),
    dropUnownedPackage: (includeUnreadable: boolean) => mockDropUnownedPackage(includeUnreadable),
}));

const { KeptRecordsScreen } =
    require('@/src/screens/KeptRecordsScreen') as typeof import('@/src/screens/KeptRecordsScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children), ...walk(node.props?.footer)];
}
const nodes = () => walk(mockHarness.output);
const byTestId = (testID: string) => nodes().find(node => node.props?.testID === testID)?.props;
const errors = () =>
    nodes()
        .filter(node => node.type === 'Notice' && node.props.tone === 'error')
        .map(node => node.props.text);

async function open() {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => KeptRecordsScreen());
    await mockHarness.flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockUnowned = { orphaned: 0, unreadable: 0 };
    mockRelationsReadable = true;
});
afterEach(() => mockHarness.unmount());

describe('removing a kept record from the page', () => {
    async function removeKept() {
        nodes()
            .find(node => node.type === 'Row' && node.props.address === KEPT)
            .props.onPress();
        await mockHarness.flush();
        byTestId('kept-record-remove').onPress();
        await mockHarness.flush();
        byTestId('remove-kept-record-confirm').onPress();
        await mockHarness.flush();
    }

    it('forgets the record and its relations in the durable stores only', async () => {
        await open();
        await removeKept();
        expect(mockForgetAccountRecords.mock.calls).toEqual([[KEPT, 'durable']]);
        expect(mockForgetRelationshipsNaming.mock.calls).toEqual([[KEPT, 'durable']]);
        expect(errors()).toEqual([]);
    });

    it('says on the page what a write could not remove', async () => {
        mockForgetAccountRecords.mockRejectedValueOnce(new Error('keychain'));
        await open();
        await removeKept();
        expect(mockForgetRelationshipsNaming).not.toHaveBeenCalled();
        expect(errors()).toEqual(['The record could not be removed. Nothing was changed.']);

        mockForgetRelationshipsNaming.mockRejectedValueOnce(new Error('storage'));
        await removeKept();
        expect(errors()).toEqual(['The record was removed, but its proxy records could not be.']);
    });
});

describe('the page’s section marks', () => {
    it('are questions, not warnings: the risk is said at the removal itself', async () => {
        const { helpTopic } = jest.requireActual('@/src/lib/help-topics');
        await open();
        const topics = nodes()
            .filter(node => node.type === 'GroupTitle')
            .map(node => node.props.help);
        expect(topics).toEqual(['kept-record', 'remove-unowned-data']);
        expect(topics.map((id: string) => helpTopic(id).tone)).toEqual(['help', 'help']);
    });
});

describe('a kept record’s details', () => {
    async function openDetails() {
        await open();
        nodes()
            .find(node => node.type === 'Row' && node.props.address === KEPT)
            .props.onPress();
        await mockHarness.flush();
    }
    const sheet = () => nodes().find(node => node.type === 'BottomModal').props;

    it('opens what the record is, never its removal first', async () => {
        await openDetails();
        expect(sheet().title).toBe('Record details');
        expect(byTestId('remove-kept-record-confirm')).toBeUndefined();
        const rows = nodes()
            .filter(node => node.type === 'DetailsRow')
            .map(node => [node.props.label, node.props.value]);
        expect(rows).toEqual([['Approvals', '2 of 2']]);
        expect(
            nodes()
                .filter(node => node.type === 'DetailsAccountRow')
                .map(node => [node.props.label, node.props.address])
        ).toEqual([
            ['Signatories', SIGNATORY],
            ['', '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y'],
        ]);
        const reason = nodes().find(node => node.type === 'Notice' && node.props.tone === 'info');
        expect(reason.props).toMatchObject({
            text: 'Multisig — becomes an account when one of its signers is here',
            helpTopic: 'kept-record',
        });
    });

    it('lists no group for a record that holds nothing beyond its address', async () => {
        const multisig = mockDefinition.signer;
        (mockDefinition as { signer: unknown }).signer = {
            kind: 'qr_signer',
            publicKeyHex: '0x00',
        };
        try {
            await openDetails();
            expect(nodes().some(node => node.type === 'DetailsGroup')).toBe(false);
            expect(
                nodes().find(node => node.type === 'Notice' && node.props.tone === 'info').props
                    .text
            ).toBe('QR signer — cannot sign on this phone');
        } finally {
            (mockDefinition as { signer: unknown }).signer = multisig;
        }
    });

    it('adds it as watch-only through the one watch path, named and identified by the record', async () => {
        await openDetails();
        byTestId('kept-record-watch').onPress();
        await mockHarness.flush();
        expect(mockAddViewOnlyWallet.mock.calls).toEqual([
            [
                KEPT,
                'Treasury',
                {
                    activate: 'if-none',
                    kept: { id: 'file-id', createdAt: '2026-10-04T12:00:00.000Z' },
                },
            ],
        ]);
        expect(mockShowToast).toHaveBeenCalledWith('Treasury added as watch-only', {
            type: 'success',
        });
        expect(nodes().find(node => node.type === 'BottomModal').props.visible).toBe(false);
    });

    it('says on the page why it could not be added', async () => {
        mockAddViewOnlyWallet.mockRejectedValueOnce(
            new Error('This wallet is already in your wallet list.')
        );
        await openDetails();
        byTestId('kept-record-watch').onPress();
        await mockHarness.flush();
        expect(errors()).toEqual(['This wallet is already in your wallet list.']);
    });

    it('switches the same sheet to the removal confirmation', async () => {
        await openDetails();
        byTestId('kept-record-remove').onPress();
        await mockHarness.flush();
        expect(sheet().title).toBe('Remove this record?');
        expect(byTestId('remove-kept-record-confirm')).toBeDefined();
    });
});

describe('sweeping unowned data from the page', () => {
    async function openSweep() {
        await open();
        byTestId('unowned-data-row').onPress();
        await mockHarness.flush();
    }

    it('takes the entries this app cannot use only with the switch on', async () => {
        mockUnowned = { orphaned: 2, unreadable: 3 };
        await openSweep();
        expect(
            nodes().find(node => node.type === 'Notice' && node.props.tone === 'warning').props.text
        ).toContain('Removes 2 entries left over');
        byTestId('unowned-include-unreadable').onValueChange(true);
        await mockHarness.flush();
        byTestId('remove-unowned-confirm').onPress();
        await mockHarness.flush();
        expect(mockDropUnownedPackage.mock.calls).toEqual([[true]]);
        expect(mockDropUnownedRelations.mock.calls).toEqual([[true]]);

        await openSweep();
        byTestId('remove-unowned-confirm').onPress();
        await mockHarness.flush();
        expect(mockDropUnownedPackage.mock.calls.at(-1)).toEqual([false]);
    });

    it('offers no switch with nothing unreadable, and no command with nothing to remove', async () => {
        mockUnowned = { orphaned: 1, unreadable: 0 };
        await openSweep();
        expect(byTestId('unowned-include-unreadable')).toBeUndefined();
        expect(byTestId('remove-unowned-confirm').disabled).toBe(false);
        mockHarness.unmount();

        mockUnowned = { orphaned: 0, unreadable: 3 };
        await openSweep();
        expect(byTestId('remove-unowned-confirm').disabled).toBe(true);
        byTestId('unowned-include-unreadable').onValueChange(true);
        await mockHarness.flush();
        expect(byTestId('remove-unowned-confirm').disabled).toBe(false);
    });

    it('leaves proxy records alone when their store does not read, and says what failed', async () => {
        mockUnowned = { orphaned: 1, unreadable: 0 };
        mockRelationsReadable = false;
        await openSweep();
        byTestId('remove-unowned-confirm').onPress();
        await mockHarness.flush();
        expect(mockDropUnownedPackage).toHaveBeenCalledTimes(1);
        expect(mockDropUnownedRelations).not.toHaveBeenCalled();

        mockRelationsReadable = true;
        mockDropUnownedPackage.mockRejectedValueOnce(new Error('keychain'));
        await openSweep();
        byTestId('remove-unowned-confirm').onPress();
        await mockHarness.flush();
        expect(mockDropUnownedRelations).not.toHaveBeenCalled();
        expect(errors()).toEqual(['The data could not be removed. Nothing was changed.']);
    });
});
