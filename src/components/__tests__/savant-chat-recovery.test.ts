import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockStream = jest.fn();
const mockFallback = jest.fn();
const mockToken = jest.fn(async () => 'test-token');
let mockAuthed = false;
let mockConnected = false;
let mockAddress = 'test-account';
let mockAuthAddress = 'test-account';
const mockRefreshAuth = jest.fn(async () => {});
const mockAuthenticate = jest.fn();
let mockHandle: any;
const mockAnimation = () => ({ start: () => {}, stop: () => {} });
let mockReducedMotion = true;
/** The spinner's loops: each started one, and whether it has been stopped. */
const mockLoops: { stopped: boolean }[] = [];
const mockLoop = () => {
    const loop = { stopped: false };
    return {
        start: () => mockLoops.push(loop),
        stop: () => {
            loop.stopped = true;
        },
    };
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    forwardRef: (fn: unknown) => fn,
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useCallback: (f: (...args: never[]) => unknown, d: readonly unknown[]) =>
        mockHarness.useCallback(f, d),
    useMemo: (f: () => unknown, d: readonly unknown[]) => mockHarness.useMemo(f, d),
    useEffect: (f: () => void, d: readonly unknown[]) => mockHarness.useEffect(f, d),
    useImperativeHandle: (_ref: unknown, f: () => unknown) => {
        mockHandle = f();
    },
}));
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    FlatList: 'List',
    ScrollView: 'Scroll',
    TouchableOpacity: 'Button',
    TextInput: 'Input',
    KeyboardAvoidingView: 'Keyboard',
    RefreshControl: 'Refresh',
    StyleSheet: { create: (v: unknown) => v },
    Platform: { OS: 'ios' },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    Alert: { alert: jest.fn() },
    Share: { share: jest.fn() },
    Animated: {
        Value: class {
            setValue() {}
            interpolate() {
                return 0;
            }
        },
        timing: mockAnimation,
        loop: mockLoop,
        View: 'Animated',
    },
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => mockReducedMotion }));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').getModeLayout(),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        isConnected: mockConnected || mockAuthed,
        signMessage: jest.fn(),
        address: mockConnected || mockAuthed ? mockAddress : null,
        wallets: [],
    }),
}));
jest.mock('@/src/hooks/use-auth-status', () => ({
    useAuthStatus: () => ({
        authenticated: mockAuthed,
        address: mockAuthed ? mockAuthAddress : null,
        refresh: mockRefreshAuth,
        authenticate: mockAuthenticate,
        logout: jest.fn(),
    }),
}));
jest.mock('@/src/lib/auth-service', () => ({
    isAuthenticatedForAddress: (a: any, b: string) => a.authenticated && a.address === b,
}));
jest.mock('@/src/lib/auth-storage', () => ({
    getAuthTokenForAddress: (...args: unknown[]) => mockToken(...(args as [])),
}));
jest.mock('@/src/contexts/action-modals', () => ({ useActionModals: () => ({}) }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/lib/savant-light', () => ({ holdSavantLight: () => () => {} }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'HeaderButton' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'Loading' }));
jest.mock('../savant/ChatMessage', () => ({ ChatMessage: 'Message' }));
jest.mock('../savant/AskSavantField', () => ({ AskSavantField: 'Ask' }));
jest.mock('@/src/lib/tao-api-service', () => ({
    sendChatMessage: (...a: unknown[]) => mockFallback(...a),
    createMCPSession: jest.fn(async () => ({ session_id: 'created' })),
    saveMCPSessionMessage: jest.fn(),
}));
jest.mock('@/src/lib/mcp-client', () => ({
    streamChatMessage: (...a: unknown[]) => mockStream(...a),
}));
const { ChatInterface } = require('../savant/ChatInterface');
function find(n: any, p: (v: any) => boolean): any {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.map(c => find(c, p)).find(Boolean);
    return p(n) ? n : find(n.props?.children, p);
}
let props: any;
const render = () => mockHarness.render(() => ChatInterface(props, null));
const send = (q: string) => find(mockHarness.output, n => n.type === 'Ask').props.onSend(q);
const messages = () => find(mockHarness.output, n => n.type === 'List').props.data;
function retry() {
    const footer = find(mockHarness.output, n => n.type === 'List').props.ListFooterComponent();
    return find(
        footer,
        n => n.props?.accessibilityLabel === 'Retry failed question'
    ).props.onPress();
}
beforeEach(() => {
    jest.clearAllMocks();
    mockAuthed = false;
    mockConnected = false;
    mockAddress = 'test-account';
    mockAuthAddress = 'test-account';
    mockToken.mockReset().mockResolvedValue('test-token');
    mockRefreshAuth.mockReset().mockResolvedValue(undefined);
    mockAuthenticate.mockReset();
    props = {};
    mockReducedMotion = true;
    mockLoops.length = 0;
    mockHarness = new ReactHookHarness();
    (globalThis as any).window = { crypto: { getRandomValues: (a: Uint32Array) => a.fill(1) } };
    mockStream.mockReset().mockRejectedValue(new Error('offline'));
    mockFallback.mockReset().mockRejectedValue(new Error('offline'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    render();
});
afterEach(() => {
    mockHarness.unmount();
    jest.restoreAllMocks();
});
it('keeps first failed question visible and retries once without duplicating its bubble or context', async () => {
    await send('Failed exact question');
    await mockHarness.flush();
    expect(
        messages()
            .filter((m: any) => m.role === 'user')
            .map((m: any) => m.content)
    ).toEqual(['Failed exact question']);
    mockStream.mockResolvedValue({ success: true, data: { content: 'Recovered' } });
    retry();
    retry();
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
        'Failed exact question',
        'Failed exact question',
    ]);
    expect(
        mockStream.mock.calls[1][0].initial_context.messages.some(
            (m: any) => m.content === 'Failed exact question'
        )
    ).toBe(false);
    expect(messages().filter((m: any) => m.role === 'user')).toHaveLength(1);
    expect(messages().at(-1).content).toBe('Recovered');
});
it('retries Q2, keeps Q0 and its answer, and never re-sends Q0', async () => {
    mockStream.mockResolvedValueOnce({ success: true, data: { content: 'Answer zero' } });
    await send('Q0');
    await mockHarness.flush();
    await send('Q2');
    await mockHarness.flush();
    retry();
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual(['Q0', 'Q2', 'Q2']);
    expect(messages().map((m: any) => m.content)).toContain('Answer zero');
    expect(
        messages()
            .filter((m: any) => m.role === 'user')
            .map((m: any) => m.content)
    ).toEqual(['Q0', 'Q2']);
});
it.each(['loading', 'failed'])(
    'history %s hides input and suggestions and does not auto-submit',
    async historyStatus => {
        const staleSend = find(mockHarness.output, n => n.type === 'Ask').props.onSend;
        props = { historyStatus, autoSubmitQuery: 'Should wait', autoSubmitNonce: 1 };
        render();
        expect(find(mockHarness.output, n => n.type === 'Ask')).toBeUndefined();
        expect(find(mockHarness.output, n => n.type === 'Loading').props.status).toBe(
            historyStatus
        );
        // Actual saved-history selection remounts the instance; an old sender is dead.
        mockHarness.unmount();
        await staleSend('Old callback');
        expect(mockStream).not.toHaveBeenCalled();
    }
);
it('does not start fallback or publish failure after the chat is replaced', async () => {
    let reject!: (e: Error) => void;
    mockStream.mockReturnValueOnce(
        new Promise((_r, no) => {
            reject = no;
        })
    );
    const pending = send('Leaving');
    mockHarness.unmount();
    reject(new Error('late'));
    await pending;
    expect(mockFallback).not.toHaveBeenCalled();
});

it('saves a completed old turn to its original session after replacement', async () => {
    mockAuthed = true;
    render();
    mockHandle.setSessionId('saved-original');
    let resolve!: (v: unknown) => void;
    mockStream.mockReturnValueOnce(
        new Promise(yes => {
            resolve = yes;
        })
    );
    const pending = send('Old session question');
    await Promise.resolve();
    await Promise.resolve();
    mockHarness.unmount();
    resolve({ success: true, data: { content: 'Old session answer' } });
    await pending;
    const api = require('@/src/lib/tao-api-service');
    expect(api.createMCPSession).not.toHaveBeenCalled();
    expect(api.saveMCPSessionMessage).toHaveBeenCalled();
    expect(
        api.saveMCPSessionMessage.mock.calls.every(
            (call: any[]) => call[0].session_id === 'saved-original'
        )
    ).toBe(true);
});

it('rejects a duplicate retry whose auth check resolves after the first retry succeeded', async () => {
    mockAuthed = true;
    render();
    await send('Only failed question');
    await mockHarness.flush();
    let release!: (v: string) => void;
    const delayed = new Promise<string>(yes => {
        release = yes;
    });
    mockToken.mockResolvedValueOnce('test-token').mockReturnValueOnce(delayed);
    mockStream.mockResolvedValue({ success: true, data: { content: 'Recovered once' } });
    retry();
    retry();
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
        'Only failed question',
        'Only failed question',
    ]);
    release('test-token');
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
        'Only failed question',
        'Only failed question',
    ]);
});

