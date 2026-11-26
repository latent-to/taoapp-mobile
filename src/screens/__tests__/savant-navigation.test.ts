import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockRoute: any;
let mockWallet = { address: 'account-a' as string | null, isConnected: true };
let mockState: any;
const mockListeners = new Map<string, (event?: any) => void>();
const mockFetch = jest.fn();
const mockConsume = jest.fn();
const mockNavigation = {
    push: jest.fn(),
    popTo: jest.fn(),
    goBack: jest.fn(),
    setParams: jest.fn(),
    dispatch: jest.fn(),
    getState: () => mockState,
    addListener: (event: string, callback: () => void) => {
        mockListeners.set(event, callback);
        return () => mockListeners.delete(event);
    },
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useLayoutEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => mockRoute,
    CommonActions: {
        setParams: (params: unknown) => ({ type: 'SET_PARAMS', payload: { params } }),
    },
}));
jest.mock('react-native', () => ({
    View: 'View',
    StyleSheet: { create: (value: unknown) => value },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: { mcp: true }, generation: 1 }),
}));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/savant', () => ({ ChatInterface: 'Chat', SessionHistory: 'History' }));
jest.mock('@/src/lib/ask-savant', () => ({
    consumePendingSavantVisit: (...args: unknown[]) => mockConsume(...args),
    DEFAULT_ASK_SAVANT_ORIGIN: { screen: 'bittensor', subnet: null },
}));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchMCPSessionMessages: (...args: unknown[]) => mockFetch(...args),
}));

const { SavantScreen } = require('../SavantScreen') as typeof import('../SavantScreen');
const { SavantChatsScreen } =
    require('../SavantChatsScreen') as typeof import('../SavantChatsScreen');
let chat: ReactHookHarness<any>;
let list: ReactHookHarness<any>;
let chatRoute: any;
let listRoute: any;
const chatHandle = {
    loadMessages: jest.fn(),
    setSessionId: jest.fn(),
    clearMessages: jest.fn(),
    focusInput: jest.fn(),
};

function find(node: any, type: string): any {
    if (!node) return;
    if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean);
    if (node.type === type) return node;
    return find(node.props?.children, type);
}
const chatProps = () => find(chat.output, 'Chat').props;
const listProps = () => find(list.output, 'History').props;
/** Every chat the screen drew, render by render, with the account it was drawn for. */
let drawn: { address: string | null; key: string }[] = [];
function renderChat() {
    mockHarness = chat;
    mockRoute = chatRoute;
    chat.render(() => {
        const available = SavantScreen({}) as any;
        const output = available.type(available.props);
        drawn.push({ address: mockWallet.address, key: find(output, 'Chat').key });
        return output;
    });
    chatProps().ref.current = chatHandle;
}
function renderList() {
    mockHarness = list;
    mockRoute = listRoute;
    list.render(SavantChatsScreen);
}
function openList() {
    chatProps().onBack();
    const [, params] = mockNavigation.push.mock.calls.at(-1)!;
    listRoute = {
        key: `list-${mockNavigation.push.mock.calls.length}`,
        name: 'SavantChats',
        params,
    };
    mockState.routes.push(listRoute);
    mockState.index = mockState.routes.length - 1;
    renderList();
}
function deliverChoice() {
    const [name, params] = mockNavigation.popTo.mock.calls.at(-1)!;
    expect(name).toBe('SavantChat');
    chatRoute.params = params;
    list.unmount();
    mockState.routes.pop();
    mockState.index = mockState.routes.length - 1;
    renderChat();
}
function deferred() {
    let resolve!: (value: any) => void;
    const promise = new Promise(res => {
        resolve = res;
    });
    return { promise, resolve };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockReset().mockResolvedValue({ messages: [] });
    mockConsume.mockReset().mockReturnValue(null);
    mockListeners.clear();
    mockWallet = { address: 'account-a', isConnected: true };
    chatRoute = { key: 'chat', name: 'SavantChat' };
    mockState = { key: 'root', index: 1, routes: [{ key: 'main', name: 'Main' }, chatRoute] };
    chat = new ReactHookHarness();
    list = new ReactHookHarness();
    drawn = [];
    renderChat();
});
afterEach(() => {
    chat.unmount();
    list.unmount();
});

