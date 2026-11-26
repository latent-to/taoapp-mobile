/**
 * The screens' background — the colour wash from the top (ScreenGround) — as two switches:
 * an account's own pages (Wallet, Swap, Send) in its icon's colour, and every other page in the
 * accent, both off by default. With the first off and the second on, the account's pages take
 * the accent like the rest.
 */
import {
    createPreferenceStore,
    usePreference,
    usePreferenceLoaded,
} from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

function switchStore(key: string, fallback: boolean) {
    return createPreferenceStore<boolean>({
        read: async () => {
            const stored = await getData<boolean>(key);
            return typeof stored === 'boolean' ? stored : null;
        },
        write: enabled => storeData(key, enabled),
        fallback,
    });
}

export const accountPagesBackgroundStore = switchStore('background_account_pages', false);
export const otherPagesBackgroundStore = switchStore('background_other_pages', false);

/** Which pages a screen belongs to: an account's own, or any other. */
export type ScreenBackgroundKind = 'account' | 'page';

export type ScreenBackgroundWash = 'account' | 'accent' | null;

/** How a screen is washed by the two switches: in the account's colour, the accent, or not at all. */
export function screenBackgroundWash(
    kind: ScreenBackgroundKind,
    switches: { accountPages: boolean; otherPages: boolean }
): ScreenBackgroundWash {
    if (kind === 'account' && switches.accountPages) return 'account';
    return switches.otherPages ? 'accent' : null;
}

/**
 * The wash now. Nothing until both switches are read — a person who turned one off never sees
 * it flash in at launch.
 */
export function useScreenBackground(kind: ScreenBackgroundKind): ScreenBackgroundWash {
    const accountPages = usePreference(accountPagesBackgroundStore);
    const otherPages = usePreference(otherPagesBackgroundStore);
    const accountKnown = usePreferenceLoaded(accountPagesBackgroundStore);
    const otherKnown = usePreferenceLoaded(otherPagesBackgroundStore);
    if (!accountKnown || !otherKnown) return null;
    return screenBackgroundWash(kind, { accountPages, otherPages });
}
