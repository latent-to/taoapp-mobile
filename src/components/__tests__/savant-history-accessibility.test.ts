import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockAlert = jest.fn();
const mockSystemShare = jest.fn(async () => ({ action: 'sharedAction' }));
const mockDelete = jest.fn(async () => ({}));
const mockShare = jest.fn(async () => ({ share_id: 'fixture-link' }));
const mockSessions = [
    {
        session_id: 'fixture',
        session_title: 'Test conversation',
        // As the backend sends it: the zone stated as an offset, not as `Z`.
        updated_at: '2026-10-13T00:00:00.123000+00:00',
    },
];
const mockSelect = jest.fn();
const mockNewChat = jest.fn();
const mockToast = jest.fn();
const mockFetchSessions = jest.fn(async (_address: string) => mockSessions);
let mockAddress = 'test-only-address';
let mockAuthAddress = 'test-only-address';
let mockHandle: { refreshSessions: () => Promise<void> } | undefined;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    forwardRef: (f: unknown) => f,
    useState: (v: unknown) => mockHarness.useState(v),
    useEffect: (f: () => void, deps: readonly unknown[]) => mockHarness.useEffect(f, deps),
    useImperativeHandle: (_ref: unknown, create: () => typeof mockHandle) => {
        mockHandle = create();
    },
}));
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'Button',
    FlatList: 'List',
    RefreshControl: 'Refresh',
    StyleSheet: { create: (v: unknown) => v },
    Alert: { alert: (...a: unknown[]) => mockAlert(...a) },
    Platform: { OS: 'ios' },
    Share: { share: (...a: unknown[]) => mockSystemShare(...(a as [])) },
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'HeaderButton' }));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
// The theme's own styles: a row's height is read from them.
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ isConnected: true, address: mockAddress }),
}));
jest.mock('@/src/hooks/use-auth-status', () => ({
    useAuthStatus: () => ({ authenticated: true, address: mockAuthAddress }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchMCPSessions: (address: string) => mockFetchSessions(address),
    deleteMCPSession: (...a: unknown[]) => mockDelete(...(a as [])),
    createShareLink: (...a: unknown[]) => mockShare(...(a as [])),
}));
jest.mock('@/src/lib/auth-service', () => ({
    isAuthenticatedForAddress: (
        state: { authenticated: boolean; address: string },
        address: string
    ) => state.authenticated && state.address === address,
}));
const { SessionHistory } = require('../savant/SessionHistory');
const { listRowHeight } = jest.requireActual('@/src/theme');
const { flatStyle, innerFloor } = require('@/src/lib/__tests__/row-floor');
function find(node: any, predicate: (n: any) => boolean): any {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.map(n => find(n, predicate)).find(Boolean);
    if (predicate(node)) return node;
    return find(node.props?.children, predicate);
}
function row() {
    return find(mockHarness.output, n => n.type === 'List').props.renderItem({
        item: mockSessions[0],
    });
}
function control(label: string) {
    return find(row(), n => n.props?.accessibilityLabel === label).props;
}
const event = () => ({ stopPropagation: jest.fn() });
beforeEach(async () => {
    jest.clearAllMocks();
    mockAddress = 'test-only-address';
    mockAuthAddress = 'test-only-address';
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        SessionHistory(
            {
                currentSessionId: 'fixture',
                onSelectSession: mockSelect,
                onNewChat: mockNewChat,
                onBack: jest.fn(),
            },
            null
        )
    );
    await mockHarness.flush();
});
afterEach(() => mockHarness.unmount());
it('exposes three named button targets without an accessible parent grouping them', () => {
    expect(row().props.accessible).toBe(false);
    expect(row().props.importantForAccessibility).toBe('no');
    for (const name of [
        'Open conversation: Test conversation',
        'Share conversation: Test conversation',
        'Delete conversation: Test conversation',
    ])
        expect(control(name).accessibilityRole).toBe('button');
    expect(control('Open conversation: Test conversation').accessibilityState.selected).toBe(true);
    expect(control('Open conversation: Test conversation').activeOpacity).toBe(
        row().props.activeOpacity
    );
});
it('stands each saved chat on the shared list row height, with nothing inside raising it', () => {
    expect(flatStyle(row().props.style).minHeight).toBe(listRowHeight);
    expect(innerFloor(row())).toBeLessThanOrEqual(listRowHeight);
});
function texts(node: any): string[] {
    if (typeof node === 'string') return [node];
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(texts);
    return texts(node.props?.children);
}
it('reads a time whose zone is stated as an offset', () => {
    expect(texts(row())).not.toContain('Invalid Date');
});
it('opening the title selects once and stops propagation; row whitespace still opens', () => {
    const e = event();
    control('Open conversation: Test conversation').onPress(e);
    expect(e.stopPropagation).toHaveBeenCalledTimes(1);
    expect(mockSelect.mock.calls).toEqual([['fixture']]);
    row().props.onPress();
    expect(mockSelect).toHaveBeenCalledTimes(2);
});
it('share preserves session/address, opens the system sheet and does not open the conversation', async () => {
    const e = event();
    control('Share conversation: Test conversation').onPress(e);
    await mockHarness.flush();
    expect(e.stopPropagation).toHaveBeenCalledTimes(1);
    expect(mockShare).toHaveBeenCalledWith({ session_id: 'fixture', address: 'test-only-address' });
    expect(mockSystemShare).toHaveBeenCalledWith({
        url: 'https://tao.app/savant/share/fixture-link',
    });
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
});
it('delete opens confirmation without deleting or opening; only confirmation deletes', async () => {
    const e = event();
    control('Delete conversation: Test conversation').onPress(e);
    expect(e.stopPropagation).toHaveBeenCalledTimes(1);
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    const actions = mockAlert.mock.calls[0][2];
    expect(actions[0]).toEqual({ text: 'Cancel', style: 'cancel' });
    await actions[1].onPress();
    await mockHarness.flush();
    expect(mockDelete).toHaveBeenCalledWith({
        session_id: 'fixture',
        address: 'test-only-address',
    });
    expect(mockNewChat).toHaveBeenCalledTimes(1);
    expect(find(mockHarness.output, n => n.type === 'List')).toBeUndefined();
});

