import { createPreferenceStore } from '@/src/lib/preference-store';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const settle = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** A disk whose writes are answered by hand, in whatever order a test chooses. */
function manualDisk<T>(stored: T | null) {
    const writes: Array<{ value: T } & ReturnType<typeof deferred<void>>> = [];
    return {
        writes,
        read: async () => stored,
        write: (value: T) => {
            const call = { value, ...deferred<void>() };
            writes.push(call);
            return call.promise;
        },
    };
}

describe('preference store', () => {
    it.each([null, false, true])('distinguishes absent from explicit %s', async stored => {
        const store = createPreferenceStore<boolean>({
            read: async () => stored,
            write: async () => {},
            fallback: false,
        });
        expect(store.hasValue()).toBe(false);
        await store.load();
        expect(store.hasValue()).toBe(stored !== null);
        await store.set(false);
        expect(store.hasValue()).toBe(true);
    });

    it('rolls a failed first choice back to undecided', async () => {
        const store = createPreferenceStore<boolean>({
            read: async () => null,
            write: async () => {
                throw new Error('disk unavailable');
            },
            fallback: false,
        });
        await store.load();
        const saving = store.set(false);
        expect(store.hasValue()).toBe(true);
        await expect(saving).resolves.toBe(false);
        expect(store.hasValue()).toBe(false);
    });
    it('serves the fallback before the disk has answered', () => {
        const store = createPreferenceStore<boolean>({
            read: () => new Promise(() => {}),
            write: async () => {},
            fallback: true,
        });
        expect(store.getCached()).toBe(true);
    });

    it('applies a stored value once loaded and tells subscribers', async () => {
        const store = createPreferenceStore<boolean>({
            read: async () => false,
            write: async () => {},
            fallback: true,
        });
        const listener = jest.fn();
        store.subscribe(listener);

        await store.load();

        expect(store.getCached()).toBe(false);
        expect(listener).toHaveBeenCalled();
    });

    it('falls back when the disk read itself fails', async () => {
        const store = createPreferenceStore<number>({
            read: async () => {
                throw new Error('storage unavailable');
            },
            write: async () => {},
            fallback: 300,
        });

        await expect(store.load()).resolves.toBe(300);
    });

    it('never lets a slow read talk over an explicit set', async () => {
        const read = deferred<boolean | null>();
        const store = createPreferenceStore<boolean>({
            read: () => read.promise,
            write: async () => {},
            fallback: true,
        });

        const loading = store.load();
        await store.set(true);
        // The read that was already in flight resolves to the old disk value.
        read.resolve(false);
        await loading;

        expect(store.getCached()).toBe(true);
    });

    it('rolls the cache back when the disk refuses the write', async () => {
        const store = createPreferenceStore<boolean>({
            read: async () => true,
            write: async () => {
                throw new Error('disk unavailable');
            },
            fallback: true,
        });
        await store.load();
        const listener = jest.fn();
        store.subscribe(listener);

        const ok = await store.set(false);

        expect(ok).toBe(false);
        expect(store.getCached()).toBe(true);
        // Off, then back on: the UI saw the attempt and saw it undone.
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('rolls a failure back to the last value that reached the disk', async () => {
        const disk = manualDisk<number>(300);
        const store = createPreferenceStore<number>({ ...disk, fallback: 300 });
        await store.load();

        const saved = store.set(60);
        await settle();
        disk.writes[0].resolve();
        await saved;
        const failed = store.set(0);
        await settle();
        disk.writes[1].reject(new Error('disk unavailable'));
        await failed;

        expect(store.getCached()).toBe(60);
    });

    it('keeps a successful write as the truth when a slower read lands after it', async () => {
        const read = deferred<number | null>();
        const store = createPreferenceStore<number>({
            read: () => read.promise,
            write: jest
                .fn()
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(new Error('disk unavailable')),
            fallback: 300,
        });

        const loading = store.load();
        await store.set(60);
        read.resolve(300);
        await loading;
        await store.set(0);

        expect(store.getCached()).toBe(60);
    });

    it('writes in the order the choices were made, one at a time', async () => {
        const disk = manualDisk<number>(300);
        const store = createPreferenceStore<number>({ ...disk, fallback: 300 });
        await store.load();

        void store.set(60);
        void store.set(0);
        await settle();

        // The second write has not started while the first is still out.
        expect(disk.writes.map(call => call.value)).toEqual([60]);
        disk.writes[0].resolve();
        await settle();
        expect(disk.writes.map(call => call.value)).toEqual([60, 0]);
    });

    it('does not let an older failed write undo a newer choice', async () => {
        const disk = manualDisk<number>(300);
        const store = createPreferenceStore<number>({ ...disk, fallback: 300 });
        await store.load();

        const older = store.set(60);
        const newer = store.set(0);
        await settle();
        disk.writes[0].reject(new Error('disk unavailable'));
        await expect(older).resolves.toBe(false);
        // The newer choice is still on its way to the disk and stays on screen.
        expect(store.getCached()).toBe(0);
        await settle();
        disk.writes[1].resolve();

        await expect(newer).resolves.toBe(true);
        expect(store.getCached()).toBe(0);
    });

    it('rolls a failed latest write back to what the disk holds, not to the screen', async () => {
        const disk = manualDisk<number>(300);
        const store = createPreferenceStore<number>({ ...disk, fallback: 300 });
        await store.load();

        const a = store.set(60);
        const b = store.set(0);
        await settle();
        disk.writes[0].reject(new Error('disk unavailable'));
        await a;
        await settle();
        disk.writes[1].reject(new Error('disk unavailable'));
        await b;

        // Neither write landed: the disk still says 300, and so does the screen.
        expect(store.getCached()).toBe(300);
    });

    it('lets the read land after a write failed before it', async () => {
        const read = deferred<number | null>();
        const store = createPreferenceStore<number>({
            read: () => read.promise,
            write: async () => {
                throw new Error('disk unavailable');
            },
            fallback: 300,
        });

        const loading = store.load();
        await expect(store.set(60)).resolves.toBe(false);
        read.resolve(0);
        await loading;

        expect(store.getCached()).toBe(0);
    });

    it('answers a later load with the value set after the read landed', async () => {
        const store = createPreferenceStore<number>({
            read: async () => 300,
            write: async () => {},
            fallback: 300,
        });
        await store.load();

        await store.set(60);

        // The copy path awaits load() at copy time; it must see 60, not the 300
        // the first read settled on.
        await expect(store.load()).resolves.toBe(60);
    });

    it('reads the disk once no matter how many screens ask', async () => {
        const read = jest.fn(async () => true);
        const store = createPreferenceStore<boolean>({
            read,
            write: async () => {},
            fallback: true,
        });

        await Promise.all([store.load(), store.load(), store.load()]);

        expect(read).toHaveBeenCalledTimes(1);
    });
});

describe('preference store: knowing the disk has answered', () => {
    it('says loaded once the read lands — and tells subscribers even when nothing changed', async () => {
        const store = createPreferenceStore<boolean>({
            read: async () => true,
            write: async () => {},
            fallback: true,
        });
        const listener = jest.fn();
        store.subscribe(listener);
        expect(store.isLoaded()).toBe(false);
        await store.load();
        await settle();
        // The disk held what the fallback already showed: the value did not move, but
        // whoever waits for the read still has to hear it landed.
        expect(store.isLoaded()).toBe(true);
        expect(listener).toHaveBeenCalled();
    });

    it('says loaded when the read itself fails — a broken disk must not hold a screen', async () => {
        const store = createPreferenceStore<boolean>({
            read: async () => {
                throw new Error('disk unavailable');
            },
            write: async () => {},
            fallback: false,
        });
        await store.load();
        await settle();
        expect(store.isLoaded()).toBe(true);
        expect(store.getCached()).toBe(false);
    });
});
