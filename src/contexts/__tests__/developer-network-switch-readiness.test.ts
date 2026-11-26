/**
 * A developer network switch is judged done or failed on the new network's own reads: a
 * portfolio failure fails it only when it is the chain's, on the new generation. A backend
 * source that is down (screener prices, analytics) leaves a switch that succeeded a success.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockNetwork: { profile: { id: string }; generation: number };
let mockSubtensor: Record<string, unknown>;
let mockPortfolio: Record<string, unknown>;
let mockTaoUsd: Record<string, unknown>;
const mockSwitchCustomRpc = jest.fn(async (_endpoint: string) => undefined);
const mockAnnounce = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    // The provider reads one context of its own: the chain client.
    useContext: () => mockSubtensor,
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: (text: string) => mockAnnounce(text) },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({
        ...mockNetwork,
        switchNetwork: jest.fn(),
        switchCustomRpc: mockSwitchCustomRpc,
    }),
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockPortfolio }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({ useTaoUsdPrice: () => mockTaoUsd }));

const { DeveloperNetworkSwitchProvider } =
    require('../DeveloperNetworkSwitchContext') as typeof import('../DeveloperNetworkSwitchContext');

const value = () => mockHarness.output.props.value;
const render = () => mockHarness.render(() => DeveloperNetworkSwitchProvider({ children: null }));

/** The new network's reads, all landed on generation 2. */
function landOnCustom(portfolio: Record<string, unknown>) {
    mockNetwork = { profile: { id: 'custom' }, generation: 2 };
    mockSubtensor = { ...mockSubtensor, readyGeneration: 2 };
    mockTaoUsd = { readyGeneration: 2, errorGeneration: null };
    mockPortfolio = {
        snapshotNetworkGeneration: 2,
        chainError: null,
        chainErrorGeneration: null,
        ...portfolio,
    };
    render();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockNetwork = { profile: { id: 'finney' }, generation: 1 };
    mockSubtensor = {
        readyGeneration: 1,
        subnetMetadataStatus: 'live',
        subnetMetadataError: null,
        subnetMetadataErrorGeneration: null,
        subnetTradeError: null,
        subnetTradeErrorGeneration: null,
    };
    mockPortfolio = { snapshotNetworkGeneration: 1, chainError: null, chainErrorGeneration: null };
    mockTaoUsd = { readyGeneration: 1, errorGeneration: null };
    mockHarness = new ReactHookHarness();
    render();
});
afterEach(() => mockHarness.unmount());

async function switchTo(portfolio: Record<string, unknown>) {
    // Settled by the readings below; awaited only once they have landed.
    const result = value().selectCustomRpc('wss://node.example');
    await mockHarness.flush();
    expect(value().progress).toMatchObject({ target: 'custom', phase: 'warming' });
    landOnCustom(portfolio);
    await mockHarness.flush();
    return result;
}

describe('a developer network switch', () => {
    it('succeeds though a backend source of the portfolio failed on the new network', async () => {
        const result = await switchTo({ error: 'Screener unavailable', errorGeneration: 2 });
        expect(result).toEqual({ status: 'switched' });
        expect(value().progress).toBeNull();
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
    });

    it('fails on the chain’s own portfolio failure, in its words', async () => {
        const result = await switchTo({
            chainError: 'Balances unreadable',
            chainErrorGeneration: 2,
        });
        expect(result).toEqual({ status: 'failed', message: 'Balances unreadable' });
        expect(value().progress).toMatchObject({ phase: 'failed', message: 'Balances unreadable' });
    });

    it('does not fail on the previous network’s chain failure', async () => {
        const result = await switchTo({ chainError: 'Old network down', chainErrorGeneration: 1 });
        expect(result).toEqual({ status: 'switched' });
    });
});
