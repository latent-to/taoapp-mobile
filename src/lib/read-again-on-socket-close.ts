/**
 * A read the node's socket closed under is asked once more — on a new connection, once the
 * app is on screen again.
 *
 * Put away for a few minutes, the app comes back to a socket that died while it slept, and
 * the first reads it sends go into it. That is not an answer about the account: it is asked
 * again rather than reported. Only that failure, only once, and only while the read is
 * still wanted; anything else is the read's own answer.
 */
import { AppState } from 'react-native';
import { SocketClosedError } from './subtensor-ws-client';

export type ReadAgainResult<T> = { status: 'read'; value: T } | { status: 'superseded' };

export async function readAgainOnSocketClose<T>(
    read: () => Promise<T>,
    options: {
        /** Resolves once the app is on screen. */
        untilActive: () => Promise<void>;
        /** False once a newer read owns the answer: this one is then not asked again. */
        stillWanted: () => boolean;
    }
): Promise<ReadAgainResult<T>> {
    try {
        return { status: 'read', value: await read() };
    } catch (error) {
        if (!(error instanceof SocketClosedError)) throw error;
        await options.untilActive();
        if (!options.stillWanted()) return { status: 'superseded' };
        return { status: 'read', value: await read() };
    }
}

/** Resolves once the app is in the foreground — at once when it already is. */
export function untilAppActive(): Promise<void> {
    if (AppState.currentState === 'active') return Promise.resolve();
    return new Promise(resolve => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') return;
            subscription.remove();
            resolve();
        });
    });
}
