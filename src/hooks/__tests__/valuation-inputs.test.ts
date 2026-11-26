import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { ValuationInputs } from '@/src/hooks/useValuationInputs';

let mockHarness: ReactHookHarness<ValuationInputs>;
let mockBackend = true;
let mockScreener: { netuid: number; price: number; subnet_name?: string; symbol?: string }[] = [];
let mockDirect: {
    netuid: number;
    price: number;
    subnetName: string;
    tokenSymbol: string;
    alphaLiquidity: number;
}[] = [];
let mockChain: Record<string, bigint> | null = null;
let mockLive = false;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
    };
});
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: { backendAnalytics: mockBackend } }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({
        subnetScreenerData: mockScreener,
        subnetTradeData: mockDirect,
        screenerObservedAt: 700,
    }),
}));
jest.mock('@/src/contexts/AlphaPricesContext', () => ({
    useAlphaPrices: () => ({
        chainAlphaPrices: mockChain,
        chainPricesObservedAt: 900,
        chainPricesLive: mockLive,
    }),
}));

const { useValuationInputs } =
    require('@/src/hooks/useValuationInputs') as typeof import('@/src/hooks/useValuationInputs');

const render = () => {
    mockHarness.render(() => useValuationInputs());
    return mockHarness.output;
};

describe('the inputs every page values holdings from', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockBackend = true;
        mockScreener = [{ netuid: 7, price: 0.25, subnet_name: 'Seven', symbol: 'ζ' }];
        mockDirect = [
            { netuid: 7, price: 0.5, subnetName: 'Direct', tokenSymbol: 'δ', alphaLiquidity: 0 },
        ];
        mockChain = null;
        mockLive = false;
    });

    it('names and prices subnets from the backend where the network has one', () => {
        const inputs = render();
        expect(inputs.presentationSubnets.find(item => item.netuid === 7)?.subnetName).toBe(
            'Seven'
        );
        expect(inputs.spot.rao['7']).toBe(250_000_000n);
        expect(inputs.spot.source['7']).toBe('backend');
        expect(inputs.chainPricesObservedAt).toBe(900);
        expect(inputs.screenerObservedAt).toBe(700);
    });

    it('reads the chain directly where the network has no backend', () => {
        mockBackend = false;
        const inputs = render();
        expect(inputs.presentationSubnets.find(item => item.netuid === 7)?.subnetName).toBe(
            'Direct'
        );
        expect(inputs.spot.rao['7']).toBe(500_000_000n);
    });

    it('lets the chain’s price win, live or not', () => {
        mockChain = { '7': 300_000_000n };
        mockLive = true;
        expect(render().spot).toMatchObject({
            rao: { '7': 300_000_000n },
            source: { '7': 'live' },
        });
        mockLive = false;
        expect(render().spot.source['7']).toBe('previous');
    });

    it('keeps the same spot while nothing it is made from changes', () => {
        const first = render();
        const second = render();
        expect(second.spot).toBe(first.spot);
        expect(second.presentationSubnets).toBe(first.presentationSubnets);
        mockChain = { '7': 300_000_000n };
        expect(render().spot).not.toBe(first.spot);
    });
});
