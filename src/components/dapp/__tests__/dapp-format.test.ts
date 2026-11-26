import { deliveryToast } from '../dapp-format';

describe('deliveryToast', () => {
    it('says what became of a signed answer', () => {
        expect(deliveryToast('delivered', 'Signed in')).toEqual({
            text: 'Signed in',
            type: 'success',
        });
        expect(deliveryToast('kept', 'Signed in')).toEqual({
            text: 'Signed — it reaches the site once online',
            type: 'info',
        });
    });

    it('promises nothing for a request the site no longer waits for', () => {
        const toast = deliveryToast('gone', 'Signed in');
        expect(toast.type).toBe('error');
        expect(toast.text).not.toContain('once online');
        expect(toast.text).toBe('Not sent: the site stopped waiting. Ask it again.');
    });
});
