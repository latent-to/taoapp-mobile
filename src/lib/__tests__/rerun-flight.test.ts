import { createRerunFlight } from '../rerun-flight';

function gate() {
    let open!: () => void;
    const promise = new Promise<void>(resolve => (open = resolve));
    return { promise, open };
}

describe('createRerunFlight', () => {
    it('runs once more after a run, however many asked during it, and both callers wait', async () => {
        const flight = createRerunFlight();
        const first = gate();
        let runs = 0;
        const run = async () => {
            runs += 1;
            if (runs === 1) await first.promise;
        };
        let secondDone = false;
        const a = flight('k', run);
        const b = flight('k', run).then(() => (secondDone = true));
        void flight('k', run);
        expect(runs).toBe(1);
        first.open();
        await Promise.all([a, b]);
        // The requests made mid-run fold into one more run — not dropped, not repeated.
        expect(runs).toBe(2);
        expect(secondDone).toBe(true);
    });

    it('starts a fresh run for another key, and again once the last one is done', async () => {
        const flight = createRerunFlight();
        let runs = 0;
        const run = async () => {
            runs += 1;
        };
        await Promise.all([flight('a', run), flight('b', run)]);
        expect(runs).toBe(2);
        await flight('a', run);
        expect(runs).toBe(3);
    });

    it('still runs once more for those who asked during a run that failed', async () => {
        const flight = createRerunFlight();
        const first = gate();
        let runs = 0;
        const failing = async () => {
            runs += 1;
            await first.promise;
            throw new Error('offline');
        };
        const a = flight('k', failing);
        const b = flight('k', async () => {
            runs += 1;
        });
        first.open();
        await expect(a).rejects.toThrow('offline');
        // The mid-run request is not handed the first failure: it gets its own run.
        await expect(b).resolves.toBeUndefined();
        expect(runs).toBe(2);
    });

    it('keeps a key in one flight while another key runs beside it', async () => {
        const flight = createRerunFlight();
        const first = gate();
        const started: string[] = [];
        const run = (name: string, wait?: Promise<void>) => async () => {
            started.push(name);
            if (wait) await wait;
        };
        const a = flight('a', run('a1', first.promise));
        const b = flight('b', run('b1'));
        // Asked again after b took its turn: a is still under way, so this waits for it.
        const a2 = flight('a', run('a2'));
        await b;
        expect(started).toEqual(['a1', 'b1']);
        first.open();
        await Promise.all([a, a2]);
        expect(started).toEqual(['a1', 'b1', 'a2']);
    });
});
