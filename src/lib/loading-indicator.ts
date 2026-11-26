export const LOADING_INDICATOR_DELAY_MS = 200;

export type LoadingIndicatorState = 'ready' | 'loading' | 'failed';

export function shouldShowIndicator({
    state,
    elapsedMs,
    delayMs = LOADING_INDICATOR_DELAY_MS,
}: {
    state: LoadingIndicatorState;
    elapsedMs: number;
    delayMs?: number;
}): boolean {
    if (state === 'failed') return true;
    if (state !== 'loading') return false;
    return elapsedMs >= delayMs;
}
