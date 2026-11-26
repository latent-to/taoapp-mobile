/**
 * The swap quote, as the hook runs it: the pool is asked for the very rao typed and its answer
 * is the quote to the rao, with the signed limit price made from those same rao (the amount
 * invariant, AGENTS.md). The simulation itself is pinned in swap-sim-rao.test.ts and the limit
 * price's exactness in swap-limit-price.test.ts.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { limitPriceAt } from '@/src/lib/swap/limit-price';
import { buildSwapRoute } from '@/src/lib/swap/route';
import { FREE_TAO_SIDE, netuidSide } from '@/src/lib/swap/sides';

let mockHarness: ReactHookHarness<any>;
const mockSubtensor = {
    simSwapTaoForAlpha: jest.fn(async (_netuid: number, taoRao: bigint) => taoRao * 2n + 1n),
    simSwapAlphaForTao: jest.fn(async (_netuid: number, alphaRao: bigint) => alphaRao + 2n),
};

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
    useContext: () => mockSubtensor,
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));

const { useSwapQuote } = require('../useSwapQuote') as typeof import('../useSwapQuote');

const BEYOND_FLOAT = 2n ** 53n + 1n; // the first rao count a JS number cannot hold
const PRICES = { '5': 500_000_000n };
const SLIPPAGE = 0.5;

async function quoteFor(sides: Parameters<typeof buildSwapRoute>[0]) {
    const route = buildSwapRoute({ ...sides, hotkey: '5Hot', destHotkey: '5Hot' });
    mockHarness.render(() =>
        useSwapQuote({
            route,
            amountRao: BEYOND_FLOAT,
            outputRao: 0n,
            lastEditedField: 'input',
            alphaPricesRao: PRICES,
            slippagePercent: SLIPPAGE,
            active: true,
        })
    );
    jest.advanceTimersByTime(1_000);
    await mockHarness.flush();
    return mockHarness.output;
}

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});

describe('a quote', () => {
    it('asks the pool for a buy of the very rao typed, and quotes its answer to the rao', async () => {
        const quote = await quoteFor({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
        expect(mockSubtensor.simSwapTaoForAlpha).toHaveBeenCalledWith(5, BEYOND_FLOAT);
        expect(quote).toMatchObject({
            isCurrent: true,
            failed: false,
            estimatedOutputRao: BEYOND_FLOAT * 2n + 1n,
            taoLegRao: BEYOND_FLOAT,
        });
        expect(quote.limitBasis).toMatchObject({
            inputRao: BEYOND_FLOAT,
            outputRao: BEYOND_FLOAT * 2n + 1n,
            destPriceRao: PRICES['5'],
        });
        expect(quote.limitPriceRao).toBe(limitPriceAt(quote.limitBasis, SLIPPAGE));
    });

    it('asks the pool for a sale of the very rao typed, and quotes its answer to the rao', async () => {
        const quote = await quoteFor({ source: netuidSide(5), dest: FREE_TAO_SIDE });
        expect(mockSubtensor.simSwapAlphaForTao).toHaveBeenCalledWith(5, BEYOND_FLOAT);
        expect(quote).toMatchObject({
            failed: false,
            estimatedOutputRao: BEYOND_FLOAT + 2n,
            taoLegRao: BEYOND_FLOAT + 2n,
        });
        expect(quote.limitBasis).toMatchObject({
            inputRao: BEYOND_FLOAT,
            outputRao: BEYOND_FLOAT + 2n,
            sourcePriceRao: PRICES['5'],
        });
        expect(quote.limitPriceRao).toBe(limitPriceAt(quote.limitBasis, SLIPPAGE));
    });
});
