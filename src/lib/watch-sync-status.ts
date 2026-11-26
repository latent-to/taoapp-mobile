import type { WatchConnectivityStatus } from './watch-connectivity';

/**
 * Whether this device can talk to a watch at all. Only iOS today; a Wear OS build would widen
 * this check without renaming anything the user or the settings screen sees.
 */
export function shouldRenderWatchSettings(platformOS: string): boolean {
    return platformOS === 'ios';
}

export function getWatchSyncStatusText(status: WatchConnectivityStatus | null): string {
    if (!status) return 'Checking sync status…';
    switch (status.state) {
        case 'notPaired':
            return status.isPaired === false
                ? 'No paired watch detected'
                : 'Watch sync is unavailable';
        case 'notInstalled':
            return status.isPaired === true && status.isWatchAppInstalled === false
                ? 'TAOApp is not installed on the watch'
                : 'Watch sync is unavailable';
        case 'activating':
        case 'queued':
        case 'sent':
            return 'Waiting for watch sync';
        case 'current':
            return 'Watch is up to date';
        case 'coalesced':
            return 'Latest data is already queued';
        case 'staleRejected':
            return 'A newer update is already queued';
        case 'invalidSnapshot':
        case 'transferFailure':
            return 'Watch sync needs retry';
        case 'unavailable':
            return 'Watch sync is unavailable';
    }
}

/**
 * The status to show after a publish reports back. A publish answers about the transfer —
 * queued, coalesced, failed — and not always about the pairing, so a pairing fact already
 * known is kept until an answer that carries one replaces it. Without this a routine
 * portfolio poll would read as "no watch" for a moment every time it published.
 */
export function mergeWatchStatus(
    previous: WatchConnectivityStatus | null,
    next: WatchConnectivityStatus
): WatchConnectivityStatus {
    return {
        ...next,
        isPaired: next.isPaired ?? previous?.isPaired,
        isWatchAppInstalled: next.isWatchAppInstalled ?? previous?.isWatchAppInstalled,
    };
}
