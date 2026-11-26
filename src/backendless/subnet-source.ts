/**
 * Where the subnet list comes from: the TAO.app screener on Finney, the chain's own trade
 * list everywhere else. The pages built on it (`SubnetsScreen`, `SwapScreen`) pick their
 * mode by `servesBackend`; a retry goes back to whichever source is the page's.
 */
import type { SubnetsPageStatus } from '@/src/lib/subnets/page-status';
import { servesBackend } from '@/src/backendless/features';

export interface RetryCurrentSubnetsSourceArgs {
    capabilities: {
        backendAnalytics: boolean;
    };
    pageStatus: SubnetsPageStatus;
    refreshPortfolio: () => Promise<void>;
    retrySubnetTradeItems: () => Promise<void>;
}

/**
 * Cached-source refresh retries are source-selected, not overlay-selected: when data is visible
 * (`ready`) and a live refresh fails, retry still targets the active source.
 */
export function retryCurrentSubnetsSource(args: RetryCurrentSubnetsSourceArgs): Promise<void> {
    void args.pageStatus;
    if (servesBackend(args.capabilities)) return args.refreshPortfolio();
    return args.retrySubnetTradeItems();
}
