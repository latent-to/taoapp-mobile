/**
 * What every page that values holdings reads, built one way: the subnets it names (backend
 * or direct, by the network (`src/backendless`)) and the spot each figure is made from — the
 * chain's price wherever it has one. The swap form, the wallet and the watch take it from
 * here, so the same holding reads the same on each.
 */
import { useMemo } from 'react';
import { useAlphaPrices } from '@/src/contexts/AlphaPricesContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import type { SubnetTradeItem } from '@/src/lib/subnet-trade';
import { resolveSubnetSpotPrices, type SpotPrices } from '@/src/lib/swap/spot-prices';
import { useSubnetList } from '@/src/backendless/useSubnetList';

export interface ValuationInputs {
    readonly presentationSubnets: SubnetTradeItem[];
    readonly spot: SpotPrices;
    readonly chainPricesObservedAt: number | null;
    readonly screenerObservedAt: number | null;
}

export function useValuationInputs(): ValuationInputs {
    const { screenerObservedAt } = usePortfolio();
    const { chainAlphaPrices, chainPricesObservedAt, chainPricesLive } = useAlphaPrices();
    const presentationSubnets = useSubnetList();
    const spot = useMemo(
        () => resolveSubnetSpotPrices(presentationSubnets, chainAlphaPrices, chainPricesLive),
        [presentationSubnets, chainAlphaPrices, chainPricesLive]
    );
    return { presentationSubnets, spot, chainPricesObservedAt, screenerObservedAt };
}