it('marks a pending share busy and disabled, then restores the action', async () => {
    let finish!: (value: { share_id: string }) => void;
    mockShare.mockImplementationOnce(
        () =>
            new Promise(resolve => {
                finish = resolve;
            })
    );
    control('Share conversation: Test conversation').onPress(event());
    mockHarness.render();
    expect(control('Share conversation: Test conversation').disabled).toBe(true);
    expect(control('Share conversation: Test conversation').accessibilityState).toEqual({
        disabled: true,
        busy: true,
    });
    finish({ share_id: 'fixture-link' });
    await mockHarness.flush();
    expect(control('Share conversation: Test conversation').accessibilityState).toEqual({
        disabled: false,
        busy: false,
    });
});

describe('whose chats it lists', () => {
    it('lists nothing for an account another address is signed in to Savant as', async () => {
        mockHarness.unmount();
        mockFetchSessions.mockClear();
        mockAuthAddress = 'another-address';
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            SessionHistory({ onSelectSession: mockSelect, onNewChat: mockNewChat }, null)
        );
        await mockHarness.flush();
        expect(mockFetchSessions).not.toHaveBeenCalled();
        expect(find(mockHarness.output, n => n.type === 'List')).toBeUndefined();

        // Asked to refresh from outside, it still loads nothing.
        await mockHandle!.refreshSessions();
        expect(mockFetchSessions).not.toHaveBeenCalled();
    });

    it("loads the new account's chats when the account changes, and drops them when its sign-in is not for it", async () => {
        expect(mockFetchSessions.mock.calls).toEqual([['test-only-address']]);
        mockAddress = 'second-address';
        mockAuthAddress = 'second-address';
        mockHarness.render();
        await mockHarness.flush();
        expect(mockFetchSessions.mock.calls).toEqual([['test-only-address'], ['second-address']]);

        mockAuthAddress = 'test-only-address';
        mockHarness.render();
        await mockHarness.flush();
        expect(mockFetchSessions).toHaveBeenCalledTimes(2);
        expect(find(mockHarness.output, n => n.type === 'List')).toBeUndefined();
    });
});

describe('its title', () => {
    it('is the shared screen header, at the size of every other screen title', () => {
        const header = find(mockHarness.output, n => n.type === 'Header').props;
        expect(header.title).toBe('Chats');
        expect(typeof header.onBack).toBe('function');
        expect(header.actions.props).toMatchObject({ icon: 'compose', label: 'New chat' });
        // No title of its own drawn beside it, at a size of its own.
        expect(
            find(mockHarness.output, n => n.type === 'Text' && n.props.children === 'Chats')
        ).toBeUndefined();
    });
});
