jest.mock('@/src/lib/storage', () => ({ getData: jest.fn(), storeData: jest.fn() }));

import { screenBackgroundWash } from '../screen-background';

describe('the screens’ background', () => {
    it('washes an account’s own pages in its colour while that switch is on', () => {
        expect(screenBackgroundWash('account', { accountPages: true, otherPages: false })).toBe(
            'account'
        );
        expect(screenBackgroundWash('account', { accountPages: true, otherPages: true })).toBe(
            'account'
        );
    });

    it('gives them the accent like the rest when only the other pages’ switch is on', () => {
        expect(screenBackgroundWash('account', { accountPages: false, otherPages: true })).toBe(
            'accent'
        );
    });

    it('washes every other page in the accent only under its own switch', () => {
        expect(screenBackgroundWash('page', { accountPages: true, otherPages: false })).toBeNull();
        expect(screenBackgroundWash('page', { accountPages: false, otherPages: true })).toBe(
            'accent'
        );
    });

    it('leaves every page plain with both off', () => {
        for (const kind of ['account', 'page'] as const) {
            expect(
                screenBackgroundWash(kind, { accountPages: false, otherPages: false })
            ).toBeNull();
        }
    });
});