it.each(['success', 'failure'])('rejects stale retry after newer question %s', async outcome => {
    mockAuthed = true;
    render();
    await send('Old failed question');
    await mockHarness.flush();
    let release!: (v: string) => void;
    mockToken.mockReturnValueOnce(
        new Promise<string>(yes => {
            release = yes;
        })
    );
    retry();
    if (outcome === 'success')
        mockStream.mockResolvedValue({ success: true, data: { content: 'New answer' } });
    await send('New question');
    await mockHarness.flush();
    release('test-token');
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
        'Old failed question',
        'New question',
    ]);
    expect(
        messages()
            .filter((m: any) => m.role === 'user')
            .map((m: any) => m.content)
    ).toEqual(['Old failed question', 'New question']);
    if (outcome === 'failure') {
        retry();
        await mockHarness.flush();
        expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
            'Old failed question',
            'New question',
            'New question',
        ]);
    }
});

it('rejects duplicate retry even when the first retry fails again', async () => {
    mockAuthed = true;
    render();
    await send('Same failed question');
    await mockHarness.flush();
    let release!: (v: string) => void;
    const delayed = new Promise<string>(yes => {
        release = yes;
    });
    mockToken.mockResolvedValueOnce('test-token').mockReturnValueOnce(delayed);
    retry();
    retry();
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
        'Same failed question',
        'Same failed question',
    ]);
    release('test-token');
    await mockHarness.flush();
    expect(mockStream.mock.calls.map(c => c[0].query)).toEqual([
        'Same failed question',
        'Same failed question',
    ]);
});

