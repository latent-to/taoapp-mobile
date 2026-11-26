import { sidePriceRao, sideTaoRate, taoRateAt, taoWorthText } from '../swap/tao-worth';
import { ROOT_NETUID } from '../swap/types';

const RAO = 1_000_000_000n;

describe('a traded amount in τ, exact from rao', () => {
    it('τ and Root are τ one for one; an alpha at its pool’s spot; an unread price, none', () => {
        expect(sideTaoRate({ kind: 'freeTao' }, {})).toEqual({ n: 1n, d: 1n });
        expect(sideTaoRate({ kind: 'netuid', netuid: ROOT_NETUID }, {})).toEqual({
            n: 1n,
            d: 1n,
        });
        expect(sideTaoRate({ kind: 'netuid', netuid: 64 }, { '64': 304_000n })).toEqual({
            n: 304_000n,
            d: RAO,
        });
        expect(sideTaoRate({ kind: 'netuid', netuid: 64 }, {})).toBeNull();
        expect(sideTaoRate({ kind: 'netuid', netuid: 64 }, { '64': 0n })).toBeNull();
    });

    it('a frozen spot gives the same rate a later tick cannot move; a τ side needs none', () => {
        const side = { kind: 'netuid' as const, netuid: 64 };
        const frozen = sidePriceRao(side, { '64': 304_000n });
        expect(frozen).toBe(304_000n);
        expect(taoRateAt(side, frozen)).toEqual({ n: 304_000n, d: RAO });
        // An older journal recorded none: no rate, the amount stays in its own token.
        expect(taoRateAt(side, undefined)).toBeNull();
        expect(sidePriceRao({ kind: 'freeTao' }, { '64': 304_000n })).toBeNull();
        expect(taoRateAt({ kind: 'netuid', netuid: ROOT_NETUID }, null)).toEqual({ n: 1n, d: 1n });
    });

    it('rounds once, to nearest, at six places — against a BigInt oracle', () => {
        const rate = { n: 304_000n, d: RAO };
        // 32.730499 α at 0.000304 τ = 0.009950071696 τ → 0.00995 τ.
        expect(taoWorthText(32_730_499_000n, rate, 'nearest')).toBe('0.00995 τ');
        // Exactly half a unit at the sixth place rounds up; just under it, down.
        expect(taoWorthText(500n, { n: 1n, d: 1n }, 'nearest')).toBe('0.000001 τ');
        expect(taoWorthText(499n, { n: 1n, d: 1n }, 'nearest')).toBe('0 τ');
        for (const rao of [1n, 999n, 123_456_789n, 958_495_207_000n, 10n ** 15n + 7n]) {
            const exact = rao * rate.n;
            const unit = rate.d * 1000n;
            const oracle = (exact * 2n + unit) / (unit * 2n);
            const shown = taoWorthText(rao, rate, 'nearest').replace(' τ', '').replace(/,/g, '');
            const [whole, fraction = ''] = shown.split('.');
            expect(BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'))).toBe(oracle);
        }
    });

    it('a τ amount or a held position never reads more than there is: down', () => {
        // 1.0000005 τ held: shown as 1 τ, not the 1.000001 τ nearest would make it.
        expect(taoWorthText(1_000_000_500n, { n: 1n, d: 1n }, 'down')).toBe('1 τ');
        expect(taoWorthText(1_000_000_500n, { n: 1n, d: 1n }, 'nearest')).toBe('1.000001 τ');
        expect(taoWorthText(999n, { n: 304_000n, d: RAO }, 'down')).toBe('0 τ');
    });

    it('groups the thousands of a figure that is only read', () => {
        expect(taoWorthText(1_234_567_891_000_000n, { n: 1n, d: 1n }, 'down')).toBe(
            '1,234,567.891 τ'
        );
    });
});
