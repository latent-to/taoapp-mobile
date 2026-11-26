/**
 * Savant's light — the ring round its field and the glow along the screen's edge — as one
 * app-wide switch: on while any Savant field is open or while Savant is thinking over an
 * answer. Whoever turns it on holds it and lets go; it goes out when nobody holds it, so
 * two fields, or a field and a pending answer, never switch it off under each other.
 */
import { useSyncExternalStore } from 'react';

let holds = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

/** Turns the light on until the returned release is called; releasing twice is harmless. */
export function holdSavantLight(): () => void {
    holds += 1;
    if (holds === 1) notify();
    let released = false;
    return () => {
        if (released) return;
        released = true;
        holds -= 1;
        if (holds === 0) notify();
    };
}

export function isSavantLightOn(): boolean {
    return holds > 0;
}

export function subscribeSavantLight(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function useSavantLightOn(): boolean {
    return useSyncExternalStore(subscribeSavantLight, isSavantLightOn);
}
