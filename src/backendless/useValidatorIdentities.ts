/**
 * Validators' names and logos, from wherever this network keeps them: the backend's
 * identity directory where there is a backend, the chain otherwise (`src/backendless`).
 * Screens ask by hotkey and never check the network themselves.
 */
import { useMemo, useRef } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { servesBackend } from '@/src/backendless/availability';
import { chainValidatorIdentitiesFeed } from '@/src/backendless/feeds';
import { hotkeySetOwner, hotkeysOfSetOwner } from '@/src/backendless/validators';
import { fetchValidatorIdentities } from '@/src/lib/tao-api-service';
import { validatorIdentitiesFeed, WHOLE_CHAIN } from '@/src/lib/validator-feeds';
import type { ValidatorIdentity } from '@/src/types/api';

export interface ValidatorNameEntry {
    readonly name: string;
    readonly image?: string;
}

export interface ValidatorIdentities {
    /** Every row read; null until the first read lands. */
    readonly identities: readonly ValidatorIdentity[] | null;
    /** Named validators only, the name trimmed: an empty name is no name. */
    readonly byHotkey: ReadonlyMap<string, ValidatorNameEntry>;
    refresh: () => Promise<void>;
}

/**
 * `hotkeys` are the validators the screen shows; null switches the read off. The backend's
 * directory covers the whole chain, so with a backend the list only switches it on.
 */
export function useValidatorIdentities(hotkeys: readonly string[] | null): ValidatorIdentities {
    const { capabilities, generation } = useNetwork();
    const { getValidatorIdentitiesFromChain } = useSubtensor();
    const backend = servesBackend(capabilities);
    // The set, not the array: a list rebuilt each render asks for the same read.
    const owner = hotkeys === null ? null : hotkeySetOwner(hotkeys);

    const directory = useCachedFeed(
        validatorIdentitiesFeed,
        backend && owner !== null ? WHOLE_CHAIN : null,
        fetchValidatorIdentities
    );
    // A read is fixed to its own owner: the hotkeys it asks for are the ones its key names.
    const chain = useCachedFeed(
        chainValidatorIdentitiesFeed,
        !backend && owner !== null && owner !== '' ? owner : null,
        (setOwner: string) => getValidatorIdentitiesFromChain(hotkeysOfSetOwner(setOwner))
    );
    const source = backend ? directory : chain;

    // A new set of hotkeys starts a new read; until it lands, the names already shown stay
    // — on this network only, so another network's names are never carried over.
    const lastShown = useRef<{ generation: number; data: readonly ValidatorIdentity[] } | null>(
        null
    );
    if (source.data !== null) lastShown.current = { generation, data: source.data };
    const kept = lastShown.current;
    const data =
        source.data ?? (kept !== null && kept.generation === generation ? kept.data : null);

    const byHotkey = useMemo(() => {
        const named = new Map<string, ValidatorNameEntry>();
        for (const identity of data ?? []) {
            const name = identity.name.trim();
            if (name !== '') named.set(identity.hotkey, { name, image: identity.image });
        }
        return named;
    }, [data]);

    return { identities: data, byHotkey, refresh: source.refresh };
}
