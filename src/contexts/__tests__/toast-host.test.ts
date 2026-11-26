import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockState: any;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useCallback: (f: (...a: never[]) => unknown, d: readonly unknown[]) =>
        mockHarness.useCallback(f, d),
    useMemo: (f: () => unknown, d: readonly unknown[]) => mockHarness.useMemo(f, d),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useContext: () => mockState,
}));
jest.mock('@/src/components/Toast', () => ({ Toast: 'Toast' }));
const mockOpenActivity = jest.fn();
jest.mock('@/src/navigation/open-activity', () => ({
    askToOpenActivity: (hash: string) => mockOpenActivity(hash),
}));
const { ToastProvider, ToastHost } = require('../ToastContext');
let now: number;
const render = () => {
    mockHarness.render(() => ToastProvider({ children: null }));
    mockState = mockHarness.output.props.children.props.value;
};
const show = (message: string, options?: object) => {
    mockHarness.output.props.value.showToast(message, options);
    render();
};
const host = () => ToastHost();
beforeEach(() => {
    jest.useFakeTimers();
    now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    mockHarness = new ReactHookHarness();
    render();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
    jest.restoreAllMocks();
});
it('a showing error toast is not displaced by ordinary news; the newcomer waits it out', () => {
    show('Transfer did not happen: no funds', { type: 'error' });
    expect(host().props.message).toBe('Transfer did not happen: no funds');
    show('Address copied');
    // The verdict keeps its stage for the full resting time.
    expect(host().props.message).toBe('Transfer did not happen: no funds');
    now = 9001;
    jest.runOnlyPendingTimers();
    render();
    expect(host().props.message).toBe('Address copied');
    expect(host().props.visible).toBe(true);
    // A fresher error still replaces an older one at once.
    show('Second failure', { type: 'error' });
    expect(host().props.message).toBe('Second failure');
});

it('a verdict waiting behind an error is not given up for ordinary news', () => {
    show('Swap did not happen: slippage', { type: 'error' });
    show('Transfer confirmed: 1 τ to Bob', { verdict: true });
    show('Address copied');
    now = 9001;
    jest.runOnlyPendingTimers();
    render();
    expect(host().props.message).toBe('Transfer confirmed: 1 τ to Bob');
});

it('an error and the news after it in one tick: the error still holds its stage', () => {
    const { showToast } = mockHarness.output.props.value;
    showToast('Swap did not happen: slippage', { type: 'error' });
    showToast('Address copied');
    render();
    expect(host().props.message).toBe('Swap did not happen: slippage');
});

it('keeps the provider deadline and never resurrects an expired toast', () => {
    show('Copied');
    expect(host().props.duration).toBe(2500);
    expect(host().props.expiresAt).toBe(3500);
    now = 3501;
    expect(host()).toBeNull();
});
it('an old hide animation cannot dismiss a newer toast', () => {
    show('Old');
    const oldHide = host().props.onHide;
    show('New');
    oldHide();
    render();
    expect(host().props.visible).toBe(true);
    expect(host().props.message).toBe('New');
    host().props.onHide();
    render();
    expect(host().props.visible).toBe(false);
});
it('loading remains indefinite; its replacement gets its own deadline and stable public API', () => {
    const api = mockHarness.output.props.value;
    show('Loading', { loading: true });
    now += 100000;
    expect(host().props.duration).toBe(0);
    expect(host().props.loading).toBe(true);
    show('Done');
    expect(host().props.duration).toBe(2500);
    expect(mockHarness.output.props.value).toBe(api);
});
it('hands out the toast id, and hideToast takes down exactly that toast', () => {
    const api = mockHarness.output.props.value;
    const finding = api.showToast('Finding kraken…', { type: 'info', loading: true });
    render();
    expect(host().props.visible).toBe(true);
    const newer = api.showToast('Currency set');
    render();
    expect(newer).toBeGreaterThan(finding);
    // A settled lookup hides its own toast by id; a stale id never touches a newer toast.
    api.hideToast(finding);
    render();
    expect(host().props.visible).toBe(true);
    expect(host().props.message).toBe('Currency set');
    api.hideToast(newer);
    render();
    expect(host().props.visible).toBe(false);
    // Hiding by id goes through the same stable API object the consumers memoize on.
    expect(mockHarness.output.props.value).toBe(api);
});

it("a transaction's toast opens its Activity row; any other opens nothing", () => {
    const hash = `0x${'ef'.repeat(32)}`;
    show('Address copied');
    expect(host().props.onOpen).toBeUndefined();
    expect(host().props).not.toHaveProperty('activity');

    show('Transfer confirmed', { verdict: true, activity: hash });
    host().props.onOpen();
    expect(mockOpenActivity).toHaveBeenCalledWith(hash);
});

it('a verdict waiting behind an error keeps its way to Activity', () => {
    const hash = `0x${'12'.repeat(32)}`;
    show('Transfer did not happen: no funds', { type: 'error' });
    show('Swap confirmed', { verdict: true, activity: hash });
    now += 8000;
    jest.advanceTimersByTime(8000);
    render();
    expect(host().props.message).toBe('Swap confirmed');
    host().props.onOpen();
    expect(mockOpenActivity).toHaveBeenLastCalledWith(hash);
});

it('gives no chevron to a toast whose row the chain could not name', () => {
    show('Transfer confirmed', { verdict: true, activity: '' });
    expect(host().props.onOpen).toBeUndefined();
    show('Transfer confirmed', { verdict: true, activity: '0x1234' });
    expect(host().props.onOpen).toBeUndefined();
});
