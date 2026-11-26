/**
 * The longest a deferred task waits for idle time. Under steady JS work (live prices, a busy
 * socket) the thread may never fall idle on its own, and a focus or a read must still happen.
 */
const IDLE_TIMEOUT_MS = 500;

/**
 * Runs a task when the JS thread next has idle time — once a screen's first renders are done —
 * and at the latest after `IDLE_TIMEOUT_MS`. React Native 0.88 removed InteractionManager;
 * `requestIdleCallback` is its own replacement.
 */
export function runWhenIdle(task: () => void): { cancel: () => void } {
    const id = requestIdleCallback(() => task(), { timeout: IDLE_TIMEOUT_MS });
    return { cancel: () => cancelIdleCallback(id) };
}