it('pushes the list with the current session and keeps the connected-only header button', () => {
    chatProps().onSessionCreated('saved');
    renderChat();
    openList();
    expect(mockNavigation.push).toHaveBeenCalledWith('SavantChats', {
        currentSessionId: 'saved',
        address: 'account-a',
    });
    expect(listProps().currentSessionId).toBe('saved');
    expect(list.output.type).toBe('ScreenWrapper');
    expect(chatProps().showBackButton).toBe(true);
    mockWallet = { address: null, isConnected: false };
    renderChat();
    expect(chatProps().showBackButton).toBe(false);
    chatProps().onBack();
    expect(mockNavigation.push).toHaveBeenCalledTimes(1);
});

it('returns a selected session through params, loads it once, and accepts the same choice again', async () => {
    mockFetch.mockResolvedValue({
        messages: [
            { message_id: 'm1', role: 'user', content: 'Hello', timestamp: '2026-10-10T00:00:00Z' },
        ],
        session_memory: { summary: 'remember' },
    });
    openList();
    listProps().onSelectSession('saved');
    expect(mockNavigation.popTo).toHaveBeenLastCalledWith('SavantChat', {
        chatAction: { nonce: 'list-1:1', address: 'account-a', sessionId: 'saved' },
    });
    deliverChoice();
    await chat.flush();
    // Even before the navigator applies setParams, the same delivery cannot replay.
    renderChat();
    mockListeners.get('focus')!();
    renderChat();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith({ session_id: 'saved', address: 'account-a' });
    expect(chatHandle.loadMessages).toHaveBeenCalledWith(
        [
            expect.objectContaining({
                id: 'm1',
                content: 'Hello',
                timestamp: new Date('2026-10-10T00:00:00Z'),
            }),
        ],
        { summary: 'remember' }
    );
    expect(chatHandle.setSessionId).toHaveBeenCalledWith('saved');
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ chatAction: undefined });
    openList();
    listProps().onSelectSession('saved');
    deliverChoice();
    await chat.flush();
    expect(mockFetch).toHaveBeenCalledTimes(2);
});

it('returns New chat through params and remounts without mutating the old turn, including repeated choices', () => {
    for (let choice = 1; choice <= 2; choice++) {
        const previousKey = find(chat.output, 'Chat').key;
        openList();
        listProps().onNewChat();
        expect(mockNavigation.popTo).toHaveBeenLastCalledWith('SavantChat', {
            chatAction: { nonce: `list-${choice}:1`, address: 'account-a', sessionId: null },
        });
        deliverChoice();
        renderChat();
        expect(chatHandle.clearMessages).not.toHaveBeenCalled();
        expect(find(chat.output, 'Chat').key).not.toBe(previousKey);
    }
    expect(mockFetch).not.toHaveBeenCalled();
});

it.each(['chevron', 'stack back'])(
    'returns by %s without reloading, clearing or replacing the chat',
    async back => {
        chatProps().onSessionCreated('saved');
        renderChat();
        const before = find(chat.output, 'Chat');
        openList();
        renderChat();
        expect(find(chat.output, 'Chat').props.ref).toBe(before.props.ref);
        if (back === 'chevron') listProps().onBack();
        else mockNavigation.goBack(); // Both platform back and the stack gesture pop this route.
        list.unmount();
        mockState.routes.pop();
        mockState.index = mockState.routes.length - 1;
        mockListeners.get('focus')!();
        renderChat();
        await chat.flush();
        expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
        expect(mockNavigation.popTo).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
        expect(chatHandle.clearMessages).not.toHaveBeenCalled();
        expect(find(chat.output, 'Chat').key).toBe(before.key);
        expect(chatProps().ref).toBe(before.props.ref);
        openList();
        expect(listProps().currentSessionId).toBe('saved');
    }
);

it('keeps the list open when the same account loses its live signer (Ledger Bluetooth drop)', () => {
    openList();
    mockWallet.isConnected = false;
    renderList();
    expect(find(list.output, 'History')).toBeDefined();
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    list.unmount();
});

