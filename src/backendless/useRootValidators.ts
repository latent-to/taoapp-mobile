/**
 * The Root validators, as a screen reads them: who is registered on Root, what each holds
 * there, and what it currently pays.
 *
 * Three reads stand behind it, each on its own clock — the membership changes about once
 * a fortnight, the rate hourly, the names rarely — and the list is composed from whatever
 * they hold at the moment (`buildRootValidators`). Only the membership decides whether
 * there is a page at all: without it there is no list to show, while a missing rate or
 * name only costs a dash and an address.
 *
 * With a backend, all three come from it. Without one (Testnet, a custom RPC) membership,
 * stake and names are read from the chain (`src/backendless`); the rate is a backend
 * figure and stays empty.
 */
import { useMemo } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import { servesBackend } from '@/src/backendless/availability';
import { chainRootMetagraphFeed } from '@/src/backendless/feeds';
import { awaitsFirstData } from '@/src/lib/cached-feed';
import { ROOT_NETUID } from '@/src/lib/swap/types';
import { rootMetagraphFeed, validatorApyFeed } from '@/src/lib/validator-feeds';
import { fetchLatestValidatorApy, fetchMetagraph } from '@/src/lib/tao-api-service';
import { buildRootValidators, type RootValidator } from '@/src/lib/validator-lists';
import type { HelpTopicId } from '@/src/lib/help-topics';

export interface RootValidators {
    readonly validators: readonly RootValidator[];
    /** Nothing to show yet and something still on its way. */
    readonly loading: boolean;
    /** Nothing to show and the request for it failed. */
    readonly failed: boolean;
    /**
     * Whether Root APY and dividends exist on this network at all: they are the backend's
     * figures, and a network without one has none (rather than none yet).
     */
    readonly ratesAvailable: boolean;
    /** The (?) beside Root APY: what it is, or why this network has none. */
    readonly apyHelp: HelpTopicId;
    /** The (?) beside dividends: only where this network has none, to say why. */
    readonly dividendsHelp: HelpTopicId | undefined;
    refresh: () => Promise<void>;
}

const fetchRootMetagraph = (netuid: number) => fetchMetagraph(netuid);

export function useRootValidators(enabled = true): RootValidators {
    const { capabilities } = useNetwork();
    const { getRootMetagraphFromChain } = useSubtensor();
    const backend = servesBackend(capabilities);
    const owner = enabled ? ROOT_NETUID : null;

    const backendMetagraph = useCachedFeed(
        rootMetagraphFeed,
        backend ? owner : null,
        fetchRootMetagraph
    );
    const chainMetagraph = useCachedFeed(chainRootMetagraphFeed, backend ? null : owner, () =>
        getRootMetagraphFromChain()
    );
    const metagraph = backend ? backendMetagraph : chainMetagraph;
    const apy = useCachedFeed(validatorApyFeed, backend ? owner : null, fetchLatestValidatorApy);
    // The chain is asked for the names of Root's own validators; the backend's directory
    // covers the whole chain.
    const hotkeys = useMemo(() => (metagraph.data ?? []).map(row => row.hotkey), [metagraph.data]);
    const identities = useValidatorIdentities(enabled ? hotkeys : null);

    const validators = useMemo(
        () =>
            buildRootValidators(
                metagraph.data ?? [],
                backend ? (apy.data ?? []) : [],
                identities.identities ?? []
            ),
        [metagraph.data, apy.data, identities.identities, backend]
    );

    const refresh = async () => {
        await Promise.all([
            metagraph.refresh(),
            backend ? apy.refresh() : Promise.resolve(),
            identities.refresh(),
        ]);
    };

    return {
        validators,
        loading: awaitsFirstData(metagraph),
        failed: metagraph.data === null && metagraph.failed,
        ratesAvailable: backend,
        apyHelp: backend ? 'validator-apy' : 'validator-backend-figures',
        dividendsHelp: backend ? undefined : 'validator-backend-figures',
        refresh,
    };
}
