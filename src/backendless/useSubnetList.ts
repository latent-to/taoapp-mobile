/**
 * The subnets as this network names and prices them: the TAO.app screener on Finney, the
 * chain's trade list everywhere else (`subnet-source.ts`). Root comes first either way.
 */
import { useMemo } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { servesBackend } from '@/src/backendless/availability';
import { resolveSubnetTradePresentation, type SubnetTradeItem } from '@/src/lib/subnet-trade';

export function useSubnetList(): SubnetTradeItem[] {
    const { capabilities } = useNetwork();
    const { subnetScreenerData, subnetTradeData } = usePortfolio();
    const backend = servesBackend(capabilities);
    return useMemo(
        () =>
            resolveSubnetTradePresentation({
                useBackend: backend,
                backendItems: subnetScreenerData,
                directItems: subnetTradeData,
            }),
        [backend, subnetScreenerData, subnetTradeData]
    );
}