it('hides and closes the old account list immediately and rejects its late callbacks', () => {
    openList();
    const oldList = listProps();
    const oldCreated = chatProps().onSessionCreated;
    mockWallet.address = 'account-b';
    renderChat();
    renderList();
    expect(find(list.output, 'History')).toBeUndefined();
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    oldList.onSelectSession('old-session');
    oldCreated('old-session');
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    list.unmount();
    mockWallet.address = 'account-a';
    oldList.onNewChat();
    expect(mockNavigation.popTo).not.toHaveBeenCalled();
});

it('refreshes a mounted history when the underlying chat creates a session', () => {
    openList();
    const refresh = jest.fn();
    listProps().ref.current = { refreshSessions: refresh };
    chatProps().onSessionCreated('just-created');
    const action = mockNavigation.dispatch.mock.calls[0][0];
    expect(action).toEqual({
        type: 'SET_PARAMS',
        source: 'list-1',
        target: 'root',
        payload: { params: { currentSessionId: 'just-created', refreshNonce: 1 } },
    });
    listRoute.params = { ...listRoute.params, ...action.payload.params };
    renderList();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(listProps().currentSessionId).toBe('just-created');
});

it.each(['new chat', 'new selection', 'account roundtrip'])(
    'drops an old history response after %s',
    async intent => {
        const pending = deferred();
        mockFetch.mockReturnValueOnce(pending.promise);
        openList();
        listProps().onSelectSession('old-session');
        deliverChoice();
        if (intent === 'account roundtrip') {
            mockWallet.address = 'account-b';
            renderChat();
            mockWallet.address = 'account-a';
            renderChat();
        } else {
            openList();
            if (intent === 'new chat') listProps().onNewChat();
            else listProps().onSelectSession('new-session');
            deliverChoice();
            await chat.flush();
        }
        chatHandle.loadMessages.mockClear();
        chatHandle.setSessionId.mockClear();
        pending.resolve({ messages: [] });
        await chat.flush();
        expect(chatHandle.loadMessages).not.toHaveBeenCalled();
        expect(chatHandle.setSessionId).not.toHaveBeenCalled();
    }
);

it('preserves Ask-bar nonce delivery on focus and cancels an undelivered question on selection', () => {
    const visit = { query: 'same question', origin: { screen: 'metrics', subnet: null } };
    mockConsume.mockReturnValueOnce(visit).mockReturnValueOnce(visit);
    mockListeners.get('focus')!();
    renderChat();
    const firstNonce = chatProps().autoSubmitNonce;
    expect(chatProps().autoSubmitQuery).toBe('same question');
    chatProps().onAutoSubmitConsumed();
    renderChat();
    mockListeners.get('focus')!();
    renderChat();
    expect(chatProps().autoSubmitNonce).toBeGreaterThan(firstNonce);
    openList();
    listProps().onSelectSession('saved');
    deliverChoice();
    expect(chatProps().autoSubmitQuery).toBeUndefined();
});

it('keeps where the bar opened Savant from until the next visit, question or not', () => {
    const origin = { screen: 'swap', subnet: { netuid: 14, name: 'Taoshi' } };
    mockConsume.mockReturnValueOnce({ query: null, origin });
    mockListeners.get('focus')!();
    renderChat();
    expect(chatProps().suggestionOrigin).toEqual(origin);
    expect(chatProps().autoSubmitQuery).toBeUndefined();
    // A return from a page above delivers nothing: the origin stays.
    mockListeners.get('focus')!();
    renderChat();
    expect(chatProps().suggestionOrigin).toEqual(origin);
});

it('puts the caret in when opened without a question, whatever the visit carried', () => {
    mockConsume.mockReturnValueOnce({ query: null, origin: { screen: 'wallet', subnet: null } });
    mockListeners.get('focus')!();
    mockListeners.get('transitionEnd')!({ data: { closing: false } });
    expect(chatHandle.focusInput).toHaveBeenCalledTimes(1);
});

it('leaves the caret out when opened with a question, so the answer is not covered', () => {
    mockConsume.mockReturnValueOnce({
        query: 'What is a subnet?',
        origin: { screen: 'wallet', subnet: null },
    });
    mockListeners.get('focus')!();
    mockListeners.get('transitionEnd')!({ data: { closing: false } });
    expect(chatHandle.focusInput).not.toHaveBeenCalled();
});

