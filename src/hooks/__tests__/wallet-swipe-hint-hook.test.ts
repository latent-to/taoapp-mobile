import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockState = {
    seen: false,
    loaded: true,
    focused: true,
    screenReader: false as boolean | null,
};
const mockSet = jest.fn();
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
jest.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockState.focused }));
jest.mock('@/src/hooks/useLiveAccessibility', () => ({
    useLiveAccessibility: () => ({ reduceMotion: false, screenReader: mockState.screenReader }),
}));
jest.mock('@/src/lib/launch-reveal', () => ({
    isLaunchRevealShowing: () => false,
    subscribeLaunchRevealShowing: () => () => undefined,
}));
jest.mock('@/src/lib/preference-store', () => ({
    usePreference: () => mockState.seen,
    usePreferenceLoaded: () => mockState.loaded,
    createPreferenceStore: () => ({}),
}));
jest.mock('@/src/lib/wallet/swipe-hint', () => ({
    ...jest.requireActual('@/src/lib/wallet/swipe-hint'),
    walletSwipeHintSeenStore: {
        set: (value: boolean) => mockSet(value),
        getCached: () => mockState.seen,
    },
}));
const { useWalletSwipeHint, LIST_MOVING_TIMEOUT_MS } = require('../useWalletSwipeHint');

const input = {
    firstNetuid: 7,
    assetsTab: true,
    pageBlocked: false,
    refreshing: false,
    sheetOpen: false,
    actionsOffered: true,
    rowInView: true,
};
const hint = () => mockHarness.output;
const render = () => mockHarness.render(() => useWalletSwipeHint(input));

beforeEach(() => {
    jest.useFakeTimers();
    mockSet.mockReset();
    Object.assign(mockState, { seen: false, loaded: true, focused: true, screenReader: false });
    mockHarness = new ReactHookHarness();
    render();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});
const settle = () => {
    jest.runOnlyPendingTimers();
    render();
};

describe('useWalletSwipeHint', () => {
    it('names the first position once the list has been still, and marks it seen when done', () => {
        expect(hint().peekNetuid).toBeNull();
        settle();
        expect(hint().peekNetuid).toBe(7);
        hint().onPeekDone(true);
        render();
        expect(hint().peekNetuid).toBeNull();
        expect(mockSet).toHaveBeenCalledWith(true);
    });

    it('takes the peek back when a finger takes the list, and waits for it to be let go', () => {
        settle();
        hint().onListMoving();
        render();
        expect(hint().peekNetuid).toBeNull();
        settle();
        expect(hint().peekNetuid).toBeNull();
        hint().onListSettled();
        render();
        settle();
        expect(hint().peekNetuid).toBe(7);
    });

    it('waits out a fling: a release the list coasts on from is not stillness', () => {
        hint().onListMoving();
        render();
        hint().onListSettled();
        hint().onListMoving();
        render();
        settle();
        expect(hint().peekNetuid).toBeNull();
        hint().onListSettled();
        render();
        settle();
        expect(hint().peekNetuid).toBe(7);
    });

    it("does not wait forever for a coast's end that never comes", () => {
        hint().onListMoving();
        render();
        jest.advanceTimersByTime(LIST_MOVING_TIMEOUT_MS - 1);
        render();
        expect(hint().peekNetuid).toBeNull();
        jest.advanceTimersByTime(1);
        render();
        settle();
        expect(hint().peekNetuid).toBe(7);
    });

    it('starts every visit with the list at rest', () => {
        hint().onListMoving();
        render();
        mockState.focused = false;
        render();
        mockState.focused = true;
        render();
        jest.advanceTimersByTime(LIST_MOVING_TIMEOUT_MS / 2);
        render();
        expect(hint().peekNetuid).toBe(7);
    });

    it('does not replay a hint cut short in the same visit, nor count it as seen', () => {
        settle();
        hint().onPeekDone(false);
        render();
        settle();
        expect(hint().peekNetuid).toBeNull();
        expect(mockSet).not.toHaveBeenCalled();
        mockState.focused = false;
        render();
        mockState.focused = true;
        render();
        settle();
        expect(hint().peekNetuid).toBe(7);
    });

    it('counts as seen without playing when a screen reader is on', () => {
        mockState.screenReader = true;
        render();
        settle();
        expect(hint().peekNetuid).toBeNull();
        expect(mockSet).toHaveBeenCalledWith(true);
    });

    it('marks it seen at the first open by hand', () => {
        hint().onManualOpen();
        expect(mockSet).toHaveBeenCalledWith(true);
    });
});
