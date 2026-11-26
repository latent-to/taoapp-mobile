import {
    beginFearGreedHistoryRequest,
    cleanupPendingFearGreedHistoryRequest,
} from '../market/fear-greed-history-lifecycle';

describe('fear greed history lifecycle', () => {
    it('allows open -> close pending -> reopen transitions', () => {
        const open = beginFearGreedHistoryRequest(0);
        expect(open).toEqual({ requestId: 1, loaded: true, loading: true });

        const closePending = cleanupPendingFearGreedHistoryRequest(open.requestId);
        expect(closePending).toEqual({ requestId: 2, loaded: false, loading: false });

        const reopen = beginFearGreedHistoryRequest(closePending.requestId);
        expect(reopen).toEqual({ requestId: 3, loaded: true, loading: true });
    });
});
