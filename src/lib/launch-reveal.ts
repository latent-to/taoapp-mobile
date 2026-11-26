/**
 * The launch reveal's moments, each happening once per cold start. Whoever waits for one
 * is called when it comes — or at once, when it already has.
 *
 * - The kind is known: the root navigator has read whether Welcome opens (a first launch)
 *   or the tabs do (a returning one).
 * - The first screen is drawn: Welcome or the tabs have laid out, so there is something
 *   to open onto.
 * - The reveal is opening: the mask has started to grow; Welcome starts its own entrance.
 * - The reveal is done: the overlay is gone and the first screen stands alone.
 *
 * A warm start (back from the background) keeps the same JavaScript, so none of these
 * fire again and nothing replays.
 */
import { createOnceSignal } from './app-surface-readiness';
import type { LaunchKind } from './welcome/launch-timeline';

const kindKnown = createOnceSignal();
const firstScreenDrawn = createOnceSignal();
const opening = createOnceSignal();
const done = createOnceSignal();
let launchKind: LaunchKind = 'returning';
let revealEnded = false;

export function setLaunchKind(kind: LaunchKind): void {
    launchKind = kind;
    kindKnown.mark();
}

/** Called with the kind once it is known. */
export function onLaunchKind(listener: (kind: LaunchKind) => void): () => void {
    return kindKnown.on(() => listener(launchKind));
}

export const markFirstScreenDrawn = firstScreenDrawn.mark;
export const onFirstScreenDrawn = firstScreenDrawn.on;

export const markLaunchRevealOpening = opening.mark;
export const onLaunchRevealOpening = opening.on;

export function markLaunchRevealDone(): void {
    // Done implies opened: a reveal that was skipped still lets Welcome start.
    revealEnded = true;
    opening.mark();
    done.mark();
}

/**
 * Whether this launch's reveal has already played. A root that mounts again (a fast
 * refresh, a provider remounting) must not play it a second time.
 */
export function hasLaunchRevealEnded(): boolean {
    return revealEnded;
}
export const onLaunchRevealDone = done.on;

/**
 * Whether the reveal's overlay is over the app right now: from the cold start until it has
 * played, and again for as long as App Lock keeps the session locked. Nothing that asks the
 * user something — a system question included — should land on it.
 */
let revealShowing = true;
const showingListeners = new Set<() => void>();

export function setLaunchRevealShowing(showing: boolean): void {
    if (revealShowing === showing) return;
    revealShowing = showing;
    showingListeners.forEach(listener => listener());
}

export function isLaunchRevealShowing(): boolean {
    return revealShowing;
}

/** Told each time the overlay comes up over the app or goes. */
export function subscribeLaunchRevealShowing(listener: () => void): () => void {
    showingListeners.add(listener);
    return () => {
        showingListeners.delete(listener);
    };
}

/**
 * Welcome has just been completed. From here on, the reveal plays after every unlock as it
 * does for anyone who has been through Welcome before.
 */
const welcomeListeners = new Set<() => void>();

export function markWelcomeCompleted(): void {
    welcomeListeners.forEach(listener => listener());
}

export function onWelcomeCompleted(listener: () => void): () => void {
    welcomeListeners.add(listener);
    return () => {
        welcomeListeners.delete(listener);
    };
}
