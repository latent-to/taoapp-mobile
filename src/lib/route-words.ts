/**
 * The words every signing surface says of a route: what it says of one it could not read — the
 * slide, the send field, the site's sheet — and what its slider asks. Its own module, free of
 * runtime imports, so the light form reducers (`send-transfer`, `swap/cta`) and the slider say
 * them without loading the route planner.
 */
import type { StageKind } from './route-calls';

export const ROUTE_UNREAD_SENTENCE = 'Could not read the route';

/** What a slider asks and what letting go of it does: "Slide to send" / "Release to send". */
export interface SlideWords {
    readonly slide: string;
    readonly release: string;
}

/** A slider's words where nothing more particular is given. */
export const SIGN_WORDS: SlideWords = { slide: 'Slide to sign', release: 'Release to sign' };

/**
 * A slider's words for what its route signs first: a route that waits opens an operation for
 * approval or announces the call, and says so; one that signs the call itself (or no route at
 * all) keeps the page's own words (`own`), else the default. One place for every slider that
 * signs through a route (Send, Swap, Create Proxy, a site's transaction, Pending).
 */
export function routeSlideWords(
    firstStage: StageKind | null | undefined,
    own: SlideWords = SIGN_WORDS
): SlideWords {
    switch (firstStage) {
        case 'open-multisig':
        case 'open-step':
            return { slide: 'Slide to start approval', release: 'Release to start approval' };
        case 'announce':
            return { slide: 'Slide to announce', release: 'Release to announce' };
        // Never a first stage: an announced call runs in a stage after its announcement.
        case 'execute-announced':
        case 'submit':
        case 'approve-multisig':
        case null:
        case undefined:
            return own;
        default: {
            // A stage this build does not know signs as the page says; a new kind is named
            // above before it compiles.
            const unknown: never = firstStage;
            void unknown;
            return own;
        }
    }
}
