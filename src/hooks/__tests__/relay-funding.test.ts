/**
 * Whether a personal relay can pay a trade's wrapper, as the hook reads it: the relay's own
 * balance in rao through the strict reader, a failed read as unknown, and nothing written —
 * a fallback is decided where it is used, never saved as a preference.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { SwapCallPlan } from '@/src/lib/swap/snapshot';

let mockHarness: ReactHookHarness<any>;
let mockSubtensor: Record<string, jest.Mock> | null;
const mockStoreData = jest.fn(async () => undefined);
const mockSetPreference = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
    useContext: () => mockSubtensor,
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('@/src/hooks/useSwapFee', () => ({
    buildMethodsForPlan: () => [{ moduleName: 'SubtensorModule', callName: 'add_stake' }],
    combineMethods: (methods: unknown[]) => methods[0],
}));
// Anything that could keep a choice: the hook must reach for none of it.
jest.mock('@/src/lib/storage', () => ({
    getData: jest.fn(async () => null),
    storeData: mockStoreData,
    removeData: jest.fn(async () => undefined),
}));
jest.mock('@/src/contexts/MevPreferenceContext', () => ({
    useMevPreference: () => ({ preference: null, setPreference: mockSetPreference }),
}));

const { useRelayFunding } = require('../useRelayFunding') as typeof import('../useRelayFunding');

const RELAY = '5Relay';
const TRADER = '5Trader';
const CALLS: SwapCallPlan[] = [{ call: 'addStake', hotkey: '5Hot', netuid: 5, amountRao: 1n }];
const WRAPPER_FEE = 123_456n;

function render() {
    mockHarness.render(() =>
        useRelayFunding({
            relayAddress: RELAY,
            traderAddress: TRADER,
            carries: { calls: CALLS },
            active: true,
            networkGeneration: 1,
        })
    );
}

beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockSubtensor = {
        // The lenient reader answers 0 on failure; the hook must never be the one asking it.
        getBalanceRao: jest.fn(async () => 0n),
        getBalanceRaoStrict: jest.fn(async () => 2n ** 53n + 1n),
        estimateShieldWrapperFeeRao: jest.fn(async () => WRAPPER_FEE),
    };
});
afterEach(() => mockHarness.unmount());

describe('a personal relay’s funding', () => {
    it('is the relay’s own balance as the chain holds it, to the rao, beside the wrapper fee', async () => {
        render();
        expect(mockHarness.output.funding).toEqual({ status: 'checking' });
        await mockHarness.flush();
        expect(mockSubtensor!.getBalanceRaoStrict).toHaveBeenCalledWith(RELAY);
        expect(mockHarness.output.funding).toEqual({
            status: 'known',
            balanceRao: 2n ** 53n + 1n,
            wrapperFeeRao: WRAPPER_FEE,
        });
    });

    it('is unknown when the balance cannot be read, never a relay holding nothing', async () => {
        mockSubtensor!.getBalanceRaoStrict.mockRejectedValue(new Error('node unreachable'));
        render();
        await mockHarness.flush();
        expect(mockHarness.output.funding).toEqual({ status: 'unknown' });
        expect(mockSubtensor!.getBalanceRao).not.toHaveBeenCalled();
    });

    it('saves nothing, whatever it finds: a relay short of the wrapper changes no preference', async () => {
        mockSubtensor!.getBalanceRaoStrict.mockResolvedValue(1n);
        render();
        await mockHarness.flush();
        expect(mockHarness.output.funding).toMatchObject({ status: 'known', balanceRao: 1n });
        mockHarness.output.recheck();
        mockHarness.render();
        await mockHarness.flush();
        expect(mockStoreData).not.toHaveBeenCalled();
        expect(mockSetPreference).not.toHaveBeenCalled();
    });
});
