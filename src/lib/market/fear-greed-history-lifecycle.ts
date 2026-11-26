export interface FearGreedHistoryLifecycleState {
    requestId: number;
    loaded: boolean;
    loading: boolean;
}

export function beginFearGreedHistoryRequest(requestId: number): FearGreedHistoryLifecycleState {
    return {
        requestId: requestId + 1,
        loaded: true,
        loading: true,
    };
}

export function cleanupPendingFearGreedHistoryRequest(
    requestId: number
): FearGreedHistoryLifecycleState {
    return {
        requestId: requestId + 1,
        loaded: false,
        loading: false,
    };
}