// Each awaited boundary revokes NEW side effects on replacement. Completed turns
// remain covered separately: their saves are intentionally allowed to finish.
it('revokes delayed auth, expiry, stream, fallback and sign-in effects on replacement', async () => {
    for (const stage of ['preflight', 'token', 'expiry', 'stream-empty', 'terminal', 'sign-in']) {
        mockHarness.unmount();
        jest.clearAllMocks();
        mockToken.mockReset().mockResolvedValue('test-token');
        mockRefreshAuth.mockReset().mockResolvedValue(undefined);
        mockStream.mockReset().mockRejectedValue(new Error('offline'));
        mockFallback.mockReset().mockRejectedValue(new Error('offline'));
        mockAuthed = stage !== 'sign-in';
        mockConnected = true;
        mockHarness = new ReactHookHarness();
        render();
        let finish!: (value: any) => void;
        let fail!: (error: Error) => void;
        const gate = new Promise<any>((resolve, reject) => {
            finish = resolve;
            fail = reject;
        });
        if (stage === 'preflight') mockToken.mockReturnValueOnce(gate);
        if (stage === 'token')
            mockToken.mockResolvedValueOnce('test-token').mockReturnValueOnce(gate);
        if (stage === 'expiry') {
            mockToken.mockResolvedValueOnce(null as any);
            mockRefreshAuth.mockReturnValueOnce(gate);
        }
        if (stage === 'stream-empty') mockStream.mockReturnValueOnce(gate);
        if (stage === 'terminal') mockFallback.mockReturnValueOnce(gate);
        if (stage === 'sign-in') mockAuthenticate.mockReturnValueOnce(gate);
        const pending =
            stage === 'sign-in'
                ? find(
                      find(mockHarness.output, n => n.type === 'Header').props.actions,
                      n => n.props?.testID === 'savant-sign-in'
                  ).props.onPress()
                : send(`Leaving during ${stage}`);
        await mockHarness.flush();
        if (stage === 'terminal') expect(mockFallback).toHaveBeenCalledTimes(1);
        if (stage === 'stream-empty') expect(mockStream).toHaveBeenCalledTimes(1);
        if (stage === 'token') expect(mockToken).toHaveBeenCalledTimes(2);
        if (stage === 'expiry') expect(mockRefreshAuth).toHaveBeenCalledTimes(2);
        if (stage === 'sign-in') expect(mockAuthenticate).toHaveBeenCalledTimes(1);
        const streamCalls = mockStream.mock.calls.length;
        const fallbackCalls = mockFallback.mock.calls.length;
        mockHarness.unmount();
        if (stage === 'terminal' || stage === 'sign-in') fail(new Error('late failure'));
        else finish(stage === 'stream-empty' ? { success: false } : 'test-token');
        await pending;
        expect(mockStream).toHaveBeenCalledTimes(streamCalls);
        expect(mockFallback).toHaveBeenCalledTimes(fallbackCalls);
        expect(require('react-native').Alert.alert).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    }
});

