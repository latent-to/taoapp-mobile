import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import {
    ALPHA_PRICE_FAST_POLL_MS,
    ALPHA_PRICE_RETRY_MS,
    ALPHA_PRICE_SLOW_POLL_MS,
    CHAIN_PRICE_FRESH_MS,
} from '@/src/lib/alpha-price-schedule';

type FeedValue = {
    chainAlphaPrices: Record<string, bigint> | null;
    chainPricesObservedAt: number | null;
    chainPricesLive: boolean;
    holdPriceUpdates: (holding: boolean) => void;
};
type Control = { acquire: () => void; release: () => void };
type Rendered = { props: { value: Control; children: { props: { value: FeedValue } } } };

let mockHarness: ReactHookHarness<Rendered>;
let mockGeneration = 1;
let mockSettledGeneration: number | null = 1;
let mockAppState = 'active';
let mockAppStateListener: ((state: string) => void) | null = null;
const mockGetAlphaPrices = jest.fn<Promise<Record<string, bigint>>, []>();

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
jest.mock('react-native', () => ({
    AppState: {
        get currentState() {
            return mockAppState;
        },
        addEventListener: (_event: string, listener: (state: string) => void) => {
            mockAppStateListener = listener;
            return { remove: () => undefined };
        },
    },
}));
// The arrival transition is over at once in a test.
jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        task();
        return { cancel: () => undefined };
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({ getAlphaPrices: mockGetAlphaPrices }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ walletReadSettledGeneration: mockSettledGeneration }),
}));

const { AlphaPricesProvider } =
    require('@/src/contexts/AlphaPricesContext') as typeof import('@/src/contexts/AlphaPricesContext');

const feed = () => mockHarness.output.props.children.props.value;
const control = () => mockHarness.output.props.value;
const render = () => mockHarness.render(() => AlphaPricesProvider({ children: null }) as never);
const calls = () => mockGetAlphaPrices.mock.calls.length;
const settle = () => mockHarness.flush();
const advance = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    await settle();
};

