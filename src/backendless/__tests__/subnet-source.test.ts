import { retryCurrentSubnetsSource } from '@/src/backendless/subnet-source';

describe('retryCurrentSubnetsSource', () => {
    it('retries backend source while page status is ready', async () => {
        const refreshPortfolio = jest.fn(async () => undefined);
        const retrySubnetTradeItems = jest.fn(async () => undefined);

        await retryCurrentSubnetsSource({
            capabilities: { backendAnalytics: true },
            pageStatus: { kind: 'ready' },
            refreshPortfolio,
            retrySubnetTradeItems,
        });

        expect(refreshPortfolio).toHaveBeenCalledTimes(1);
        expect(retrySubnetTradeItems).not.toHaveBeenCalled();
    });

    it('retries chain source while page status is ready', async () => {
        const refreshPortfolio = jest.fn(async () => undefined);
        const retrySubnetTradeItems = jest.fn(async () => undefined);

        await retryCurrentSubnetsSource({
            capabilities: { backendAnalytics: false },
            pageStatus: { kind: 'ready' },
            refreshPortfolio,
            retrySubnetTradeItems,
        });

        expect(retrySubnetTradeItems).toHaveBeenCalledTimes(1);
        expect(refreshPortfolio).not.toHaveBeenCalled();
    });

    it('still retries selected source from failed overlay state', async () => {
        const refreshPortfolio = jest.fn(async () => undefined);
        const retrySubnetTradeItems = jest.fn(async () => undefined);

        await retryCurrentSubnetsSource({
            capabilities: { backendAnalytics: true },
            pageStatus: { kind: 'failed', source: 'backend', retry: 'portfolio' },
            refreshPortfolio,
            retrySubnetTradeItems,
        });

        expect(refreshPortfolio).toHaveBeenCalledTimes(1);
        expect(retrySubnetTradeItems).not.toHaveBeenCalled();
    });
});
