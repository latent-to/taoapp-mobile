import {
    markAppSettled,
    markAppSurfaceReady,
    onAppSettled,
    onAppSurfaceReady,
} from '../app-surface-readiness';

describe("the app's start", () => {
    it('calls a waiter once, when the moment comes, and a late one at once', () => {
        const early = jest.fn();
        onAppSettled(early);
        expect(early).not.toHaveBeenCalled();
        markAppSettled();
        markAppSettled();
        expect(early).toHaveBeenCalledTimes(1);
        const late = jest.fn();
        onAppSettled(late);
        expect(late).toHaveBeenCalledTimes(1);
    });

    it('keeps the two moments apart, and forgets a waiter that stops waiting', () => {
        const surface = jest.fn();
        const gone = jest.fn();
        onAppSurfaceReady(surface);
        onAppSurfaceReady(gone)();
        markAppSurfaceReady();
        expect(surface).toHaveBeenCalledTimes(1);
        expect(gone).not.toHaveBeenCalled();
    });
});
