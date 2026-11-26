import { getMobileAlertFailureMessage } from '../mobile-alert-result';

describe('mobile alert API result handling', () => {
    it.each([
        ['load', 'Could not load alerts. Try again.'],
        ['update', 'Could not update alert. Try again.'],
        ['delete', 'Could not delete alert. Try again.'],
    ] as const)('surfaces a failed %s result', (operation, message) => {
        expect(getMobileAlertFailureMessage(operation, false)).toBe(message);
    });

    it('does not report an error for a successful result', () => {
        expect(getMobileAlertFailureMessage('load', true)).toBeNull();
    });
});
