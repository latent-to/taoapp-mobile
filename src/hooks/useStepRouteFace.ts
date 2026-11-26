/**
 * The slider's face for a reviewed step (Account operations, the Pending item): the one state
 * machine of Send and Swap, fed from the step's plan. More than one live way without the stored
 * default or an explicit choice is the "Choose signer" button; a removed default, or one this
 * call refuses, puts its reason on the button. The default is read here once for the page:
 * the chooser takes it from this hook too.
 */
import { useDefaultRoute } from '@/src/hooks/useDefaultRoute';
import type { StepReview } from '@/src/hooks/useReviewedStep';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import { defaultBlockedReason } from '@/src/lib/route-chooser';
import { sliderFaceOf, type SliderFace } from '@/src/lib/route-face';
import type { RoutePreference } from '@/src/lib/route-preferences';
import { routeMatchesPreference, type ResolvedRoute } from '@/src/lib/route-resolver';
import type { StoredWallet } from '@/src/types/wallet';

export function useStepRouteFace(input: {
    readonly account: StoredWallet | null;
    readonly review: StepReview<unknown> | null;
    /** Live routes the step's own rules leave standing (its `allows`, the flow's cuts). */
    readonly liveCount: number;
    readonly refuse?: (route: ResolvedRoute) => string | null;
    readonly labelOf: (account: PublicKeyHex) => string;
}): { readonly face: SliderFace; readonly stored: RoutePreference | null } {
    const { preference: stored, removed } = useDefaultRoute(input.account?.address ?? null);
    const review = input.review;
    // No review yet, or the account's own direct signature: a plain slide, nothing to choose.
    if (review === null || review.kind !== 'routed') {
        return { face: { kind: 'slider', icon: false }, stored };
    }
    const routes = review.plan.routes;
    return {
        face: sliderFaceOf({
            settling: false,
            routeCount: routes.length,
            liveCount: input.liveCount,
            defaultValid:
                stored !== null &&
                review.plan.route.hops.length === stored.prefix.length &&
                routeMatchesPreference(review.plan.route, stored),
            defaultKept: stored !== null,
            chosen: review.request.chosen !== undefined,
            removed,
            defaultBlocked: defaultBlockedReason({
                routes,
                stored,
                ...(input.refuse ? { refuse: input.refuse } : {}),
                verb: 'sign this',
                labelOf: input.labelOf,
            }),
        }),
        stored,
    };
}
