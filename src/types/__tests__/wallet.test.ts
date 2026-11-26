import {
    isInAppSource,
    isStoredSource,
    isWalletSource,
    WALLET_SOURCES,
    type WalletSource,
} from '@/src/types/wallet';

describe('isInAppSource', () => {
    // The one predicate behind every "can it sign / reveal / back up" gate:
    // its truth table is the security boundary, so it is written out in full.
    const table: Record<WalletSource, boolean> = {
        created: true,
        imported: true,
        viewonly: false,
        ledger: false,
        dev: true,
    };

    it.each(Object.entries(table))('answers %s with %s', (source, expected) => {
        expect(isInAppSource(source as WalletSource)).toBe(expected);
    });
});

describe('isStoredSource', () => {
    // Behind backup, restore, the launch account and the last-account warning: a dev account is
    // lent while shown, never kept in the wallet store.
    const table: Record<WalletSource, boolean> = {
        created: true,
        imported: true,
        viewonly: true,
        ledger: true,
        dev: false,
    };

    it.each(Object.entries(table))('answers %s with %s', (source, expected) => {
        expect(isStoredSource(source as WalletSource)).toBe(expected);
    });

    it('is true of exactly the sources the wallet store can hold', () => {
        for (const source of Object.keys(table) as WalletSource[]) {
            expect(isStoredSource(source)).toBe(isWalletSource(source));
        }
    });
});

describe('isWalletSource', () => {
    it('knows every source the app still adds accounts from', () => {
        for (const source of WALLET_SOURCES) expect(isWalletSource(source)).toBe(true);
    });

    it('refuses a dev account: the wallet store never holds one, so no restore brings it back', () => {
        expect(isWalletSource('dev')).toBe(false);
    });

    it('refuses a source this build no longer knows, and anything that is not one', () => {
        for (const value of ['walletconnect', '', 'Created', undefined, null, 1, {}]) {
            expect(isWalletSource(value)).toBe(false);
        }
    });
});
