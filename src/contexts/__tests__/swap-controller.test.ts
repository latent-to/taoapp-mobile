/**
 * The swap controller, rendered: it hands every position on and draws only what is worth
 * drawing, hands the chain's prices on only while the app-wide feed calls them live, and keeps
 * a trade with the account it was started on.
 *
 * The app around it (chain client, feed, portfolio, wallet, network) is a stand-in held by the
 * test; the controller's own decisions and the swap library under them are real. This file is
 * the controller's one setup: a hook it starts reading is stood in here, once.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { DEFAULT_SWAP_MEV_PREFERENCE } from '@/src/lib/swap/preferences';
import { FREE_TAO_SIDE, netuidSide } from '@/src/lib/swap/sides';
import type { SwapState } from '@/src/lib/swap/reducer';

const TAO = 1_000_000_000n;
const MIN_STAKE = 2_000_000n;
const ACCOUNT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const VALIDATOR_A = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const VALIDATOR_B = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';

type Rendered = {
    props: {
        value: {
            state: SwapState;
            dispatch: (action: never) => void;
            chainAlphaPrices: Record<string, bigint> | null;
            positions: unknown[];
            visiblePositions: unknown[];
            minStakeRao: bigint | null;
        };
    };
};

let mockHarness: ReactHookHarness<Rendered>;
const mockSubtensor = {
    getAlphaPrices: jest.fn(async () => ({ '1': 1n })),
    getMinStakeRao: jest.fn(async () => MIN_STAKE),
    moveStakeLimitAvailable: true,
};
/** What the app around the controller answers, set per test. */
let mockApp: {
    address: string | null;
    portfolio: {
        stakeInfo: { netuid: number; hotkey: string; stakeRao: bigint }[];
        unstakedRao: bigint;
        isLoading: boolean;
        isWalletSnapshotReady: boolean;
        chainError: null;
    };
    feed: {
        chainAlphaPrices: Record<string, bigint> | null;
        chainPricesLive: boolean;
        holdPriceUpdates: (holding: boolean) => void;
    };
};
const mockConst = {
    valuation: {
        presentationSubnets: [],
        spot: {
            rao: { '0': TAO, '5': 500_000_000n, '7': 500_000_000n },
            source: { '0': 'live', '5': 'live', '7': 'live' },
        },
    },
    mevPreference: { preference: DEFAULT_SWAP_MEV_PREFERENCE, setPreference: jest.fn() },
    mevSetup: {
        personalRelay: null,
        support: { external: false, direct: false, personal: false },
        relayAccount: 'usable',
    },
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
        // React keeps one dispatch for the reducer's life.
        useReducer: (reducer: (state: any, action: any) => any, arg: unknown, init?: any) => {
            const [state, setState] = mockHarness.useState(() => (init ? init(arg) : arg));
            const dispatch = mockHarness.useRef((action: unknown) =>
                setState((current: unknown) => reducer(current, action))
            );
            return [state, dispatch.current];
        },
        // The one context the controller reads directly is the chain client.
        useContext: () => mockSubtensor,
    };
});
// The arrival transition is over at once in a test.
jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        task();
        return { cancel: () => undefined };
    },
}));
jest.mock('@/src/lib/storage', () => ({
    getData: jest.fn(async () => null),
    storeData: jest.fn(async () => undefined),
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('@/src/contexts/NetworkContext', () => {
    const { finney } = jest.requireActual('@/src/config/tao-network').TAO_NETWORK_PROFILES;
    const network = { profile: finney, capabilities: finney.capabilities, generation: 1 };
    return { useNetwork: () => network };
});
jest.mock('@/src/contexts/AppModeContext', () => ({ useAppMode: () => ({ mode: 'lite' }) }));
jest.mock('@/src/contexts/AlphaPricesContext', () => ({ useAlphaPrices: () => mockApp.feed }));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockApp.portfolio }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        activeWallet: mockApp.address
            ? { id: mockApp.address, address: mockApp.address, source: 'created' }
            : null,
        address: mockApp.address,
        isConnected: mockApp.address !== null,
        wallets: [],
        isHydrated: true,
    }),
}));
jest.mock('@/src/hooks/useValuationInputs', () => ({
    useValuationInputs: () => mockConst.valuation,
}));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ useSigningRouteReach: () => 'none' }));
jest.mock('@/src/contexts/MevPreferenceContext', () => ({
    useMevPreference: () => mockConst.mevPreference,
}));
jest.mock('@/src/hooks/useMevSetup', () => ({ useMevSetup: () => mockConst.mevSetup }));

const { SwapControllerProvider } =
    require('@/src/contexts/SwapController') as typeof import('@/src/contexts/SwapController');

let prefill: Record<string, unknown> | undefined;
let visitEpoch: string | undefined;

const render = () =>
    mockHarness.render(
        () =>
            SwapControllerProvider({
                children: null,
                prefill: prefill as never,
                visitEpoch,
            }) as unknown as Rendered
    );
