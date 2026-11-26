import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { devAccountsVerdict, type DevAccountsVerdict } from '@/src/backendless/availability';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useDeveloperMode } from '@/src/hooks/useDeveloperMode';
import {
    awaitDevAccountsVerdict,
    devAccountAddress,
    enabledDevAccountsStore,
    showDevAccounts,
    withDevAccount,
    type DevAccountName,
} from '@/src/lib/dev-accounts';
import { usePreference, usePreferenceLoaded } from '@/src/lib/preference-store';
import { forgetDevAccountsRecords } from '@/src/lib/proxy-relationships-store';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import type { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';

/**
 * The genesis each client has verified. A client binds its session to the first genesis it
 * verifies and refuses any other on reconnect, so one seen once holds for the client's life —
 * a dropped socket does not make the chain unknown again.
 */
const verifiedGeneses = new WeakMap<SubtensorWSClient, string>();
const verificationListeners = new Set<() => void>();

const readVerifiedGenesis = (client: SubtensorWSClient): string | null =>
    verifiedGeneses.get(client) ?? client.getVerifiedGenesisHash()?.toLowerCase() ?? null;

function holdVerifiedGenesis(client: SubtensorWSClient): void {
    const hash = readVerifiedGenesis(client);
    if (hash === null || verifiedGeneses.has(client)) return;
    verifiedGeneses.set(client, hash);
    verificationListeners.forEach(listener => listener());
}

/** The active chain's verified genesis, or null while the client has verified none. */
function useVerifiedGenesisHash(wanted: boolean): string | null {
    const { generation } = useNetwork();
    const client = useMemo(() => getActiveSubtensorClient(), [generation]);
    const [, setVersion] = useState(0);

    useEffect(() => {
        const update = () => setVersion(version => version + 1);
        verificationListeners.add(update);
        return () => {
            verificationListeners.delete(update);
        };
    }, []);

    useEffect(() => {
        holdVerifiedGenesis(client);
        if (!wanted || verifiedGeneses.has(client)) return;
        // A failed connection leaves the chain unverified, and the verdict pending.
        void client.ensureConnected().then(
            () => holdVerifiedGenesis(client),
            () => undefined
        );
    }, [client, wanted]);

    return readVerifiedGenesis(client);
}

function useVerdict(developerMode: boolean): DevAccountsVerdict {
    const verifiedGenesisHash = useVerifiedGenesisHash(developerMode);
    return devAccountsVerdict({ developerMode, verifiedGenesisHash });
}

/** Whether the dev accounts are shown — the module's decision, from what the app knows now. */
export function useDevAccountsShown(): boolean {
    return useVerdict(useDeveloperMode().enabled) === 'shown';
}

/**
 * Keeps the shown dev accounts in step with Developer mode, the chain and the switches.
 * Mounted once at the root. There is no verdict before Developer mode and the switches are
 * read, nor while the chain is unverified — at launch and for a moment after a network
 * switch: the accounts switched on wait out of sight rather than being let go. Turning
 * Developer mode off also forgets which were on, as the extension does.
 */
export function useDevAccountsSync(): void {
    const { enabled: developerMode, loaded } = useDeveloperMode();
    const verdict = useVerdict(developerMode);
    const enabled = usePreference(enabledDevAccountsStore);
    const switchesRead = usePreferenceLoaded(enabledDevAccountsStore);

    useEffect(() => {
        if (!loaded || !switchesRead || verdict === 'pending') {
            awaitDevAccountsVerdict(switchesRead ? enabled : null);
        } else {
            showDevAccounts(verdict === 'shown' ? enabled : []);
        }
    }, [loaded, switchesRead, verdict, enabled]);

    useEffect(() => {
        if (loaded && !developerMode && enabled.length > 0) void enabledDevAccountsStore.set([]);
    }, [loaded, developerMode, enabled]);

    // One switched off — by its switch, or with Developer mode — leaves as any account removed
    // does: its proxy records go with it (2026-10-30). Read from the switches, never from
    // what is shown, which empties for a moment on every network switch.
    const switchedBefore = useRef<readonly DevAccountName[] | null>(null);
    useEffect(() => {
        if (!switchesRead) return;
        const off = switchedBefore.current?.filter(name => !enabled.includes(name)) ?? [];
        switchedBefore.current = enabled;
        if (off.length === 0) return;
        void forgetDevAccountsRecords(off.map(devAccountAddress)).catch(error =>
            console.warn('[DevAccounts] Proxy records left after switching off:', error)
        );
    }, [switchesRead, enabled]);

    useEffect(() => () => showDevAccounts([]), []);
}

export interface DevAccountSwitches {
    readonly enabled: readonly DevAccountName[];
    /** The disk has answered; before that the switches show the fallback. */
    readonly loaded: boolean;
    /** Resolves false when the choice could not be saved. */
    set(name: DevAccountName, on: boolean): Promise<boolean>;
}

/** The Dev accounts page's switches, one per dev account. */
export function useDevAccountSwitches(): DevAccountSwitches {
    const enabled = usePreference(enabledDevAccountsStore);
    const loaded = usePreferenceLoaded(enabledDevAccountsStore);
    const set = useCallback(
        (name: DevAccountName, on: boolean) =>
            enabledDevAccountsStore.set(
                withDevAccount(enabledDevAccountsStore.getCached(), name, on)
            ),
        []
    );
    return { enabled, loaded, set };
}
