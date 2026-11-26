import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<React.ReactElement>;
let mockWalletHook: { activeWallet: { address: string } | null } = {
    activeWallet: { address: '5Wallet' },
};

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});

jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWalletHook }));
let mockNavReady = false;
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
jest.mock('@/src/navigation/navigationRef', () => ({
    navigationRef: { isReady: () => mockNavReady, navigate: mockNavigate, dispatch: mockDispatch },
}));
jest.mock('@react-navigation/native', () => ({
    StackActions: {
        // Carries merge through, so a merge:true sneaking in fails the exact-params pins.
        popTo: (name: string, params: unknown, options?: { merge?: boolean }) => ({
            type: 'POP_TO',
            payload: {
                name,
                params,
                ...(options?.merge !== undefined && { merge: options.merge }),
            },
        }),
    },
}));
jest.mock('@/src/components/AccountSheet', () => ({ AccountSheet: () => null }));
jest.mock('@/src/components/ReceiveModal', () => ({ ReceiveModal: () => null }));

const { ActionModalProvider } =
    require('@/src/contexts/ActionModalContext') as typeof import('@/src/contexts/ActionModalContext');

describe('ActionModalProvider send routing', () => {
    const api = () =>
        (mockHarness.output as unknown as { props: { value: { openSend: () => void } } }).props
            .value;

    beforeEach(async () => {
        mockNavigate.mockClear();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => ActionModalProvider({ children: null }));
        await mockHarness.flush();
    });

    afterEach(() => {
        mockHarness.unmount();
        mockNavReady = false;
    });

    it('opens the Send page over the screen it is asked from', () => {
        mockNavReady = true;
        api().openSend();
        expect(mockNavigate).toHaveBeenCalledTimes(1);
        expect(mockNavigate).toHaveBeenCalledWith('Send', undefined, { pop: true });
    });

    it('does nothing before navigation is ready', () => {
        api().openSend();
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});

describe('ActionModalProvider swap routing', () => {
    const api = () =>
        (mockHarness.output as unknown as { props: { value: typeof swapApi } }).props.value;
    const swapApi = { openSwap: (_request?: Record<string, unknown>) => {} };

    beforeEach(async () => {
        mockNavReady = true;
        mockDispatch.mockClear();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => ActionModalProvider({ children: null }));
        await mockHarness.flush();
    });

    afterEach(() => {
        mockHarness.unmount();
        mockNavReady = false;
    });

    it('returns to the one Main and opens the pair, replacing the old one whole', () => {
        api().openSwap({ source: { kind: 'free' } });
        expect(mockDispatch).toHaveBeenCalledTimes(1);
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'POP_TO',
            payload: {
                name: 'Main',
                params: {
                    screen: 'Swap',
                    params: { requestId: 1, source: { kind: 'free' } },
                },
            },
        });
        // A bare open carries no stale pair — popTo without merge replaces the params
        // whole — and every request is stamped fresh.
        api().openSwap();
        expect(mockDispatch).toHaveBeenLastCalledWith({
            type: 'POP_TO',
            payload: { name: 'Main', params: { screen: 'Swap', params: { requestId: 2 } } },
        });
    });

    it('does nothing before navigation is ready', () => {
        mockNavReady = false;
        api().openSwap({});
        expect(mockDispatch).not.toHaveBeenCalled();
    });
});
