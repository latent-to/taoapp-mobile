import { isSignerDeclined } from '../signer-declined';

describe('a connected wallet saying no', () => {
    it('is read from the standard code or the words wallets use', () => {
        expect(isSignerDeclined({ code: 4001, message: 'x' }, false)).toBe(true);
        expect(isSignerDeclined(new Error('User rejected the request'), false)).toBe(true);
        expect(isSignerDeclined(new Error('User denied signing'), false)).toBe(true);
        expect(isSignerDeclined(new Error('Request cancelled'), false)).toBe(true);
    });

    it('is never a real failure, and never comes from the app’s own keys', () => {
        expect(isSignerDeclined(new Error('Inability to pay some fees'), false)).toBe(false);
        // The app's keys sign without asking: whatever they throw went wrong.
        expect(isSignerDeclined(new Error('User rejected the request'), true)).toBe(false);
    });
});
