/**
 * A tab page's search, cleared when the page is left for another tab (2026-10-30): the
 * page opens on its whole list. A page opened over it — a subnet's — keeps the search, so the way
 * back finds what was searched. `key` remounts the search field, which keeps whether it is open
 * of its own, so it comes back folded.
 */
import { useEffect, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { afterTabSwitch } from '@/src/navigation/tab-switch';

export function useSearchResetOnTabLeave(): {
    readonly query: string;
    readonly setQuery: (value: string) => void;
    readonly key: number;
} {
    const navigation = useNavigation();
    const [query, setQuery] = useState('');
    const [key, setKey] = useState(0);
    useEffect(() => {
        // The tab navigator this page sits in — a page may be a stack's within its tab. Its own
        // state says when another tab comes to the front, even while a page is open over this
        // one (a subnet's), whose leaving tells this page nothing.
        let tabs: typeof navigation | undefined = navigation;
        while (tabs && tabs.getState()?.type !== 'tab') tabs = tabs.getParent();
        if (!tabs) return undefined;
        const navigator = tabs;
        // This page's tab: the one in front as the page comes up, a tab's page being drawn only
        // once its tab is opened. The tabs' state does not carry the stacks inside them, so the
        // page's own route cannot be looked for in it.
        const initial = navigator.getState();
        const ownTab = initial?.routes[initial.index]?.key;
        // Cleared once per leave: the tab's later changes while away clear nothing more.
        let away = false;
        return navigator.addListener('state', () => {
            const state = navigator.getState();
            if (!state) return;
            if (state.routes[state.index]?.key === ownTab) {
                away = false;
                return;
            }
            if (away) return;
            away = true;
            // Once the switch's movement has carried the page away, not on the page in view.
            afterTabSwitch(() => {
                setQuery('');
                setKey(value => value + 1);
            });
        });
    }, [navigation]);
    return { query, setQuery, key };
}
