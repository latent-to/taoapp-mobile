/**
 * The currency table is the single authority Hermes leaves us (no Intl.supportedValuesOf,
 * no formatToParts): every code must be a well-formed ISO identity, every symbol
 * placeable, and an unknown code must read as USD rather than throw.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
    DEFAULT_FIAT_CODE,
    FIAT_CURRENCIES,
    USD_META,
    currencySwitchLabel,
    fiatFlag,
    fiatMeta,
    formatFiatParts,
    isKnownFiatCode,
} from '../fiat-currencies';

describe('FIAT_CURRENCIES', () => {
    it('holds well-formed, unique, lower-case ISO codes, alphabetical by name', () => {
        const names = FIAT_CURRENCIES.map(meta => meta.name);
        // As a reader alphabetises: UAE, Ukrainian, US — not by code unit.
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
        // The default is named, not positional: USD stays the fallback wherever it sits.
        expect(USD_META.code).toBe(DEFAULT_FIAT_CODE);
        const codes = FIAT_CURRENCIES.map(meta => meta.code);
        expect(new Set(codes).size).toBe(codes.length);
        for (const meta of FIAT_CURRENCIES) {
            expect(meta.code).toMatch(/^[a-z]{3}$/);
            expect(meta.symbol.length).toBeGreaterThan(0);
            expect([0, 2, 3]).toContain(meta.minorUnits);
            expect(meta.name.length).toBeGreaterThan(0);
        }
    });

    it('leads only with a single sign, the shape splitFigure reads in front', () => {
        for (const meta of FIAT_CURRENCIES.filter(entry => entry.symbolFirst)) {
            expect(meta.symbol).toHaveLength(1);
        }
    });

    it('carries the extension’s fiat currencies, the SDR aside', () => {
        expect(FIAT_CURRENCIES.map(meta => meta.code).sort()).toEqual([
            'aed',
            'ars',
            'aud',
            'bdt',
            'bhd',
            'bmd',
            'brl',
            'cad',
            'chf',
            'clp',
            'cny',
            'czk',
            'dkk',
            'eur',
            'gbp',
            'gel',
            'hkd',
            'huf',
            'idr',
            'ils',
            'inr',
            'jpy',
            'krw',
            'kwd',
            'lkr',
            'mmk',
            'mxn',
            'myr',
            'ngn',
            'nok',
            'nzd',
            'php',
            'pkr',
            'pln',
            'rub',
            'sar',
            'sek',
            'sgd',
            'thb',
            'try',
            'twd',
            'uah',
            'usd',
            'vnd',
            'zar',
        ]);
    });

    it('covers each minor-unit shape the exact math must handle', () => {
        const units = new Set(FIAT_CURRENCIES.map(meta => meta.minorUnits));
        expect(units).toEqual(new Set([0, 2, 3]));
    });
});

describe('currencySwitchLabel', () => {
    it('names the currency by its code, both ways', () => {
        expect(currencySwitchLabel(true, USD_META)).toBe('Showing USD, tap for TAO');
        expect(currencySwitchLabel(false, USD_META)).toBe('Showing TAO, tap for USD');
        expect(currencySwitchLabel(true, fiatMeta('eur'))).toBe('Showing EUR, tap for TAO');
    });
});

describe('fiatMeta', () => {
    it('returns the named currency for a known code, whatever the case', () => {
        expect(fiatMeta('eur').symbol).toBe('€');
        expect(fiatMeta('JPY').minorUnits).toBe(0);
    });

    it('reads any unknown or malformed code as USD, never throwing', () => {
        for (const junk of ['xau', 'btc', '', '  ', 'US', 'usd ', '💵']) {
            expect(fiatMeta(junk)).toBe(USD_META);
        }
    });
});

describe('isKnownFiatCode', () => {
    it('accepts exactly the stored identities', () => {
        expect(isKnownFiatCode('usd')).toBe(true);
        expect(isKnownFiatCode('kwd')).toBe(true);
        expect(isKnownFiatCode('USD')).toBe(false);
        expect(isKnownFiatCode('xau')).toBe(false);
        expect(isKnownFiatCode(null)).toBe(false);
        expect(isKnownFiatCode(42)).toBe(false);
    });
});

describe('fiatFlag', () => {
    it('spells the issuer of each code as its flag, the Union for the euro', () => {
        expect(fiatFlag(fiatMeta('usd'))).toBe('🇺🇸');
        expect(fiatFlag(fiatMeta('eur'))).toBe('🇪🇺');
        expect(fiatFlag(fiatMeta('gbp'))).toBe('🇬🇧');
        expect(fiatFlag(fiatMeta('kwd'))).toBe('🇰🇼');
        for (const meta of FIAT_CURRENCIES) {
            expect([...fiatFlag(meta)]).toHaveLength(2);
            expect(fiatFlag(meta)).toMatch(/^[\u{1F1E6}-\u{1F1FF}]{2}$/u);
        }
    });
});

describe('formatFiatParts', () => {
    it('leads with the sign for a fronted symbol and trails one held by a no-break space', () => {
        expect(formatFiatParts('1,234.56', fiatMeta('usd'))).toBe('$1,234.56');
        expect(formatFiatParts('1,234.56', fiatMeta('rub'))).toBe('1,234.56\u00a0₽');
        expect(formatFiatParts('12,345', fiatMeta('jpy'))).toBe('¥12,345');
    });

    it('keeps the minus ahead of the symbol, never between symbol and digits', () => {
        expect(formatFiatParts('-1.23', fiatMeta('eur'))).toBe('-€1.23');
        expect(formatFiatParts('-1.23', fiatMeta('sek'))).toBe('-1.23\u00a0kr');
    });
});

describe('the watch states each figure with the phone\u2019s places', () => {
    it('mirrors every currency whose minor unit is not two in the Swift schema', () => {
        const swift = fs.readFileSync(
            path.join(
                __dirname,
                '..',
                '..',
                '..',
                'native',
                'ios',
                'TAOWatchConnectivity',
                'WatchSnapshotSchema.swift'
            ),
            'utf8'
        );
        const line = /minorUnitsByCode: \[String: Int\] = \[([^\]]*)\]/.exec(swift);
        expect(line).not.toBeNull();
        const mirrored = Object.fromEntries(
            [...line![1].matchAll(/"([a-z]{3})": (\d)/g)].map(([, code, places]) => [
                code,
                Number(places),
            ])
        );
        const expected = Object.fromEntries(
            FIAT_CURRENCIES.filter(meta => meta.minorUnits !== 2).map(meta => [
                meta.code,
                meta.minorUnits,
            ])
        );
        expect(mirrored).toEqual(expected);
    });
});
