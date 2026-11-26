import { carriedSourceAmount, stepAccountDraft } from '../swap/draft';

describe('carriedSourceAmount', () => {
    it('keeps what was typed into the pay field', () => {
        expect(
            carriedSourceAmount({
                lastEditedField: 'input',
                amountInput: '1.5',
                estimatedInputRao: 999_000_000n,
            })
        ).toBe('1.5');
    });

    it('keeps the computed pay amount after the receive field was typed in', () => {
        expect(
            carriedSourceAmount({
                lastEditedField: 'output',
                amountInput: '7',
                estimatedInputRao: 2_345_678_900n,
            })
        ).toBe('2.345678');
    });

    it('carries nothing while the pay amount is still being computed — never the hidden one', () => {
        expect(
            carriedSourceAmount({
                lastEditedField: 'output',
                amountInput: '7',
                estimatedInputRao: null,
            })
        ).toBe('');
    });
});

describe('stepAccountDraft', () => {
    const walk = (addresses: (string | null)[], start: string | null) => {
        let last = start;
        const resets: boolean[] = [];
        for (const address of addresses) {
            const step = stepAccountDraft(last, address);
            last = step.lastKnownAddress;
            resets.push(step.reset);
        }
        return resets;
    };

    it('starts over when another account takes the form', () => {
        expect(walk(['B'], 'A')).toEqual([true]);
    });

    it('keeps the form when the first account connects', () => {
        expect(walk(['B'], null)).toEqual([false]);
    });

    it('starts over across a disconnected hop to another account', () => {
        expect(walk([null, 'B'], 'A')).toEqual([false, true]);
    });

    it('keeps the form when the same account comes back', () => {
        expect(walk([null, 'A'], 'A')).toEqual([false, false]);
    });

    it('changes nothing when a switch is cancelled or fails', () => {
        expect(walk(['A', 'A'], 'A')).toEqual([false, false]);
    });
});
