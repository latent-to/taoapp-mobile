/**
 * A tiny store for one persisted preference, shared by everything that renders it.
 *
 * The rules every preference here lives by:
 *  — the person's explicit choice always beats a read that was already in flight,
 *  — a failed write rolls the cache back and says so, so the UI never keeps
 *    claiming a state the next cold start would silently drop,
 *  — the disk is read once no matter how many screens ask,
 *  — until that read lands, the fallback is the value — the safe state never
 *    depends on a storage race.
 */
import { useEffect, useSyncExternalStore } from 'react';

export interface PreferenceStore<T> {
    /** The value as of right now: the stored one once loaded, the fallback before. */
    getCached(): T;
    /** An explicit value, including one equal to the fallback, has been read or set. */
    hasValue(): boolean;
    /** Whether the initial read failed; absence is then unknown, not an unset preference. */
    hasReadError(): boolean;
    subscribe(listener: () => void): () => void;
    /** Starts the storage read once; resolves to the value the store settled on. */
    load(): Promise<T>;
    /**
     * The disk has answered — with a value, with nothing, or with an error. Until then
     * the value is the fallback, which a screen may not want to draw as if it were chosen.
     */
    isLoaded(): boolean;
    /**
     * Optimistic: the person's choice is the truth the UI follows immediately.
     * Resolves false when the disk write failed — the cache is rolled back and
     * subscribers notified, so the caller only has to say "not saved".
     */
    set(value: T): Promise<boolean>;
}

/** `null` is the store's own "nothing yet" marker, so T must not include it. */
export function createPreferenceStore<T extends NonNullable<unknown>>(options: {
    read(): Promise<T | null>;
    write(value: T): Promise<void>;
    fallback: T;
}): PreferenceStore<T> {
    let cached: T | null = null;
    // What the disk is known to hold: the read's answer or the last write that
    // landed. `null` while unknown. A failed write rolls back to this, never to
    // whatever happened to be on screen when it started.
    let confirmed: T | null = null;
    let latestSet = 0;
    let writeQueue: Promise<unknown> = Promise.resolve();
    let readPromise: Promise<void> | null = null;
    let loaded = false;
    let readError = false;
    const listeners = new Set<() => void>();
    const notify = () => listeners.forEach(listener => listener());

    const current = () => (cached === null ? options.fallback : cached);

    const apply = (value: T | null) => {
        if (cached === value) return;
        cached = value;
        notify();
    };

    return {
        getCached: current,
        hasValue: () => cached !== null,
        hasReadError: () => readError,

        isLoaded: () => loaded,

        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        load() {
            if (!readPromise) {
                readPromise = options
                    .read()
                    .then(stored => {
                        // A write that already landed is newer than this read.
                        if (confirmed === null) confirmed = stored;
                        // A set that raced ahead of the read is the person's word;
                        // the disk does not get to talk over them. A pending or
                        // successful set leaves the cache non-null, so "still null"
                        // means "nothing on screen outranks the disk".
                        if (cached === null && stored !== null) apply(stored);
                    })
                    .catch(() => {
                        readError = true;
                    })
                    .then(() => {
                        // Said even when the value did not change: a disk holding what
                        // the fallback already showed is news to whoever waits on it.
                        loaded = true;
                        notify();
                    });
            }
            // The read is shared; the answer is not. A set made after the read
            // landed must be what the next caller gets.
            return readPromise.then(current);
        },

        async set(value) {
            const id = ++latestSet;
            apply(value);
            // Writes land in the order they were made, whatever the storage backend
            // does with concurrent calls — so the last choice is the one on disk, and
            // `confirmed` never goes back in time.
            const write = writeQueue.then(() => options.write(value));
            writeQueue = write.catch(() => {});
            try {
                await write;
                confirmed = value;
                return true;
            } catch {
                // The disk refused: the UI must not keep claiming a state that
                // will silently revert on the next cold start. A newer choice
                // already on screen is not this write's to undo.
                if (id === latestSet) apply(confirmed);
                return false;
            }
        },
    };
}

/** Whether the disk has answered yet, live — for a screen that waits before it draws. */
export function usePreferenceLoaded<T>(store: PreferenceStore<T>): boolean {
    const loaded = useSyncExternalStore(store.subscribe, store.isLoaded);
    useEffect(() => {
        void store.load();
    }, [store]);
    return loaded;
}

/** Live value for rendering — every consumer of the store sees the same frame. */
export function usePreference<T>(store: PreferenceStore<T>): T {
    const value = useSyncExternalStore(store.subscribe, store.getCached);
    useEffect(() => {
        void store.load();
    }, [store]);
    return value;
}
