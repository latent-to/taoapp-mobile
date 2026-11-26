/**
 * One run per key at a time, never a request lost. A call while a run of the same key is under
 * way waits for exactly one more run after it, whatever that run's end — so whatever changed
 * mid-run (a transfer that landed) is read after it, not before, and a failed run is tried again
 * for those who asked meanwhile. Each key keeps its own flight: another key never unseats it.
 * The run after is the newest `run` given, so it reads the caller's latest state.
 */
type Flight = {
    current: Promise<void>;
    next: Promise<void> | null;
    run: () => Promise<void>;
};

const ignore = () => undefined;

export function createRerunFlight() {
    const flights = new Map<string, Flight>();

    const start = (key: string, flight: Flight): Promise<void> => {
        // Started at once; a run that throws before its first await still rejects.
        const current = (async () => flight.run())();
        flight.current = current;
        void current.then(ignore, ignore).then(() => {
            // Last of its key: the slot goes, and the next call starts afresh.
            if (flight.current === current && flight.next === null) flights.delete(key);
        });
        return current;
    };

    return (key: string, run: () => Promise<void>): Promise<void> => {
        const flight = flights.get(key);
        if (flight === undefined) {
            const fresh: Flight = { current: Promise.resolve(), next: null, run };
            flights.set(key, fresh);
            return start(key, fresh);
        }
        flight.run = run;
        flight.next ??= flight.current.then(ignore, ignore).then(() => {
            flight.next = null;
            return start(key, flight);
        });
        return flight.next;
    };
}