describe('the account a turn belongs to', () => {
    const api = () => require('@/src/lib/tao-api-service');

    it('saves a turn as the account that asked, with the token its answer was asked with', async () => {
        mockAuthed = true;
        render();
        mockToken
            .mockReset()
            .mockResolvedValueOnce('token-at-ask')
            .mockResolvedValueOnce('token-at-ask')
            .mockResolvedValue('token-signed-in-later');
        let answer!: (value: unknown) => void;
        mockStream.mockReturnValueOnce(
            new Promise(yes => {
                answer = yes;
            })
        );
        const asked = send('Question');
        await mockHarness.flush();
        // Another account becomes the active one and signs in while the answer is on its way.
        mockAddress = 'other-account';
        mockAuthAddress = 'other-account';
        render();
        answer({ success: true, data: { content: 'Answer' } });
        await asked;
        await mockHarness.flush();
        expect(
            (mockToken.mock.calls as unknown[][]).every(call => call[0] === 'test-account')
        ).toBe(true);
        expect(mockStream.mock.calls[0][0].auth_token).toBe('Bearer token-at-ask');
        expect(api().createMCPSession).toHaveBeenCalledWith(
            expect.objectContaining({ wallet_address: 'test-account', user_query: 'Question' }),
            'token-at-ask'
        );
        expect(api().saveMCPSessionMessage.mock.calls).toEqual([
            [
                expect.objectContaining({
                    session_id: 'created',
                    wallet_address: 'test-account',
                    role: 'user',
                }),
                'token-at-ask',
            ],
            [
                expect.objectContaining({
                    session_id: 'created',
                    wallet_address: 'test-account',
                    role: 'assistant',
                }),
                'token-at-ask',
            ],
        ]);
    });

    it('tells the host of a session it created only while it lives, and saves into it all the same', async () => {
        const onSessionCreated = jest.fn();
        mockAuthed = true;
        props = { onSessionCreated };
        render();
        mockStream.mockResolvedValueOnce({ success: true, data: { content: 'Answer' } });
        await send('Living question');
        await mockHarness.flush();
        expect(onSessionCreated.mock.calls).toEqual([['created']]);

        mockHarness.unmount();
        jest.clearAllMocks();
        mockHarness = new ReactHookHarness();
        render();
        let resolve!: (value: unknown) => void;
        mockStream.mockReturnValueOnce(
            new Promise(yes => {
                resolve = yes;
            })
        );
        const pending = send('Replaced question');
        await Promise.resolve();
        await Promise.resolve();
        mockHarness.unmount();
        resolve({ success: true, data: { content: 'Late answer' } });
        await pending;
        expect(api().createMCPSession).toHaveBeenCalledTimes(1);
        expect(onSessionCreated).not.toHaveBeenCalled();
        expect(api().saveMCPSessionMessage).toHaveBeenCalledTimes(2);
        expect(
            api().saveMCPSessionMessage.mock.calls.every(
                (call: any[]) => call[0].session_id === 'created'
            )
        ).toBe(true);
    });

    it('treats a Savant sign-in for another address as signed out: it reads no token and saves nothing', async () => {
        mockAuthed = true;
        mockAuthAddress = 'another-account';
        render();
        mockStream.mockResolvedValueOnce({ success: true, data: { content: 'Answer' } });
        await send('Question');
        await mockHarness.flush();
        expect(mockStream).toHaveBeenCalledTimes(1);
        expect(mockStream.mock.calls[0][0].auth_token).toBeUndefined();
        expect(mockToken).not.toHaveBeenCalled();
        expect(api().createMCPSession).not.toHaveBeenCalled();
        expect(api().saveMCPSessionMessage).not.toHaveBeenCalled();
    });

    it('checks the Savant sign-in again when the account changes', () => {
        mockConnected = true;
        render();
        const before = mockRefreshAuth.mock.calls.length;
        expect(before).toBeGreaterThan(0);
        render();
        expect(mockRefreshAuth).toHaveBeenCalledTimes(before);
        mockAddress = 'another-account';
        render();
        expect(mockRefreshAuth).toHaveBeenCalledTimes(before + 1);
    });
});

