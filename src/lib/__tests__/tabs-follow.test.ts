import { createTabsFollow } from '@/src/lib/screen-ground';

describe('createTabsFollow', () => {
    it('follows only a page opened on a tab', () => {
        const normal = createTabsFollow(false);
        expect(normal.onBandLayout(320)).toBeNull();
        expect(normal.onContentSize()).toBeNull();
    });

    it('pins to every band layout, even one at zero, and re-pins to the band it last saw', () => {
        const follow = createTabsFollow(true);
        // The band not laid out yet: a content measure has nowhere to go.
        expect(follow.onContentSize()).toBeNull();
        expect(follow.onBandLayout(0)).toBe(0);
        expect(follow.onBandLayout(321)).toBe(321);
        // A content growth in the same turn re-pins to the freshest place, never to
        // anything render-lagged that would send the scroll back a layout.
        expect(follow.onContentSize()).toBe(321);
    });

    it('a drag releases it for good', () => {
        const follow = createTabsFollow(true);
        follow.onBandLayout(321);
        follow.release();
        expect(follow.onBandLayout(322)).toBeNull();
        expect(follow.onContentSize()).toBeNull();
    });
});
