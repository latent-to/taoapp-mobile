import { LOADING_INDICATOR_DELAY_MS, shouldShowIndicator } from '../loading-indicator';

describe('loading indicator', () => {
    it('keeps quick loading hidden', () => {
        expect(
            shouldShowIndicator({
                state: 'loading',
                elapsedMs: LOADING_INDICATOR_DELAY_MS - 1,
            })
        ).toBe(false);
    });

    it('shows slow loading after the delay', () => {
        expect(
            shouldShowIndicator({
                state: 'loading',
                elapsedMs: LOADING_INDICATOR_DELAY_MS,
            })
        ).toBe(true);
    });

    it('shows failure immediately even during the loading delay', () => {
        expect(
            shouldShowIndicator({
                state: 'failed',
                elapsedMs: 0,
            })
        ).toBe(true);
    });
});
