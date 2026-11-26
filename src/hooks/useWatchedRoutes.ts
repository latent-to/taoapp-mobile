/**
 * The rows this phone acts for by a route, however many hops away its key is: the proof Send and
 * Swap read (`useSigningRouteReachOf`), so every screen gives one answer for an account.
 *
 * Only the rows a screen names are read: a list of accounts costs a read per row, and most rows
 * have nothing waiting. They are read again each time the screen comes into view, not while it is
 * out of view. A row's answer stands as soon as it has one. Under another network or other keys the last answers are not kept:
 * nothing is known until they answer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
    useSigningRouteReachOf,
    walletsSignature,
    type SigningRouteReach,
} from '@/src/hooks/useSigningRouteReach';
import { isSameAccount } from '@/src/lib/address-format';
import { routedRows } from '@/src/lib/watch-capability';
import type { StoredWallet } from '@/src/types/wallet';

export interface WatchedRoutes {
    /** The rows named whose route is proven. */
    readonly reachable: ReadonlySet<string>;
    /** The same set as a key, for what is worked out again when it changes. */
    readonly reachableKey: string;
    /** What is known of a row named; null for one this hook does not read. */
    readonly reachOf: (address: string) => SigningRouteReach | null;
    /** Asks every row named again, as coming into view does. */
    readonly readAgain: () => void;
}

type Answer = readonly [string, SigningRouteReach];

const provenIn = (answers: readonly Answer[]) =>
    answers.filter(([, reach]) => reach === 'routes').map(([address]) => address);

export function useWatchedRoutes(
    wallets: readonly StoredWallet[],
    /** The accounts this screen needs an answer for. */
    named: readonly string[],
    /**
     * A screen reads again each time it comes into view and nothing while hidden. The tab root
     * is never "in view" or left: it is under every pushed page, and following its focus there
     * changed its state in the middle of every push (a pushed page could stay unseen).
     */
    followsFocus = true
): WatchedRoutes {
    const rows = routedRows(wallets).filter(row =>
        named.some(address => isSameAccount(address, row.address))
    );
    const [visit, setVisit] = useState(0);
    const [inView, setInView] = useState(true);
    useFocusEffect(
        useCallback(() => {
            if (!followsFocus) return;
            setInView(true);
            setVisit(value => value + 1);
            return () => setInView(false);
        }, [followsFocus])
    );
    const reaches = useSigningRouteReachOf(rows, visit, !inView);
    const settled = rows.every(row => reaches.get(row.address) !== 'unknown');
    const answers = JSON.stringify(rows.map(row => [row.address, reaches.get(row.address)]));
    // What the answers are about: under another network or other keys, the last ones say nothing.
    const scope = `${reaches.readOn ?? ''}|${walletsSignature(wallets)}`;
    const [kept, setKept] = useState({ scope: '', answers: '[]' });
    useEffect(() => {
        if (settled) setKept({ scope, answers });
    }, [settled, scope, answers]);
    const lastAnswers = settled ? answers : kept.scope === scope ? kept.answers : '[]';
    // The one answer everything below reads: each row's own as soon as it has one, until then
    // what it last answered.
    const { reachable, reachOf, reachableKey } = useMemo(() => {
        const last = new Map(JSON.parse(lastAnswers) as Answer[]);
        const current = JSON.parse(answers) as Answer[];
        const known = new Map(
            current.map(([address, reach]): Answer => [
                address,
                reach === 'unknown' ? (last.get(address) ?? reach) : reach,
            ])
        );
        return {
            reachable: new Set(provenIn([...known])) as ReadonlySet<string>,
            reachOf: (address: string): SigningRouteReach | null => {
                const row = current.find(([entry]) => isSameAccount(entry, address));
                return row ? (known.get(row[0]) ?? null) : null;
            },
            reachableKey: provenIn([...known])
                .sort()
                .join(','),
        };
    }, [answers, lastAnswers]);
    const readAgain = useCallback(() => setVisit(value => value + 1), []);
    return { reachable, reachableKey, reachOf, readAgain };
}
