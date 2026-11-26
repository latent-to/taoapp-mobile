/**
 * The app's start, as two moments that each happen once. Whoever waits for one is called
 * when it comes — or at once, when it has already come.
 *
 * - The surface is ready: the splash is gone and the root view is laid out, so a system
 *   dialog lands on the app rather than on the splash.
 * - The app is settled: the first screen is up and still — the Welcome screen once its
 *   entrance has run, the tabs as soon as the surface is ready. Heavy work that is not
 *   for this moment (building the GPU pipelines of a light nobody has asked for yet)
 *   waits for it, so it never lands on the frames of the app's first entrance.
 */
type Listener = () => void;

/** A moment that happens once: listeners are called when it comes, or at once if it has. */
export function createOnceSignal() {
    let fired = false;
    const listeners = new Set<Listener>();
    return {
        mark(): void {
            if (fired) return;
            fired = true;
            listeners.forEach(listener => listener());
            listeners.clear();
        },
        on(listener: Listener): () => void {
            if (fired) {
                listener();
                return () => {};
            }
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}

const surfaceReady = createOnceSignal();
const settled = createOnceSignal();

export const markAppSurfaceReady = surfaceReady.mark;
export const onAppSurfaceReady = surfaceReady.on;

export const markAppSettled = settled.mark;
export const onAppSettled = settled.on;
