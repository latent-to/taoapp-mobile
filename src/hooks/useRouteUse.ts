/**
 * What a host does with the chooser's primary: takes the route as its pick when it is a new one,
 * and writes the default the press names — saved with its prefix, or the stored one forgotten —
 * with a toast only once the store says it was written. Every host applies it alike.
 */
import { useCallback } from 'react';
import { useToast } from '@/src/contexts/ToastContext';
import type { RouteDraftResult } from '@/src/hooks/useRouteDraft';
import { clearRemovedDefault, forgetRoute } from '@/src/lib/route-preferences';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import { keepChosenRoute } from '@/src/lib/signing-route';

/** A result with a route to sign by: what a host takes as its pick. */
export type PickedRoute = RouteDraftResult & { readonly route: ResolvedRoute };

export function useRouteUse(
    account: string | null
): (result: RouteDraftResult, pick: (result: PickedRoute) => void) => void {
    const { showToast } = useToast();
    return useCallback(
        (result, pick) => {
            if (!account) return;
            const route = result.route;
            if (result.changed && route) pick({ ...result, route });
            // An explicit choice: the one-shot marker a removed default left has been answered.
            void clearRemovedDefault(account).catch(error =>
                console.warn('[useRouteUse] could not clear the removed default:', error)
            );
            const keep = result.keep;
            // Saving needs the route it saves; only a removal comes without one.
            if (!keep || (keep.action === 'save' && !result.route)) return;
            const write =
                keep.action === 'save' && result.route
                    ? keepChosenRoute({
                          account,
                          route: result.route,
                          remember: true,
                          prefix: keep.prefix,
                      })
                    : forgetRoute(account);
            void write
                .then(done => {
                    if (!done) return;
                    showToast(
                        keep.action === 'save' ? 'Default signer saved' : 'Default signer removed',
                        { type: 'success' }
                    );
                })
                .catch(error => console.warn('[useRouteUse] could not keep the default:', error));
        },
        [account, showToast]
    );
}

/** A signing host's pick from the chooser: the own key as such, any other route by its prefix. */
export function signingPick(route: {
    readonly chooseOwnKey: () => void;
    readonly choosePrefix: (prefix: RouteDraftResult['prefix']) => void;
}): (picked: PickedRoute) => void {
    return picked =>
        picked.route.hops.length === 0 ? route.chooseOwnKey() : route.choosePrefix(picked.prefix);
}
