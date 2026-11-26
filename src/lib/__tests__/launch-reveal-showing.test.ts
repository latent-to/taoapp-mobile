import {
    isLaunchRevealShowing,
    setLaunchRevealShowing,
    subscribeLaunchRevealShowing,
} from '../launch-reveal';

describe('whether the reveal is over the app', () => {
    it('starts up, and tells every listener each time it comes or goes', () => {
        expect(isLaunchRevealShowing()).toBe(true);
        const seen: boolean[] = [];
        const stop = subscribeLaunchRevealShowing(() => seen.push(isLaunchRevealShowing()));
        setLaunchRevealShowing(false);
        setLaunchRevealShowing(false);
        // App Lock brings the reveal back over the app.
        setLaunchRevealShowing(true);
        stop();
        setLaunchRevealShowing(false);
        expect(seen).toEqual([false, true]);
    });
});
