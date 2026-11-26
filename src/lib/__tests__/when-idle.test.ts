import { runWhenIdle } from '../when-idle';

type IdleCallback = (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void;

describe('runWhenIdle', () => {
    let queued: Map<number, IdleCallback>;
    let options: Array<{ timeout?: number } | undefined>;
    const original = {
        request: globalThis.requestIdleCallback,
        cancel: globalThis.cancelIdleCallback,
    };

    beforeEach(() => {
        queued = new Map();
        options = [];
        let next = 1;
        globalThis.requestIdleCallback = ((callback: IdleCallback, opts?: { timeout?: number }) => {
            const id = next++;
            queued.set(id, callback);
            options.push(opts);
            return id;
        }) as typeof globalThis.requestIdleCallback;
        globalThis.cancelIdleCallback = ((id: number) => {
            queued.delete(id);
        }) as typeof globalThis.cancelIdleCallback;
    });

    afterEach(() => {
        globalThis.requestIdleCallback = original.request;
        globalThis.cancelIdleCallback = original.cancel;
    });

    const fireAll = () => {
        for (const callback of queued.values())
            callback({ didTimeout: false, timeRemaining: () => 0 });
        queued.clear();
    };

    it('runs the task only once the thread is idle', () => {
        const task = jest.fn();
        runWhenIdle(task);
        expect(task).not.toHaveBeenCalled();
        fireAll();
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('bounds the wait, so steady work cannot hold the task back for ever', () => {
        runWhenIdle(() => undefined);
        expect(options[0]?.timeout).toBeGreaterThan(0);
    });

    it('never runs a task that was cancelled first', () => {
        const task = jest.fn();
        runWhenIdle(task).cancel();
        fireAll();
        expect(task).not.toHaveBeenCalled();
    });
});