describe('the app-wide chain price feed', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
        jest.setSystemTime(1_000_000);
        mockHarness = new ReactHookHarness();
        mockGeneration = 1;
        mockSettledGeneration = 1;
        mockAppState = 'active';
        mockAppStateListener = null;
        mockGetAlphaPrices.mockReset();
        mockGetAlphaPrices.mockResolvedValue({ '1': 5n });
    });

    afterEach(() => {
        mockHarness.unmount();
        jest.useRealTimers();
    });

    it('waits for the wallet’s first answer before its first slow read', async () => {
        mockSettledGeneration = null;
        render();
        await settle();
        expect(calls()).toBe(0);

        mockSettledGeneration = 1;
        render();
        await settle();
        expect(calls()).toBe(1);
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(feed().chainPricesLive).toBe(true);
    });

    it('never hands out another network’s prices, not even for one render', async () => {
        render();
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });

        mockGeneration = 2;
        render();
        expect(feed().chainAlphaPrices).toBeNull();
        expect(feed().chainPricesLive).toBe(false);
    });

    it('reads at once when the swap form asks, and drops the slow reply still in flight', async () => {
        let resolveSlow: (prices: Record<string, bigint>) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise(resolve => {
                resolveSlow = resolve;
            })
        );
        render();
        expect(calls()).toBe(1);

        mockGetAlphaPrices.mockResolvedValueOnce({ '1': 7n });
        control().acquire();
        await settle();
        expect(calls()).toBe(2);
        expect(feed().chainAlphaPrices).toEqual({ '1': 7n });

        resolveSlow({ '1': 1n });
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 7n });
    });

    it('lets a slow read failing late leave the swap form’s newer prices standing', async () => {
        let failSlow: (error: Error) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                failSlow = reject;
            })
        );
        render();
        mockGetAlphaPrices.mockResolvedValueOnce({ '1': 7n });
        control().acquire();
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 7n });

        failSlow(new Error('timeout'));
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 7n });
        expect(feed().chainPricesLive).toBe(true);
    });

    it('does not restart the swap form’s reads when the wallet answers', async () => {
        mockSettledGeneration = null;
        render();
        control().acquire();
        await settle();
        expect(calls()).toBe(1);

        mockSettledGeneration = 1;
        render();
        await settle();
        expect(calls()).toBe(1);
    });

    it('retries a failed read soon on the swap form', async () => {
        render();
        control().acquire();
        await settle();
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        expect(feed().chainPricesLive).toBe(false);
        const before = calls();
        await advance(ALPHA_PRICE_RETRY_MS);
        expect(calls()).toBe(before + 1);
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(feed().chainPricesLive).toBe(true);
    });

    it('stops being live at once when a swap-form read fails, yet keeps valuing with its prices', async () => {
        render();
        control().acquire();
        await settle();
        const observedAt = feed().chainPricesObservedAt;
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        // Nothing is sized on it any more; the wallet and the watch still value with it, dated
        // by the read that produced it.
        expect(feed().chainPricesLive).toBe(false);
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(feed().chainPricesObservedAt).toBe(observedAt);
    });

    it('keeps the last prices through a failed slow read, aging out of live on their own', async () => {
        render();
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        await advance(ALPHA_PRICE_SLOW_POLL_MS);
        // The wallet keeps valuing at the chain's price, now no longer live.
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(feed().chainPricesLive).toBe(false);
    });

    it('reads at once on leaving the swap form with no price at all', async () => {
        mockGetAlphaPrices.mockRejectedValue(new Error('socket'));
        render();
        control().acquire();
        await settle();
        expect(feed().chainAlphaPrices).toBeNull();
        mockGetAlphaPrices.mockResolvedValue({ '1': 5n });
        const before = calls();
        control().release();
        await settle();
        expect(calls()).toBe(before + 1);
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
    });

    it('keeps the last prices when a swap-form read fails after the form was left', async () => {
        render();
        control().acquire();
        await settle();
        let failFast: (error: Error) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                failFast = reject;
            })
        );
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        control().release();
        await settle();
        failFast(new Error('socket'));
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
    });

    it('does not chase a failed read off the swap form', async () => {
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        render();
        await settle();
        expect(calls()).toBe(1);
        await advance(ALPHA_PRICE_RETRY_MS * 3);
        expect(calls()).toBe(1);
        await advance(ALPHA_PRICE_SLOW_POLL_MS);
        expect(calls()).toBe(2);
    });

    it('leaves the swap form without its pending retry', async () => {
        render();
        control().acquire();
        await settle();
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        const before = calls();

        control().release();
        await settle();
        // The one read owed to a wallet left with no live price; the form's retry is gone.
        expect(calls()).toBe(before + 1);
        await advance(ALPHA_PRICE_RETRY_MS * 3);
        expect(calls()).toBe(before + 1);
        await advance(ALPHA_PRICE_SLOW_POLL_MS);
        expect(calls()).toBe(before + 2);
    });

    it('lets go of a hold the swap form left behind, and of the tick it missed', async () => {
        render();
        control().acquire();
        await settle();
        feed().holdPriceUpdates(true);
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        const before = calls();

        control().release();
        await settle();
        // Still "held" by the form's finger, yet the whole app's slow tick reads.
        await advance(ALPHA_PRICE_SLOW_POLL_MS);
        expect(calls()).toBe(before + 1);
        // And the tick the form missed is not caught up afterwards.
        feed().holdPriceUpdates(false);
        await settle();
        expect(calls()).toBe(before + 1);
    });

    it('keeps a swap-form reply that lands after the form was left', async () => {
        render();
        await settle();
        let resolveFast: (prices: Record<string, bigint>) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise(resolve => {
                resolveFast = resolve;
            })
        );
        control().acquire();
        await settle();
        control().release();
        await settle();
        resolveFast({ '1': 9n });
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 9n });
    });

    it('reads as soon as the wallet answers, even right after leaving the swap form', async () => {
        mockSettledGeneration = null;
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        render();
        control().acquire();
        await settle();
        expect(calls()).toBe(1);
        expect(feed().chainAlphaPrices).toBeNull();

        control().release();
        await settle();
        mockSettledGeneration = 1;
        render();
        await settle();
        // The departure was taken while nothing could be read; it does not swallow the
        // first read the wallet's answer allows.
        expect(calls()).toBe(2);
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
    });

    it('reads at once after a quick leave and return, when its cadence next restarts', async () => {
        render();
        control().acquire();
        await settle();
        control().release();
        control().acquire();
        await settle();
        const before = calls();
        mockGeneration = 2;
        mockSettledGeneration = 2;
        render();
        await settle();
        expect(calls()).toBe(before + 1);
    });

    it('does not read under a finger when the swap form arrives, and reads when it lifts', async () => {
        render();
        await settle();
        const before = calls();
        feed().holdPriceUpdates(true);
        control().acquire();
        await settle();
        expect(calls()).toBe(before);
        feed().holdPriceUpdates(false);
        await settle();
        expect(calls()).toBe(before + 1);
    });

    it('holds a retry under a finger and runs it when the finger lifts', async () => {
        render();
        control().acquire();
        await settle();
        mockGetAlphaPrices.mockRejectedValueOnce(new Error('socket'));
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        const before = calls();
        feed().holdPriceUpdates(true);
        await advance(ALPHA_PRICE_RETRY_MS);
        expect(calls()).toBe(before);
        feed().holdPriceUpdates(false);
        await settle();
        expect(calls()).toBe(before + 1);
    });

    it('holds its clock under a finger and catches up when it lifts', async () => {
        render();
        control().acquire();
        await settle();
        const before = calls();
        feed().holdPriceUpdates(true);
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        expect(calls()).toBe(before);
        feed().holdPriceUpdates(false);
        await settle();
        expect(calls()).toBe(before + 1);
    });

    it('reads on every return to the app while the swap form is open', async () => {
        render();
        control().acquire();
        await settle();
        const before = calls();
        mockAppStateListener?.('inactive');
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(before + 1);
    });

    it('does not re-read on a return to the app while its slow read is fresh', async () => {
        render();
        await settle();
        expect(calls()).toBe(1);

        mockAppStateListener?.('inactive');
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(1);

        jest.setSystemTime(1_000_000 + ALPHA_PRICE_SLOW_POLL_MS + 1);
        mockAppStateListener?.('background');
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(2);
    });

    it('owes a read the app was away for, however fresh the last one is, once', async () => {
        render();
        await settle();
        mockAppStateListener?.('background');
        // The slow tick falls while the app is away: nothing is read, a read is owed.
        await advance(ALPHA_PRICE_SLOW_POLL_MS);
        expect(calls()).toBe(1);
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(2);
        // Paid: the next glance away and back costs nothing while the read is fresh.
        mockAppStateListener?.('inactive');
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(2);
    });

    it('owes a read cut short by the app going away', async () => {
        render();
        await settle();
        let resolveSlow: (prices: Record<string, bigint>) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise(resolve => {
                resolveSlow = resolve;
            })
        );
        // The slow tick: the last read is exactly one period old — not yet aged out.
        await advance(ALPHA_PRICE_SLOW_POLL_MS);
        expect(calls()).toBe(2);
        mockAppStateListener?.('background');
        resolveSlow({ '1': 2n });
        await settle();
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(3);
    });

    it('takes the app’s state as it is when it starts listening', async () => {
        mockAppState = 'background';
        render();
        await settle();
        expect(calls()).toBe(0);

        mockAppState = 'active';
        control().acquire();
        await settle();
        expect(calls()).toBe(1);
    });

    it('calls a spot live up to its freshness, and not live past it with no other render', async () => {
        render();
        await settle();
        const observedAt = feed().chainPricesObservedAt!;
        expect(observedAt).toBe(1_000_000);

        jest.advanceTimersByTime(CHAIN_PRICE_FRESH_MS);
        render();
        expect(feed().chainPricesLive).toBe(true);

        // Nothing renders the feed but its own deadline.
        await advance(1);
        expect(feed().chainPricesLive).toBe(false);
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(calls()).toBe(1);
    });

    it('leaves the read time alone through a glance away and a short background', async () => {
        render();
        await settle();
        jest.advanceTimersByTime(30_000);
        mockAppStateListener?.('inactive');
        mockAppStateListener?.('active');
        await settle();
        jest.advanceTimersByTime(20_000);
        mockAppStateListener?.('background');
        await settle();
        // Away, the spot is still held and still dated by its own read.
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(feed().chainPricesObservedAt).toBe(1_000_000);
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(1);
        expect(feed().chainPricesObservedAt).toBe(1_000_000);

        // So it ages out of live exactly when it would have without the trips.
        await advance(CHAIN_PRICE_FRESH_MS - 50_000);
        expect(feed().chainPricesLive).toBe(true);
        await advance(1);
        expect(feed().chainPricesLive).toBe(false);
    });

    it('drops a reply that lands while the app is away, keeping the spot it held', async () => {
        render();
        control().acquire();
        await settle();
        let resolveFast: (prices: Record<string, bigint>) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise(resolve => {
                resolveFast = resolve;
            })
        );
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        const observedAt = feed().chainPricesObservedAt;

        mockAppStateListener?.('background');
        resolveFast({ '1': 9n });
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
        expect(feed().chainPricesObservedAt).toBe(observedAt);
    });

    it('drops a reply asked before the app went away, even one landing after it is back', async () => {
        render();
        control().acquire();
        await settle();
        let resolveFast: (prices: Record<string, bigint>) => void = () => undefined;
        mockGetAlphaPrices.mockReturnValueOnce(
            new Promise(resolve => {
                resolveFast = resolve;
            })
        );
        await advance(ALPHA_PRICE_FAST_POLL_MS);
        const before = calls();
        // A finger on the slider: the return to the app owes a read rather than starting one.
        feed().holdPriceUpdates(true);
        mockAppStateListener?.('background');
        mockAppStateListener?.('active');
        await settle();
        expect(calls()).toBe(before);

        resolveFast({ '1': 9n });
        await settle();
        expect(feed().chainAlphaPrices).toEqual({ '1': 5n });
    });

    it('keeps its hold callback and its fast-cadence control the same across renders', async () => {
        render();
        const hold = feed().holdPriceUpdates;
        const fastControl = control();
        await settle();
        render();
        expect(feed().holdPriceUpdates).toBe(hold);
        expect(control()).toBe(fastControl);
    });
});
