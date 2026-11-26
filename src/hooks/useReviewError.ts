/**
 * What the last attempt to sign said, kept exactly as long as its cause: an error belongs to the
 * review it happened on (the form's identity — account, network, the figures and choices the
 * person made), and goes for good the first time the form stands on another. Nothing clears it
 * case by case.
 *
 * A change the page removes by itself — figures moved under a review, a route to read again —
 * sets no error at all: the page only reads again (`reread`). Met twice in a row on the same
 * review, the second is said after all, so a condition that does not go away is never a silent
 * loop of resets.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** The form's identity at the moment an attempt starts. */
export interface ReviewMark {
    /** Every cause the error is about, the page's own re-reads included. */
    readonly identity: string;
    /** The same without the page's own re-read counters: what a re-read leaves as it was. */
    readonly stable: string;
}

export function useReviewError<E>(
    identity: string,
    stable: string
): {
    readonly error: E | null;
    /** The mark to record an attempt's outcome under, taken as the attempt starts. */
    readonly mark: () => ReviewMark;
    /**
     * Sets the error for the review it happened on, or clears it with null as an attempt starts
     * (which keeps a run of re-reads counting: the next one of the same kind is said).
     */
    readonly set: (error: E | null, at: ReviewMark) => void;
    /**
     * Whether the page may read again silently for this change (`kind`); false the second time
     * in a row on the same review — then the caller sets the error instead.
     */
    readonly reread: (kind: string, at: ReviewMark) => boolean;
} {
    const [kept, setKept] = useState<{ error: E; identity: string } | null>(null);
    const now = useRef<ReviewMark>({ identity, stable });
    now.current = { identity, stable };
    const lastReread = useRef<string | null>(null);

    // Dropped for good on the first render that stands on another review: coming back to the
    // same figures does not bring a stale error back.
    const shown = kept !== null && kept.identity === identity ? kept.error : null;
    useEffect(() => {
        if (kept !== null && kept.identity !== identity) setKept(null);
    }, [kept, identity]);
    useEffect(() => {
        lastReread.current = null;
    }, [stable]);

    const mark = useCallback(() => now.current, []);
    const set = useCallback((error: E | null, at: ReviewMark) => {
        // An outcome of its own ends a run of re-reads; clearing for a new attempt does not.
        if (error !== null) lastReread.current = null;
        setKept(error === null ? null : { error, identity: at.identity });
    }, []);
    const reread = useCallback((kind: string, at: ReviewMark) => {
        const key = `${at.stable}|${kind}`;
        if (lastReread.current === key) return false;
        lastReread.current = key;
        setKept(null);
        return true;
    }, []);
    return { error: shown, mark, set, reread };
}
