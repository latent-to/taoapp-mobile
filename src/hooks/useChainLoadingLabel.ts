import { CHAIN_SETUP_LABELS } from '@/src/lib/network-ux';
import { useSubtensor } from './use-subtensor';

/**
 * The words a chain-served page's cold LoadingState shows: the chain's own setup phase
 * while there is one (connecting and verifying, loading network data), the page's own
 * label after. A page with a last-good cache never mounts a cold LoadingState, so a
 * background refresh shows nothing — this only renames an indicator already on screen.
 *
 * `chainServed` is false where the page's cold wait is the backend's, not the chain's
 * (the subnet list on Finney): there the page keeps its own words.
 */
export function useChainLoadingLabel(ownLabel: string, chainServed = true): string {
    const { chainSetupPhase } = useSubtensor();
    return chainServed && chainSetupPhase ? CHAIN_SETUP_LABELS[chainSetupPhase] : ownLabel;
}