it('opens on the Bittensor questions when nothing was delivered', () => {
    mockListeners.get('focus')!();
    renderChat();
    expect(chatProps().suggestionOrigin).toEqual({ screen: 'bittensor', subnet: null });
});

it('consumes but does not execute a choice delivered for another account', () => {
    chatRoute.params = { chatAction: { nonce: 'stale', address: 'account-b', sessionId: 'saved' } };
    renderChat();
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ chatAction: undefined });
    expect(mockFetch).not.toHaveBeenCalled();
    mockWallet.address = 'account-b';
    renderChat();
    expect(mockFetch).not.toHaveBeenCalled();
});

it('ignores a second history tap when the list is already the top route', () => {
    openList();
    chatProps().onBack();
    expect(mockNavigation.push).toHaveBeenCalledTimes(1);
});

it('shows a failed selected history, retries that session, and distinguishes an empty success', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    openList();
    listProps().onSelectSession('saved');
    deliverChoice();
    expect(chatProps().historyStatus).toBe('loading');
    await chat.flush();
    expect(chatProps().historyStatus).toBe('failed');
    expect(chatHandle.setSessionId).not.toHaveBeenCalled();
    chatProps().onRetryHistory();
    renderChat();
    expect(chatProps().historyStatus).toBe('loading');
    await chat.flush();
    expect(chatProps().historyStatus).toBeUndefined();
    expect(mockFetch.mock.calls).toEqual([
        [{ session_id: 'saved', address: 'account-a' }],
        [{ session_id: 'saved', address: 'account-a' }],
    ]);
    expect(chatHandle.loadMessages).toHaveBeenLastCalledWith([], undefined);
    expect(chatHandle.setSessionId).toHaveBeenLastCalledWith('saved');
    log.mockRestore();
});
it.each(['new chat', 'new selection', 'account roundtrip'])(
    'ignores a late history failure after %s',
    async intent => {
        let reject!: (reason: Error) => void;
        mockFetch.mockReturnValueOnce(
            new Promise((_resolve, fail) => {
                reject = fail;
            })
        );
        const oldCreated = chatProps().onSessionCreated;
        openList();
        listProps().onSelectSession('old');
        deliverChoice();
        if (intent === 'account roundtrip') {
            mockWallet.address = 'account-b';
            renderChat();
            mockWallet.address = 'account-a';
            renderChat();
        } else {
            openList();
            if (intent === 'new chat') listProps().onNewChat();
            else listProps().onSelectSession('new');
            deliverChoice();
            await chat.flush();
        }
        reject(new Error('late'));
        await chat.flush();
        expect(chatProps().historyStatus).toBeUndefined();
        oldCreated('obsolete');
        renderChat();
        openList();
        expect(listProps().currentSessionId).not.toBe('obsolete');
    }
);
it('retires the previous chat instance on selection but not on session creation', () => {
    const before = find(chat.output, 'Chat').key;
    chatProps().onSessionCreated('created');
    renderChat();
    expect(find(chat.output, 'Chat').key).toBe(before);
    openList();
    listProps().onSelectSession('saved');
    deliverChoice();
    expect(find(chat.output, 'Chat').key).not.toBe(before);
});

it('remounts the chat in the very render that shows another account, and never under one account', () => {
    renderChat();
    mockWallet.address = 'account-b';
    renderChat();
    renderChat();
    const keysOf = (address: string) =>
        new Set(drawn.filter(draw => draw.address === address).map(draw => draw.key));
    expect(keysOf('account-a').size).toBe(1);
    const [keyA] = keysOf('account-a');
    expect(drawn.find(draw => draw.address === 'account-b')!.key).not.toBe(keyA);
});

it('forgets the chosen session and an undelivered question when the account changes', () => {
    chatProps().onSessionCreated('saved');
    mockConsume.mockReturnValueOnce({
        query: 'asked as account a',
        origin: { screen: 'wallet', subnet: null },
    });
    mockListeners.get('focus')!();
    renderChat();
    expect(chatProps().autoSubmitQuery).toBe('asked as account a');
    mockWallet.address = 'account-b';
    renderChat();
    expect(chatProps().autoSubmitQuery).toBeUndefined();
    openList();
    expect(mockNavigation.push).toHaveBeenLastCalledWith('SavantChats', {
        currentSessionId: null,
        address: 'account-b',
    });
});
