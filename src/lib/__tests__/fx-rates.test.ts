/**
 * The fx payload is the only thing standing between a wire response and an exact ratio
 * that multiplies balances: a malformed response must become no payload, never a zero or
 * a NaN that later reads as a price.
 */
import {
    FX_ENTRY_FRESH_MS,
    isFxObservationFresh,
    isFxRatesPayload,
    parseFxRatesResponse,
} from '../fx-rates';

describe('parseFxRatesResponse', () => {
    it('keeps only usable table rates and pins USD to exactly 1', () => {
        const payload = parseFxRatesResponse(
            {
                result: 'success',
                rates: {
                    USD: 1.0000001, // the source's own echo loses to the definition
                    EUR: 0.9177,
                    JPY: 151.3,
                    KWD: 0.3061,
                    XAU: 0.0004, // not a table code: dropped
                    RUB: -1, // unusable: dropped
                    PLN: Number.NaN, // unusable: dropped
                },
            },
            1_000
        );
        expect(payload).not.toBeNull();
        expect(payload?.rates.usd).toBe(1);
        expect(payload?.rates.eur).toBe(0.9177);
        expect(payload?.rates.jpy).toBe(151.3);
        expect(payload?.rates.kwd).toBe(0.3061);
        expect(payload?.rates.rub).toBeUndefined();
        expect(payload?.rates.pln).toBeUndefined();
        expect(payload?.rates).not.toHaveProperty('xau');
        expect(payload?.observedAt).toBe(1_000);
    });

    it('rejects a response without a rates object', () => {
        expect(parseFxRatesResponse(null, 0)).toBeNull();
        expect(parseFxRatesResponse({ result: 'error' }, 0)).toBeNull();
        expect(parseFxRatesResponse({ rates: [] }, 0)).toBeNull();
    });
});

describe('isFxRatesPayload', () => {
    it('accepts what parse produces and refuses anything weaker', () => {
        const good = parseFxRatesResponse({ rates: { EUR: 0.9 } }, 5);
        expect(isFxRatesPayload(good)).toBe(true);
        expect(isFxRatesPayload(null)).toBe(false);
        expect(isFxRatesPayload({ rates: { eur: 0.9 } })).toBe(false); // no observedAt
        expect(isFxRatesPayload({ rates: { eur: 0 }, observedAt: 5 })).toBe(false);
        expect(isFxRatesPayload({ rates: { eur: Infinity }, observedAt: 5 })).toBe(false);
        expect(isFxRatesPayload({ rates: { eur: 0.9 }, observedAt: -1 })).toBe(false);
        expect(isFxRatesPayload({ rates: { eur: 0.9 }, observedAt: 1.5 })).toBe(false);
    });
});

describe('isFxObservationFresh', () => {
    it('grants entry authority only within the window, and never to the future', () => {
        const now = 10_000_000_000;
        expect(isFxObservationFresh(now, now)).toBe(true);
        expect(isFxObservationFresh(now - FX_ENTRY_FRESH_MS, now)).toBe(true);
        expect(isFxObservationFresh(now - FX_ENTRY_FRESH_MS - 1, now)).toBe(false);
        expect(isFxObservationFresh(now + 1, now)).toBe(false);
        expect(isFxObservationFresh(Number.NaN, now)).toBe(false);
    });
});
