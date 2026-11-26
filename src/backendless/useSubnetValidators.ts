/**
 * A subnet's validators for the validator picker, from wherever this network keeps
 * them: with a backend, the validators the subnet currently pays (its APY rows); without
 * one, the subnet's validators as the chain lists them (`src/backendless`), the way the
 * browser extension reads them. Either way the picker gets the same choices shape.
 */
import { useMemo } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import { servesBackend } from '@/src/backendless/availability';
import { chainSubnetValidatorsFeed } from '@/src/backendless/feeds';
import type { ValidatorChoice } from '@/src/lib/swap/validators';
import { fetchLatestValidatorApy } from '@/src/lib/tao-api-service';
import { validatorApyFeed } from '@/src/lib/validator-feeds';
import { buildSubnetValidatorChoices } from '@/src/lib/validator-lists';
import { chainSubnetValidatorChoices } from '@/src/backendless/validators';

export interface SubnetValidators {
    /** Null while the list is on its way. */
    readonly choices: ValidatorChoice[] | null;
    /** Nothing to show and the read for it failed. */
    readonly failed: boolean;
}

/**
 * `netuid` null switches the reads off. `recommendedHotkey` is pinned first
 * (`recommendedValidatorFor`), or null where the list recommends no one.
 */
export function useSubnetValidators(
    netuid: number | null,
    recommendedHotkey: string | null
): SubnetValidators {
    const { capabilities } = useNetwork();
    const { getSubnetValidatorsFromChain } = useSubtensor();
    // Where the list comes from, as the network says.
    const backend = servesBackend(capabilities);

    const apy = useCachedFeed(validatorApyFeed, backend ? netuid : null, fetchLatestValidatorApy);
    const chain = useCachedFeed(chainSubnetValidatorsFeed, backend ? null : netuid, owner =>
        getSubnetValidatorsFromChain(owner)
    );
    const chainHotkeys = useMemo(
        () => (chain.data ?? []).map(validator => validator.hotkey),
        [chain.data]
    );
    // With a backend its directory names everyone; without one, the subnet's validators.
    const names = useValidatorIdentities(netuid === null ? null : backend ? [] : chainHotkeys);

    const choices = useMemo<ValidatorChoice[] | null>(() => {
        if (netuid === null) return null;
        if (backend) {
            return apy.data === null
                ? null
                : buildSubnetValidatorChoices(apy.data, names.identities ?? [], recommendedHotkey);
        }
        return chain.data === null
            ? null
            : chainSubnetValidatorChoices(chain.data, names.byHotkey, recommendedHotkey);
    }, [
        netuid,
        backend,
        recommendedHotkey,
        apy.data,
        chain.data,
        names.identities,
        names.byHotkey,
    ]);

    const source = backend ? apy : chain;
    return { choices, failed: source.data === null && source.failed };
}
