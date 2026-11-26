import * as fs from 'fs';
import * as path from 'path';
import { ONE, ratioOfNumber } from '../swap/rational';
import {
    formatUsdAmount,
    isTaoUsdObservationFresh,
    resolveUsdDraft,
    sideUsdRate,
    usdPerTao,
    usdStringToTokenString,
    type UsdDraft,
} from '../swap/usd-mode';

describe('sideUsdRate', () => {
    it('uses TAO/USD directly for free TAO and Root stake', () => {
        expect(sideUsdRate({ kind: 'freeTao' }, {}, 300, ONE)).toEqual({ n: 300n, d: 1n });
        expect(sideUsdRate({ kind: 'netuid', netuid: 0 }, {}, 300, ONE)).toEqual({
            n: 300n,
            d: 1n,
        });
    });

    it("combines the chain's rao price with TAO/USD as one exact fraction", () => {
        // 0.25 τ per alpha (250_000_000 rao) × $300 = $75 per alpha, with no float product.
        const rate = sideUsdRate({ kind: 'netuid', netuid: 2 }, { '2': 250_000_000n }, 300, ONE)!;
        expect((rate.n * 100n) / rate.d).toBe(7500n);
    });

    it('rejects a missing or unusable leg', () => {
        expect(sideUsdRate({ kind: 'freeTao' }, {}, 0, ONE)).toBeNull();
        expect(sideUsdRate({ kind: 'netuid', netuid: 2 }, {}, 300, ONE)).toBeNull();
        expect(sideUsdRate({ kind: 'netuid', netuid: 2 }, { '2': 0n }, 300, ONE)).toBeNull();
    });
});

describe('usdStringToTokenString', () => {
    it('converts the typed dollars to at most nine token decimals', () => {
        expect(usdStringToTokenString('100', ratioOfNumber(300)!)).toBe('0.333333333');
        expect(usdStringToTokenString('1.25', ratioOfNumber(0.5)!)).toBe('2.5');
    });

    it('truncates instead of ever rounding the token amount up', () => {
        expect(usdStringToTokenString('1', ratioOfNumber(3)!)).toBe('0.333333333');
        expect(usdStringToTokenString('0.01', ratioOfNumber(300)!)).toBe('0.000033333');
    });

    it('handles decimal and exponent-form rates without float amount arithmetic', () => {
        expect(usdStringToTokenString('1', ratioOfNumber(1e-7)!)).toBe('10000000');
        expect(usdStringToTokenString('1000000', ratioOfNumber(0.00000125)!)).toBe('800000000000');
        // The composed float is microscopically above 0.02; exact truncation stays one
        // rao below 50 rather than pretending the rate was lower and overspending.
        expect(usdStringToTokenString('1', ratioOfNumber(0.1 * 0.2)!)).toBe('49.999999999');
    });

    it('fails closed for incomplete input and unusable rates', () => {
        expect(usdStringToTokenString('', ratioOfNumber(300)!)).toBe('');
        expect(usdStringToTokenString('0.', ratioOfNumber(300)!)).toBe('0');
        expect(usdStringToTokenString('1', ratioOfNumber(0)!)).toBeNull();
        expect(usdPerTao(Number.NaN, ONE)).toBeNull();
    });
});