const value = () => mockHarness.output.props.value;
const state = () => value().state;

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockApp = {
        address: ACCOUNT,
        portfolio: {
            stakeInfo: [],
            unstakedRao: 10n * TAO,
            isLoading: false,
            isWalletSnapshotReady: true,
            chainError: null,
        },
        feed: { chainAlphaPrices: null, chainPricesLive: false, holdPriceUpdates: () => undefined },
    };
    prefill = undefined;
    visitEpoch = undefined;
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});

// The controller hands every position on, and only what a screen draws, or a side stands on,
// reads the visible split.
describe('dust is a display decision', () => {
    describe('the swap controller', () => {
        const real = { netuid: 5, hotkey: VALIDATOR_A, stakeRao: 3n * TAO };
        // Worth 500 rao of TAO, under the chain's minimum: dust.
        const dust = { netuid: 7, hotkey: VALIDATOR_B, stakeRao: 1_000n };
        const load = () => {
            mockApp.portfolio = {
                ...mockApp.portfolio,
                isLoading: false,
                isWalletSnapshotReady: true,
            };
        };

        beforeEach(() => {
            mockApp.portfolio = {
                ...mockApp.portfolio,
                stakeInfo: [real, dust],
                isLoading: true,
                isWalletSnapshotReady: false,
            };
        });

        it('hands every position on to the batch planner, dust included, to the rao', async () => {
            load();
            render();
            await mockHarness.flush();
            expect(value().positions).toEqual([
                { netuid: 5, hotkey: VALIDATOR_A, alphaRao: 3n * TAO, taoValueRao: 1_500_000_000n },
                { netuid: 7, hotkey: VALIDATOR_B, alphaRao: 1_000n, taoValueRao: 500n },
            ]);
        });

        it('draws only the subnets worth drawing once the chain minimum is read', async () => {
            load();
            render();
            await mockHarness.flush();
            expect(value().minStakeRao).toBe(MIN_STAKE);
            expect(value().visiblePositions).toEqual([
                { netuid: 5, hotkey: VALIDATOR_A, alphaRao: 3n * TAO, taoValueRao: 1_500_000_000n },
            ]);
        });

        it('stands no side on dust: a source held only in dust falls back once positions land', async () => {
            render();
            await mockHarness.flush();
            // Chosen on the form before the account's positions arrived.
            value().dispatch({
                type: 'setSides',
                sides: { source: netuidSide(7), dest: FREE_TAO_SIDE },
            } as never);
            mockHarness.render();
            expect(state().source).toEqual(netuidSide(7));

            load();
            mockHarness.render();
            await mockHarness.flush();
            expect(state().source).toEqual(FREE_TAO_SIDE);
        });

        it('keeps a source the account really holds when positions land', async () => {
            render();
            await mockHarness.flush();
            value().dispatch({
                type: 'setSides',
                sides: { source: netuidSide(5), dest: FREE_TAO_SIDE },
            } as never);
            load();
            mockHarness.render();
            await mockHarness.flush();
            expect(state().source).toEqual(netuidSide(5));
        });
    });
});

// The swap form sizes a dollar entry only on the pool's live spot. The controller hands the
// chain's prices on while the app-wide feed calls them live and withdraws them the moment it
// does not; it reads them from that feed and never asks the chain for them itself.
describe('the swap form’s chain spot', () => {
    const shown = () => value().chainAlphaPrices;
    beforeEach(() => {
        mockApp.address = null;
        mockApp.feed = {
            chainAlphaPrices: { '5': 12_300_000n },
            chainPricesLive: true,
            holdPriceUpdates: () => undefined,
        };
    });

    it('is the feed’s prices while the feed calls them live', () => {
        render();
        expect(shown()).toEqual({ '5': 12_300_000n });
    });

    it('is withdrawn the moment the feed stops calling them live, though it still holds them', () => {
        render();
        mockApp.feed = { ...mockApp.feed, chainPricesLive: false };
        render();
        expect(shown()).toBeNull();

        // Live again: handed on again, the same prices.
        mockApp.feed = { ...mockApp.feed, chainPricesLive: true };
        render();
        expect(shown()).toEqual({ '5': 12_300_000n });
    });

    it('never asks the chain for prices itself, however long the form stays open', async () => {
        render();
        await mockHarness.flush();
        jest.advanceTimersByTime(10 * 60_000);
        await mockHarness.flush();
        expect(mockSubtensor.getAlphaPrices).not.toHaveBeenCalled();
        // Its own chain constant is still read: the client is there to ask.
        expect(mockSubtensor.getMinStakeRao).toHaveBeenCalled();
    });
});

