/**
 * What a site's request says on its slider (`signingSlider`), kept apart from the strings a site
 * reads back (`site-signers.ts`, docs/dapp-integration.md): a wording change here is never a
 * change of the contract.
 */
import type { IssueLine } from '@/src/lib/signing-slider';

/** A request past its time: the slider's word, the cure in it. */
export const EXPIRED_WORD = 'Expired — ask the site again';

/** The slider of a request signed through a route: expired, or its route still being read. */
export function siteRoutedIssue(input: {
    readonly expired: boolean;
    readonly planned: boolean;
}): IssueLine | null {
    if (input.expired) return { word: EXPIRED_WORD, cause: 'blocker' };
    if (!input.planned) return { word: 'Finding the route…', cause: 'wait' };
    return null;
}

/** The slider of a request the account signs itself: only time can stop it. */
export function siteDirectIssue(expired: boolean): IssueLine | null {
    return expired ? { word: EXPIRED_WORD, cause: 'blocker' } : null;
}

/** A sign-in this phone will not give: for another site, or for one it could not confirm. */
export function signInRefusalIssue(reason: 'other-site' | 'unconfirmed'): IssueLine {
    return {
        word: reason === 'other-site' ? 'Not signed: another site' : 'Site not confirmed',
        cause: 'blocker',
    };
}
