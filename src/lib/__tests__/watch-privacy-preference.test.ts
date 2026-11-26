import { decodeWatchPortfolioVisibility } from '../watch-privacy-preference';

describe('watch portfolio visibility preference', () => {
    it('defaults fresh, missing, malformed, and legacy values to off', () => {
        expect(decodeWatchPortfolioVisibility(undefined)).toBe(false);
        expect(decodeWatchPortfolioVisibility(null)).toBe(false);
        expect(decodeWatchPortfolioVisibility('true')).toBe(false);
        expect(decodeWatchPortfolioVisibility({ enabled: true })).toBe(false);
    });

    it('enables private values only for an explicit stored boolean true', () => {
        expect(decodeWatchPortfolioVisibility(true)).toBe(true);
        expect(decodeWatchPortfolioVisibility(false)).toBe(false);
    });
});
