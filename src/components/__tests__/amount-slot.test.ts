jest.mock('@/src/theme', () => ({}));
jest.mock('@/src/hooks/useModeLayout', () => ({}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

import { resolveAmountSlot } from '../ui/AmountSlot';

describe('the slot above the pad', () => {
    it('offers the shares, then the slider, and names a wrong amount', () => {
        expect(resolveAmountSlot({ busy: false, amountAtFault: false, entered: false })).toBe(
            'chips'
        );
        expect(resolveAmountSlot({ busy: false, amountAtFault: false, entered: true })).toBe(
            'slider'
        );
        expect(resolveAmountSlot({ busy: false, amountAtFault: true, entered: true })).toBe(
            'fault'
        );
    });

    it('keeps the slider through a flight, whatever the amount', () => {
        expect(resolveAmountSlot({ busy: true, amountAtFault: true, entered: false })).toBe(
            'slider'
        );
    });
});
