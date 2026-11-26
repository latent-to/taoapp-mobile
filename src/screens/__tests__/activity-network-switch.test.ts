/**
 * Activity draws only what was read on the network in use: after a switch, the list of the
 * network left is gone at once and the page reads as loading until the new network answers.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockGeneration = 1;
type Read = { resolve: (value: unknown[]) => void };
const mockReads: Read[] = [];
const mockRead = () => new Promise<unknown[]>(resolve => mockReads.push({ resolve }));

// The Savant dock's clearance is the tab bar's, not this page's (the route keeps its safe foot).
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useSavantFootPadding: (rest: number) => rest,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
jest.mock('react-native', () => ({
    RefreshControl: 'Refresh',
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
let mockParams: { open?: string } | undefined;
const mockSetParams = jest.fn((next: { open?: string }) => {
    mockParams = { ...mockParams, ...next };
});
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ setParams: mockSetParams }),
    useRoute: () => ({ params: mockParams }),
    useIsFocused: () => mockFocused,
}));
let mockFocused = true;
let mockSheets: { owner: string | undefined }[] = [];
jest.mock('@/src/lib/sheet-presence', () => ({
    getPresentSheets: () => mockSheets,
    subscribeSheets: () => () => undefined,
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'Sheet' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Loading' }));
jest.mock('@/src/components/ui/PageMessage', () => ({ PageMessage: 'Message' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/swap/DetailsGroup', () => ({
    DetailsAccountRow: 'AccountRow',
    DetailsGroup: 'Group',
    DetailsRow: 'Row',
}));
jest.mock('@/src/components/ui/SheetBlocks', () => ({ SheetBlocks: 'Blocks' }));
jest.mock('@/src/components/ui/ItemHead', () => ({ ItemHead: 'Head' }));
jest.mock('@/src/components/ui/StatusBadge', () => ({ StatusBadge: 'Badge' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'Amount' }));
jest.mock('@/src/components/ui/AccountListMark', () => ({ AccountListMark: 'Mark' }));
jest.mock('@/src/components/ui/AccountInline', () => ({
    AccountInline: 'Inline',
    inlineMarkSize: () => 0,
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => ({ resolveNow: mockResolveNow }),
}));
const mockResolveNow = jest.fn(async () => undefined);
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: [] }) }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    readPendingTransactions: () => mockRead(),
    shownUnder: (entry: { address: string }) => entry.address,
    subscribeToPendingTransactions: () => () => undefined,
}));
let mockSettled: unknown[] = [];
let mockOnSettled: (() => void) | null = null;
jest.mock('@/src/lib/settled-transactions', () => ({
    readSettledTransactions: async () => mockSettled,
    subscribeToSettledTransactions: (listener: () => void) => {
        mockOnSettled = listener;
        return () => undefined;
    },
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { text: {}, background: {}, accent: {} } }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { ActivityScreen, ActivityPage } =
    require('../ActivityScreen') as typeof import('../ActivityScreen');
/** The route, and the page it draws, on the one harness. */
const drawActivity = () => {
    const page = ActivityScreen();
    return page.type(page.props);
};

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const shows = (type: string) => walk(mockHarness.output).some(node => node.type === type);

