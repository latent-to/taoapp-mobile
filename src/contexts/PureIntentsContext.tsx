/**
 * The one place pure creations settle and kept definitions get their rows, whichever screen is
 * in view: mounted once inside the navigation container, keyed by the network session as
 * `ActionModalProvider` is, so a network switch starts it afresh. A page reads its spawner's
 * open creations from it.
 */
import React, { createContext, useContext, useMemo } from 'react';
import { useDefinitionRows } from '@/src/hooks/useDefinitionRows';
import { usePureIntents } from '@/src/hooks/usePureIntents';
import { isSameAccount } from '@/src/lib/address-format';
import type { PureIntent } from '@/src/lib/pure-creation';

interface PureIntentsValue {
    readonly intents: readonly PureIntent[];
    /** The intents read on chain since the app came to the front, by id (`usePureIntents`). */
    readonly checked: ReadonlySet<string>;
    readonly refresh: () => void;
    readonly stopFollowing: (intent: PureIntent) => Promise<void>;
}

const PureIntentsContext = createContext<PureIntentsValue>({
    intents: [],
    checked: new Set(),
    refresh: () => {},
    stopFollowing: async () => {},
});

export function PureIntentsHost({ children }: { children: React.ReactNode }) {
    const { intents, checked, refresh, stopFollowing } = usePureIntents();
    useDefinitionRows();
    const value = useMemo(
        () => ({ intents, checked, refresh, stopFollowing }),
        [intents, checked, refresh, stopFollowing]
    );
    return <PureIntentsContext.Provider value={value}>{children}</PureIntentsContext.Provider>;
}

/** A spawner's creations still open on the network in view; none without a spawner. */
export function usePureIntentsOf(spawner: string | null): PureIntentsValue {
    const { intents, checked, refresh, stopFollowing } = useContext(PureIntentsContext);
    return useMemo(
        () => ({
            intents: spawner
                ? intents.filter(intent => isSameAccount(intent.spawner, spawner))
                : [],
            checked,
            refresh,
            stopFollowing,
        }),
        [intents, checked, refresh, stopFollowing, spawner]
    );
}