// A trade belongs to the account it was started on: switching accounts starts the form over
// from what this entry opened with, and a request to open on everything goes with the account
// that made it — it never fills another account's form, not even on the way back.
describe('the swap draft across an account switch', () => {
    const A = ACCOUNT;
    const B = VALIDATOR_A;
    const SELL = { source: { kind: 'netuid', netuid: 5 }, dest: { kind: 'freeTao' } } as const;
    beforeEach(() => {
        prefill = { ...SELL, fillMaxFor: A };
        visitEpoch = 'v1';
    });

    it('opens on what the entry asked for, the fill for the account that asked', () => {
        render();
        expect(state()).toMatchObject({
            ...SELL,
            fill: { account: A, percent: 100 },
            amountInput: '',
        });
    });

    it('starts over from the entry on a switch, without the asker’s fill — even back on it', () => {
        render();
        value().dispatch({ type: 'setAmount', value: '3' } as never);
        mockHarness.render();
        expect(state().amountInput).toBe('3');

        mockApp.address = B;
        render();
        expect(state()).toMatchObject({ ...SELL, fill: null, amountInput: '' });

        mockApp.address = A;
        render();
        expect(state()).toMatchObject({ ...SELL, fill: null });
    });

    it('keeps the fill when another account’s switch was not the asker’s', () => {
        prefill = { ...SELL, fillMaxFor: B };
        render();
        mockApp.address = B;
        render();
        expect(state()).toMatchObject({ ...SELL, fill: { account: B, percent: 100 } });
    });

    it('gives a new visit its fill again, whoever left before', () => {
        render();
        mockApp.address = B;
        render();
        mockApp.address = A;
        render();
        expect(state().fill).toBeNull();
        visitEpoch = 'v2';
        render();
        expect(state()).toMatchObject({ ...SELL, fill: { account: A, percent: 100 } });

        // The new visit's own request, from B, survives a switch made by someone else.
        prefill = { ...SELL, fillMaxFor: B };
        visitEpoch = 'v3';
        render();
        mockApp.address = B;
        render();
        expect(state()).toMatchObject({ ...SELL, fill: { account: B, percent: 100 } });
    });

    it('keeps the form as opened when the first account connects', () => {
        mockApp.address = null;
        render();
        value().dispatch({ type: 'setAmount', value: '3' } as never);
        mockHarness.render();
        mockApp.address = A;
        render();
        expect(state().amountInput).toBe('3');
    });
});

// The amount invariant (AGENTS.md): what MAX, the balance gate and a sale's full exit are sized
// from is rao read off the chain, and a position's worth is the wallet's own valuation.
describe('what the controller sizes a trade from', () => {
    it('hands the free balance on exactly as the portfolio read it, to the rao', async () => {
        // More rao than a JS number counts exactly.
        mockApp.portfolio = { ...mockApp.portfolio, unstakedRao: 2n ** 53n + 1n };
        render();
        await mockHarness.flush();
        const handed = value() as unknown as { freeTaoRao: bigint; availableRao: bigint };
        expect(state().source).toEqual(FREE_TAO_SIDE);
        expect(handed.freeTaoRao).toBe(2n ** 53n + 1n);
        expect(handed.availableRao).toBe(2n ** 53n + 1n);
    });

    it('values each position as the wallet does, floored to the rao', async () => {
        const { valueHoldingPositions } = jest.requireActual('@/src/lib/holdings-valuation');
        mockApp.portfolio = {
            ...mockApp.portfolio,
            // 3 rao at half a τ is worth 1.5 rao; a stake past a JS number's reach stays exact.
            stakeInfo: [
                { netuid: 5, hotkey: VALIDATOR_A, stakeRao: 3n },
                { netuid: 7, hotkey: VALIDATOR_B, stakeRao: 2n ** 60n + 1n },
            ],
        };
        render();
        await mockHarness.flush();
        expect(value().positions).toEqual([
            { netuid: 5, hotkey: VALIDATOR_A, alphaRao: 3n, taoValueRao: 1n },
            {
                netuid: 7,
                hotkey: VALIDATOR_B,
                alphaRao: 2n ** 60n + 1n,
                taoValueRao: 2n ** 59n,
            },
        ]);
        expect(value().positions).toEqual(
            valueHoldingPositions(mockApp.portfolio.stakeInfo, mockConst.valuation.spot.rao)
        );
    });
});

describe('a hand-picked validator', () => {
    it('is kept for this trade only: nothing is stored, and the next form starts without it', async () => {
        const storage = jest.requireMock('@/src/lib/storage') as {
            getData: jest.Mock;
            storeData: jest.Mock;
        };
        // The device's storage, as it would answer across visits.
        const kept = new Map<string, unknown>();
        storage.storeData.mockImplementation(async (key: string, data: unknown) => {
            kept.set(key, data);
        });
        storage.getData.mockImplementation(async (key: string) => kept.get(key) ?? null);
        try {
            await pickAndReturn(kept);
        } finally {
            storage.storeData.mockImplementation(async () => undefined);
            storage.getData.mockImplementation(async () => null);
        }
    });

    async function pickAndReturn(kept: Map<string, unknown>) {
        render();
        await mockHarness.flush();
        (value() as unknown as { selectValidator: (hotkey: string) => void }).selectValidator(
            VALIDATOR_B
        );
        mockHarness.render();
        await mockHarness.flush();
        expect((state() as unknown as { destHotkey: string }).destHotkey).toBe(VALIDATOR_B);
        expect([...kept.values()]).not.toContain(VALIDATOR_B);

        // The next visit mounts the form afresh, on whatever the device kept.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        render();
        await mockHarness.flush();
        expect((state() as unknown as { destHotkey: string }).destHotkey).toBe('');
    }
});
