import {
    getWatchSyncStatusText,
    mergeWatchStatus,
    shouldRenderWatchSettings,
} from '../watch-sync-status';

describe('Apple Watch settings status', () => {
    it('uses only native transport facts and does not infer installation', () => {
        expect(getWatchSyncStatusText(null)).toBe('Checking sync status…');
        expect(getWatchSyncStatusText({ state: 'notPaired', updatedAt: 1, isPaired: false })).toBe(
            'No paired watch detected'
        );
        expect(
            getWatchSyncStatusText({
                state: 'notInstalled',
                updatedAt: 1,
                isPaired: true,
                isWatchAppInstalled: false,
            })
        ).toBe('TAOApp is not installed on the watch');
        expect(getWatchSyncStatusText({ state: 'notPaired', updatedAt: 1 })).toBe(
            'Watch sync is unavailable'
        );
        expect(getWatchSyncStatusText({ state: 'unavailable', updatedAt: 1 })).toBe(
            'Watch sync is unavailable'
        );
    });

    it('keeps queued, current, and failure states distinct', () => {
        expect(getWatchSyncStatusText({ state: 'queued', updatedAt: 1 })).toContain('Waiting');
        expect(getWatchSyncStatusText({ state: 'current', updatedAt: 1 })).toContain('up to date');
        expect(getWatchSyncStatusText({ state: 'transferFailure', updatedAt: 1 })).toContain(
            'retry'
        );
    });
});

describe('Apple Watch settings platform scope', () => {
    it('renders only on iOS and does not imply Wear OS support', () => {
        expect(shouldRenderWatchSettings('ios')).toBe(true);
        expect(shouldRenderWatchSettings('android')).toBe(false);
        expect(shouldRenderWatchSettings('web')).toBe(false);
    });
});

describe('watch status after a publish', () => {
    const paired = {
        state: 'current',
        updatedAt: 1,
        isPaired: true,
        isWatchAppInstalled: true,
    } as const;

    it('keeps a known pairing when the publish answer says nothing about it', () => {
        const next = mergeWatchStatus(paired, { state: 'coalesced', updatedAt: 2 });
        expect(next.state).toBe('coalesced');
        expect(next.isPaired).toBe(true);
        expect(next.isWatchAppInstalled).toBe(true);
    });

    it('takes a pairing the answer does carry, unpaired included', () => {
        const next = mergeWatchStatus(paired, {
            state: 'notPaired',
            updatedAt: 2,
            isPaired: false,
        });
        expect(next.isPaired).toBe(false);
    });

    it('invents nothing before anything is known', () => {
        expect(mergeWatchStatus(null, { state: 'queued', updatedAt: 1 }).isPaired).toBeUndefined();
    });
});
