/**
 * Developer mode: the switch on More → Developers that opens the dev
 * networks (Testnet, a custom RPC) and the relay for them.
 *
 * A device preference, like the theme — not scoped to a network or an account. The one
 * rule tying it to the network: the app is never on a dev network with the mode off.
 * Turning it off leaves a dev network first, and a launch that finds one already active
 * reads the mode as on, so the way back to Finney is always on screen.
 */
import type { TaoNetworkId } from '@/src/config/tao-network';
import type { DeveloperNetworkSwitchResult } from '@/src/lib/developer-network-switch';
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const STORAGE_KEY = 'developer_mode_v1';

export const developerModeStore = createPreferenceStore<boolean>({
    read: async () => {
        const stored = await getData<unknown>(STORAGE_KEY);
        return typeof stored === 'boolean' ? stored : null;
    },
    write: value => storeData(STORAGE_KEY, value),
    fallback: false,
});

export function resolveDeveloperMode(stored: boolean, networkId: TaoNetworkId): boolean {
    return stored || networkId !== 'finney';
}

export type DeveloperModeOffResult =
    { readonly ok: true } | { readonly ok: false; readonly message: string | null };

/**
 * Turns the mode off without stranding the app on a dev network: Finney first, and the
 * preference is written only once the switch has landed. A failed switch leaves the
 * mode on, so the network controls stay reachable for a retry.
 */
export async function turnOffDeveloperMode(deps: {
    readonly networkId: TaoNetworkId;
    readonly selectFinney: () => Promise<DeveloperNetworkSwitchResult>;
    readonly write: (enabled: boolean) => Promise<boolean>;
}): Promise<DeveloperModeOffResult> {
    if (deps.networkId !== 'finney') {
        const result = await deps.selectFinney();
        if (result.status === 'failed') return { ok: false, message: result.message };
    }
    return (await deps.write(false)) ? { ok: true } : { ok: false, message: null };
}
