import { suggestAccountName } from '@/src/lib/account-name';

describe('suggestAccountName', () => {
    it('starts at one on a fresh device', () => {
        expect(suggestAccountName([])).toBe('Account 1');
    });

    it('counts the accounts already there, whatever they are called', () => {
        expect(suggestAccountName(['Robin', 'Trading', 'Cold storage'])).toBe('Account 4');
    });

    it('steps past a number that is already taken', () => {
        expect(suggestAccountName(['Robin', 'Account 2'])).toBe('Account 3');
        expect(suggestAccountName(['Account 1', 'Account 2', 'Account 3'])).toBe('Account 4');
    });

    it('ignores case and stray spaces when checking what is taken', () => {
        expect(suggestAccountName(['  account 2  ', 'Robin'])).toBe('Account 3');
    });

    it('never collides with an existing name', () => {
        const existing = ['Account 2', 'Account 3', 'Account 4', 'Account 5'];
        expect(existing).not.toContain(suggestAccountName(existing));
    });
});