describe('what a question sends', () => {
    const typed = '  what is subnet zero?';

    it('streams the question exactly as typed, saying the app asks from the phone', async () => {
        mockStream.mockResolvedValueOnce({ success: true, data: { content: 'Answer' } });
        await send(typed);
        await mockHarness.flush();
        expect(mockStream).toHaveBeenCalledTimes(1);
        expect(mockStream.mock.calls[0][0]).toMatchObject({
            query: typed,
            client_context: 'mobile',
        });
    });

    it('falls back with the question exactly as typed, saying the app asks from the phone', async () => {
        mockFallback.mockResolvedValueOnce({ success: true, data: { response: 'Answer' } });
        await send(typed);
        await mockHarness.flush();
        expect(mockFallback).toHaveBeenCalledTimes(1);
        const [, question, request] = mockFallback.mock.calls[0];
        expect(question).toBe(typed);
        expect(request).toMatchObject({ client_context: 'mobile' });
    });
});

describe('Savant’s inline spinner', () => {
    /** Asks a question whose answer the test hands over when it says. */
    async function askAndHold() {
        let answer!: (value: unknown) => void;
        mockStream.mockReset().mockImplementation(() => new Promise(resolve => (answer = resolve)));
        mockAuthed = true;
        render();
        void send('Hold on');
        await mockHarness.flush();
        return async () => {
            answer({ success: true, data: { content: 'Here' } });
            await mockHarness.flush();
        };
    }

    it('never starts its loop under Reduce Motion', async () => {
        const finish = await askAndHold();
        expect(messages().at(-1).content).not.toBe('Here');
        expect(mockLoops).toEqual([]);
        await finish();
        expect(mockLoops).toEqual([]);
    });

    it('turns while an answer is on its way, and stops for good once it lands', async () => {
        mockReducedMotion = false;
        const finish = await askAndHold();
        expect(mockLoops).toEqual([{ stopped: false }]);
        await finish();
        expect(messages().at(-1).content).toBe('Here');
        // Stopped, and no loop started again behind it.
        expect(mockLoops).toEqual([{ stopped: true }]);
    });
});