describe('formatUsdAmount', () => {
    it('formats a token amount as an ordinary two-decimal USD field value', () => {
        expect(formatUsdAmount('0.333333333', ratioOfNumber(300)!, 'nearest', 2)).toBe('100.00');
        expect(formatUsdAmount('2', ratioOfNumber(1.25)!, 'nearest', 2)).toBe('2.50');
    });

    it('rounds an estimate to the nearest cent, a limit down and a floor up', () => {
        // 0.333333333 τ at $300 is $99.9999999: an estimate reads $100.00, an editable
        // figure or a balance $99.99 (typing it back never asks for more), a minimum $100.00.
        expect(formatUsdAmount('0.333333333', ratioOfNumber(300)!, 'nearest', 2)).toBe('100.00');
        expect(formatUsdAmount('0.333333333', ratioOfNumber(300)!, 'down', 2)).toBe('99.99');
        expect(formatUsdAmount('0.333333333', ratioOfNumber(300)!, 'up', 2)).toBe('100.00');
        expect(formatUsdAmount('0.0005', ratioOfNumber(400.01)!, 'up', 2)).toBe('0.21');
        expect(formatUsdAmount('0.0005', ratioOfNumber(400.01)!, 'down', 2)).toBe('0.20');
    });

    it('reads a balance handed over as a JS number string, exponent form included', () => {
        expect(formatUsdAmount(String(1e-7), ratioOfNumber(300)!, 'down', 2)).toBe('0.00');
        expect(formatUsdAmount(String(20152.28), ratioOfNumber(1)!, 'down', 2)).toBe('20152.28');
    });

    it('returns a blank field for no amount and null for no rate', () => {
        expect(formatUsdAmount('', ratioOfNumber(300)!, 'nearest', 2)).toBe('');
        expect(formatUsdAmount('1', ratioOfNumber(0)!, 'nearest', 2)).toBeNull();
    });
});

describe('isTaoUsdObservationFresh', () => {
    const observation = { priceUsd: 300, change24hPercent: 2, observedAt: 1_000 };

    it('accepts an observation inside the entry window', () => {
        expect(isTaoUsdObservationFresh(observation, 271_000)).toBe(true);
    });

    it('rejects an old, future, missing, or unusable observation', () => {
        expect(isTaoUsdObservationFresh(observation, 271_001)).toBe(false);
        expect(isTaoUsdObservationFresh(observation, 999)).toBe(false);
        expect(isTaoUsdObservationFresh(null, 1_000)).toBe(false);
        expect(isTaoUsdObservationFresh({ ...observation, priceUsd: 0 }, 1_000)).toBe(false);
    });
});

describe('resolveUsdDraft', () => {
    const draft: UsdDraft = {
        card: 'source',
        side: { kind: 'netuid', netuid: 2 },
        usdValue: '10.00',
        tokenValue: '0.033333333',
        fiatCode: 'usd',
    };

    it('keeps the draft only while the reducer still holds the token value it produced', () => {
        expect(
            resolveUsdDraft(draft, 'source', { kind: 'netuid', netuid: 2 }, '0.033333333', 'usd')
        ).toBe('10.00');
    });

    it('keeps what was typed through a price tick: the rate is not part of the draft', () => {
        // The same token amount under a moved price is still the amount the person typed;
        // resolving never reads a rate, so a tick cannot snap "12" to "12.00".
        expect(
            resolveUsdDraft(
                { ...draft, usdValue: '12' },
                'source',
                draft.side,
                '0.033333333',
                'usd'
            )
        ).toBe('12');
    });

    it('drops a draft typed in another currency: its digits meant something else', () => {
        expect(
            resolveUsdDraft(draft, 'source', { kind: 'netuid', netuid: 2 }, '0.033333333', 'jpy')
        ).toBeNull();
    });

    it('invalidates the draft after a field, route, max, flip, or reset change', () => {
        expect(
            resolveUsdDraft(draft, 'dest', { kind: 'netuid', netuid: 2 }, '0.033333333', 'usd')
        ).toBeNull();
        expect(
            resolveUsdDraft(draft, 'source', { kind: 'netuid', netuid: 3 }, '0.033333333', 'usd')
        ).toBeNull();
        expect(
            resolveUsdDraft(draft, 'source', { kind: 'netuid', netuid: 2 }, '0.04', 'usd')
        ).toBeNull();
        expect(
            resolveUsdDraft(null, 'source', { kind: 'netuid', netuid: 2 }, '0.033333333', 'usd')
        ).toBeNull();
    });
});

describe('the signed swap domain stays currency-agnostic', () => {
    const src = path.join(__dirname, '..', '..');

    it.each(['lib/swap/reducer.ts', 'hooks/useSwapQuote.ts'])(
        'does not import the USD adapter from %s',
        relative => {
            expect(fs.readFileSync(path.join(src, relative), 'utf8')).not.toContain(
                'swap/usd-mode'
            );
        }
    );
});
