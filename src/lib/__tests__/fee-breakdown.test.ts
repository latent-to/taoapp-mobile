import { feeBreakdownValue, formatFeeAmount, resolveFeeBreakdownState } from '../fee-breakdown';
import { closeOwnedHelp, type OpenHelp } from '../help-state';

describe('the costs row', () => {
    it('shows no row before there is anything to price', () => {
        expect(resolveFeeBreakdownState({ applicable: false, loading: true, totalRao: 1n })).toBe(
            'idle'
        );
    });

    it('is estimating while the figure for this operation is on its way', () => {
        const state = resolveFeeBreakdownState({ applicable: true, loading: true, totalRao: 5n });
        expect(state).toBe('loading');
        expect(feeBreakdownValue(state, 5n)).toBe('Estimating…');
    });

    it('never shows an unknown fee as zero', () => {
        const state = resolveFeeBreakdownState({
            applicable: true,
            loading: false,
            totalRao: null,
        });
        expect(state).toBe('error');
        expect(feeBreakdownValue(state, null)).toBe('Unavailable');
    });

    it('shows a real zero as one', () => {
        const state = resolveFeeBreakdownState({ applicable: true, loading: false, totalRao: 0n });
        expect(state).toBe('ready');
        expect(feeBreakdownValue(state, 0n)).toBe('0 τ');
    });

    it('shows the total at six places', () => {
        expect(feeBreakdownValue('ready', 4_480_000n)).toBe('0.00448 τ');
        // To the rao: a fee reads as it will be charged, never cut short.
        expect(formatFeeAmount(1_234_567_891n)).toBe('1.234567891 τ');
        expect(formatFeeAmount(83_649n)).toBe('0.000083649 τ');
        expect(formatFeeAmount(100_000n)).toBe('0.0001 τ');
    });
});

describe('an explanation belongs to whoever opened it', () => {
    const content = { tone: 'help', title: 'Transaction details', body: ['x'] } as const;

    it('closes the owner’s own explanation', () => {
        const open: OpenHelp = { kind: 'content', owner: 'a', content };
        expect(closeOwnedHelp(open, 'a')).toBeNull();
    });

    it('never closes another control’s, or a topic opened over it', () => {
        const other: OpenHelp = { kind: 'content', owner: 'b', content };
        expect(closeOwnedHelp(other, 'a')).toBe(other);
        const topic: OpenHelp = { kind: 'topic', topic: 'swap-slippage' };
        expect(closeOwnedHelp(topic, 'a')).toBe(topic);
        expect(closeOwnedHelp(null, 'a')).toBeNull();
    });
});
