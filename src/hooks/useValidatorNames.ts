/**
 * Identity names for some keys — the validators' by hotkey (`loadValidatorIdentityNames`: the
 * backend's directory on Finney, the chain elsewhere), accounts' by address
 * (`loadAccountIdentityNames`). Loaded after the arrival transition and kept with the network
 * generation they were read on: another network's are never shown, not even for the moment
 * before this one's arrive. A failed load leaves the keys.
 */
import { useEffect, useState } from 'react';
import { loadAccountIdentityNames, loadValidatorIdentityNames } from '@/src/backendless/identities';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { runWhenIdle } from '@/src/lib/when-idle';

const NO_NAMES: Map<string, string> = new Map();

export function useValidatorNames(hotkeys: readonly string[]): Map<string, string> {
    return useIdentityNames(hotkeys, loadValidatorIdentityNames);
}

/** A multisig's signatories, or any accounts, by their on-chain identity names. */
export function useAccountIdentityNames(addresses: readonly string[]): Map<string, string> {
    return useIdentityNames(addresses, loadAccountIdentityNames);
}

function useIdentityNames(
    keys: readonly string[],
    load: (keys: readonly string[]) => Promise<Map<string, string>>
): Map<string, string> {
    const { generation } = useNetwork();
    const [read, setRead] = useState<{ generation: number; names: Map<string, string> } | null>(
        null
    );
    const key = [...new Set(keys.filter(each => each !== ''))].sort().join(',');
    useEffect(() => {
        // Nothing to name: no catalogue is read.
        if (key === '') return;
        let live = true;
        // After the arrival transition: names dress rows the user has not opened yet.
        const task = runWhenIdle(() => {
            load(key.split(','))
                .then(names => {
                    if (live) setRead({ generation, names });
                })
                .catch(() => {});
        });
        return () => {
            live = false;
            task.cancel();
        };
        // `load` is one of the two loaders above, fixed per hook.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [generation, key]);
    return read?.generation === generation ? read.names : NO_NAMES;
}