beforeEach(() => {
    mockParams = undefined;
    mockSetParams.mockClear();
    mockSheets = [];
    mockFocused = true;
    mockGeneration = 1;
    mockReads.length = 0;
    mockSettled = [];
    mockOnSettled = null;
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

it('drops the list of the network left the moment the network changes', async () => {
    mockHarness.render(drawActivity);
    await mockHarness.flush();
    mockReads[0].resolve([]);
    await mockHarness.flush();
    expect(shows('Message')).toBe(true);

    // A switch: the new read is still out, so nothing of the network left may stand.
    mockGeneration = 2;
    mockHarness.render();
    expect(shows('Message')).toBe(false);
    expect(shows('Loading')).toBe(true);

    await mockHarness.flush();
    mockReads.at(-1)!.resolve([]);
    await mockHarness.flush();
    expect(shows('Message')).toBe(true);
});

const SENDER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const summary = {
    operation: 'transfer',
    sourceLabel: 'Main',
    destLabel: 'Bob',
    amountRao: '1000000000',
    amountUnit: 'τ',
    outputRao: null,
};
const checking = {
    id: '0xaa',
    kind: 'send',
    address: SENDER,
    extrinsicHash: '0xaa',
    blockNumberAtSubmit: 100,
    submittedAt: 1_700_000_000_000,
    summary,
};
const confirmed = {
    id: '0xaa',
    kind: 'send',
    address: SENDER,
    actsFor: SENDER,
    extrinsicHash: '0xaa',
    verdict: 'confirmed',
    summary,
    submittedAt: 1_700_000_000_000,
};
const sheetBadge = () =>
    walk(mockHarness.output).find(node => node.type === 'Blocks')?.props.head.props.status.props
        .children.props.label;

it('an open sheet shows the verdict once its transaction settles', async () => {
    mockHarness.render(drawActivity);
    await mockHarness.flush();
    mockReads[0].resolve([checking]);
    await mockHarness.flush();
    walk(mockHarness.output)
        .find(node => node.props?.testID === 'activity-row-0xaa')
        .props.onPress();
    mockHarness.render();
    expect(sheetBadge()).toBe('CHECKING');

    mockSettled = [confirmed];
    mockOnSettled!();
    await mockHarness.flush();
    mockReads.at(-1)!.resolve([]);
    await mockHarness.flush();
    expect(sheetBadge()).toBe('CONFIRMED');
});

/** Answers every read still out: an ask from outside starts a read of its own. */
const resolveAll = (rows: unknown[]) => mockReads.forEach(read => read.resolve(rows));
const openedSheet = () => walk(mockHarness.output).find(node => node.type === 'Sheet');
const technicalRows = () =>
    walk(mockHarness.output)
        .filter(node => node.type === 'Row')
        .map(node => node.props.label);

describe('a row asked from outside — a tapped toast or notification', () => {
    it("opens that row's sheet once this network's read has it, and leaves the route clean", async () => {
        mockParams = { open: '0xaa' };
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        expect(mockSetParams).toHaveBeenCalledWith({ open: undefined });
        // The read is still out: nothing opens on a guess.
        expect(openedSheet()?.props.visible).toBe(false);

        resolveAll([checking]);
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(true);
        expect(sheetBadge()).toBe('CHECKING');
    });

    it('decides only on a read made after the ask, never on the list it found', async () => {
        // The page already shows a read from before the transaction was written.
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        resolveAll([]);
        await mockHarness.flush();

        mockParams = { open: '0xaa' };
        mockHarness.render();
        await mockHarness.flush();
        // The old list lacks the row: not an answer while the ask's own read is out.
        resolveAll([checking]);
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(true);
    });

    it('opens the list alone when the row is not on the network in view', async () => {
        mockParams = { open: `0x${'ff'.repeat(32)}` };
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        resolveAll([checking]);
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(false);
        expect(shows('Touch')).toBe(true);
    });

    it('waits for another sheet to close before opening, however long it stands', async () => {
        mockSheets = [{ owner: undefined }];
        mockParams = { open: '0xaa' };
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        resolveAll([checking]);
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(false);

        // A site's request answered after a while: the stage is free, the row opens.
        mockSheets = [];
        mockHarness.render();
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(true);
    });

    it('drops the ask once the page is left, and never opens it on a later return', async () => {
        mockSheets = [{ owner: undefined }];
        mockParams = { open: '0xaa' };
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        resolveAll([checking]);
        await mockHarness.flush();

        mockFocused = false;
        mockHarness.render();
        await mockHarness.flush();
        mockSheets = [];
        mockFocused = true;
        mockHarness.render();
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(false);
    });

    it('does not wait on its own sheet: a second ask switches what it shows', async () => {
        mockParams = { open: '0xaa' };
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        resolveAll([checking, { ...checking, id: '0xbb', extrinsicHash: '0xbb' }]);
        await mockHarness.flush();
        expect(openedSheet()?.props.visible).toBe(true);

        mockSheets = [{ owner: 'activity' }];
        mockParams = { open: '0xbb' };
        mockHarness.render();
        await mockHarness.flush();
        resolveAll([checking, { ...checking, id: '0xbb', extrinsicHash: '0xbb' }]);
        await mockHarness.flush();
        const hashRow = walk(mockHarness.output).find(
            node => node.type === 'Row' && node.props.label === 'Transaction hash'
        );
        expect(hashRow.props.copy.value).toBe('0xbb');
    });
});

it("shows an encrypted trade's wrapper hash beside its own, when the record keeps one", async () => {
    mockHarness.render(drawActivity);
    await mockHarness.flush();
    mockReads[0].resolve([{ ...checking, wrapperHash: `0x${'77'.repeat(32)}`, shielded: true }]);
    await mockHarness.flush();
    walk(mockHarness.output)
        .find(node => node.props?.testID === 'activity-row-0xaa')
        .props.onPress();
    mockHarness.render();
    expect(technicalRows()).toEqual(
        expect.arrayContaining(['Transaction hash', 'MEV Shield wrapper'])
    );
});

it('shows no wrapper row for a transaction that had none', async () => {
    mockHarness.render(drawActivity);
    await mockHarness.flush();
    mockReads[0].resolve([checking]);
    await mockHarness.flush();
    walk(mockHarness.output)
        .find(node => node.props?.testID === 'activity-row-0xaa')
        .props.onPress();
    mockHarness.render();
    expect(technicalRows()).toContain('Transaction hash');
    expect(technicalRows()).not.toContain('MEV Shield wrapper');
});

describe('the page beside a form', () => {
    it('beside a form, reads the journal without a chain pass on each visit', async () => {
        mockResolveNow.mockClear();
        mockHarness.render(() =>
            ActivityPage({ only: { kinds: ['swap'], account: null, empty: 'No swaps yet.' } })
        );
        await mockHarness.flush();
        expect(mockResolveNow).not.toHaveBeenCalled();
    });

    it('gives every open entry its chance when the page itself opens', async () => {
        mockResolveNow.mockClear();
        mockHarness.render(drawActivity);
        await mockHarness.flush();
        expect(mockResolveNow).toHaveBeenCalled();
    });
});
