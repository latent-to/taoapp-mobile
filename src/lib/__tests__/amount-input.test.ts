import * as fs from 'fs';
import * as path from 'path';
import {
    MAX_INPUT_DECIMALS,
    TAO_DECIMALS,
    amountMaxLength,
    applyAmountKey,
    capInputDecimals,
    filterAmountInput,
    leadZeroBeforePoint,
    nextAmountText,
    type AmountKey,
} from '../amount-input';
import { filterAmountInput as swapFilterAmountInput } from '../swap/amount';

describe('a currency with no minor unit (JPY) keeps its field whole', () => {
    it('strips the decimal point entirely at zero decimals', () => {
        expect(filterAmountInput('12.', 0)).toBe('12');
        expect(filterAmountInput('12.34', 0)).toBe('12');
        // A point typed first opens no fraction where there are no places to open.
        expect(filterAmountInput('.', 0)).toBe('');
        // A comma can only group thousands in yen: "1,234" is 1234, never 1.
        expect(filterAmountInput('1,234', 0)).toBe('1234');
    });

    it('keeps the point key inert on the pad and never opens a fraction', () => {
        expect(applyAmountKey('12', '.', 0)).toBe('12');
        expect(applyAmountKey('', '.', 0)).toBe('');
        // A lone zero stays a lone zero: there is no fraction to open.
        expect(applyAmountKey('', '0', 0)).toBe('0');
        expect(nextAmountText('', '0', 0)).toBe('0');
    });

    it('still opens the fraction where the currency has one', () => {
        expect(nextAmountText('', '0', 2)).toBe('0.');
        expect(applyAmountKey('12', '.', 2)).toBe('12.');
    });
});

describe('the input decimal limit', () => {
    it('is the chain’s own precision: nine places, one rao', () => {
        expect(TAO_DECIMALS).toBe(9);
        expect(MAX_INPUT_DECIMALS).toBe(TAO_DECIMALS);
    });
});

describe('capInputDecimals', () => {
    it('keeps up to nine decimals as typed', () => {
        expect(capInputDecimals('1.123456789')).toBe('1.123456789');
        expect(capInputDecimals('0.5')).toBe('0.5');
        expect(capInputDecimals('12')).toBe('12');
    });

    it('drops a tenth decimal and beyond, truncating rather than rounding', () => {
        expect(capInputDecimals('1.1234567891')).toBe('1.123456789');
        expect(capInputDecimals('0.9999999999')).toBe('0.999999999');
    });

    it('leaves a point the user is about to follow with digits', () => {
        expect(capInputDecimals('3.')).toBe('3.');
        expect(capInputDecimals('.')).toBe('.');
    });

    it('leaves a sign alone, for fields that take one', () => {
        expect(capInputDecimals('-1.00000000019')).toBe('-1.000000000');
    });
});

describe('filterAmountInput', () => {
    it('caps what is typed or pasted at nine decimals', () => {
        expect(filterAmountInput('0.1234567891234')).toBe('0.123456789');
        expect(filterAmountInput('0,1234567891')).toBe('0.123456789');
    });

    it('still reads a comma as the point and keeps a single point', () => {
        expect(filterAmountInput('0,5')).toBe('0.5');
        expect(filterAmountInput('1.2.3')).toBe('1.23');
    });

    it('is the same function the swap has always imported', () => {
        expect(swapFilterAmountInput).toBe(filterAmountInput);
    });

    it('carries no zeros ahead of the whole part, as a calculator', () => {
        expect(filterAmountInput('0000003')).toBe('3');
        expect(filterAmountInput('00.5')).toBe('0.5');
        expect(filterAmountInput('000')).toBe('0');
        expect(filterAmountInput('0100')).toBe('100');
        // A zero alone, before the point, or inside the number stays.
        expect(filterAmountInput('0')).toBe('0');
        expect(filterAmountInput('0.')).toBe('0.');
        expect(filterAmountInput('0.007')).toBe('0.007');
        expect(filterAmountInput('100.05')).toBe('100.05');
    });

    it('drops the zero a digit follows, typed key by key', () => {
        // A programmatic "0" (a filled maximum) followed by a digit is that digit.
        expect(applyAmountKey('0', '3')).toBe('3');
        expect(applyAmountKey('0', '0')).toBe('0');
    });
});

describe('an edit of an amount field', () => {
    const typed = (keys: readonly AmountKey[], decimals?: number) =>
        keys.reduce((value, key) => applyAmountKey(value, key, decimals), '');

    it('opens a fraction on a zero typed into an empty field', () => {
        expect(typed(['0'])).toBe('0.');
        expect(typed(['0', '5'])).toBe('0.5');
        expect(typed(['0', '0', '0', '3'])).toBe('0.003');
        expect(typed(['.', '5'])).toBe('0.5');
        expect(typed(['0'], 2)).toBe('0.');
    });

    it('takes the zero with the point it opened, and nothing else', () => {
        expect(typed(['0', 'backspace'])).toBe('');
        expect(typed(['0', '5', 'backspace'])).toBe('0.');
        expect(typed(['0', '5', 'backspace', 'backspace'])).toBe('');
        expect(typed(['1', '0', '.', 'backspace'])).toBe('10');
        expect(typed(['1', '0', 'backspace'])).toBe('1');
    });

    it('answers the field’s own input the same way: a paste, a hardware key', () => {
        expect(nextAmountText('', '0')).toBe('0.');
        expect(nextAmountText('0.', '0')).toBe('');
        expect(nextAmountText('', '0000003')).toBe('3');
        expect(nextAmountText('', '0.25')).toBe('0.25');
        expect(nextAmountText('12', '1')).toBe('1');
        expect(nextAmountText('', '00.5')).toBe('0.5');
    });

    it('holds for dollars too, and leaves a value the app set alone', () => {
        expect(applyAmountKey('', '0', 2)).toBe('0.');
        expect(applyAmountKey('0.', 'backspace', 2)).toBe('');
        // A filled "0" (a maximum of nothing) clears like any other text.
        expect(applyAmountKey('0', 'backspace')).toBe('');
    });

    // Every amount card hands its own input to this edit, with the field's own places:
    // drawn in swap-amount-card.test.ts.
});

describe('applyAmountKey', () => {
    it('appends a digit', () => {
        expect(applyAmountKey('', '1')).toBe('1');
        expect(applyAmountKey('0.0', '1')).toBe('0.01');
    });

    it('answers a first point the way every keypad does', () => {
        expect(applyAmountKey('', '.')).toBe('0.');
    });

    it('discards a second point instead of freezing', () => {
        expect(applyAmountKey('1.2', '.')).toBe('1.2');
    });

    it('discards a tenth decimal, same as the filter always has', () => {
        expect(applyAmountKey('0.123456789', '1')).toBe('0.123456789');
    });

    it('uses a caller-supplied decimal cap without changing the chain default', () => {
        expect(applyAmountKey('1.23', '4', 2)).toBe('1.23');
        expect(applyAmountKey('1.2', '3', 2)).toBe('1.23');
        expect(filterAmountInput('1.239', 2)).toBe('1.23');
        expect(filterAmountInput('1.123456789', 9)).toBe('1.123456789');
    });

    it('backspace cuts the last character, and an empty field stays empty', () => {
        expect(applyAmountKey('1.5', 'backspace')).toBe('1.');
        expect(applyAmountKey('1.', 'backspace')).toBe('1');
        expect(applyAmountKey('', 'backspace')).toBe('');
    });
});

describe('amountMaxLength', () => {
    it('leaves the whole part uncapped until a point is typed', () => {
        expect(amountMaxLength('')).toBeUndefined();
        expect(amountMaxLength('123456789012')).toBeUndefined();
    });

    it('once a point is in, leaves room for exactly nine digits after it', () => {
        expect(amountMaxLength('0.')).toBe(11);
        expect(amountMaxLength('12.5')).toBe(12);
        expect(amountMaxLength('-1.5')).toBe(12);
    });

    it('fits a value already at the limit exactly, so no tenth digit gets in', () => {
        const full = '0.123456789';
        expect(amountMaxLength(full)).toBe(full.length);
        expect(amountMaxLength(full, full.length)).toBe(full.length);
    });

    it('lifts the cap while the cursor sits in the whole part', () => {
        const full = '0.123456789';
        expect(amountMaxLength(full, 0)).toBeUndefined();
        expect(amountMaxLength(full, 1)).toBeUndefined();
        expect(amountMaxLength(full, 2)).toBe(full.length);
    });
});

describe('a point typed first', () => {
    it('reads as the start of a fraction', () => {
        expect(leadZeroBeforePoint('.')).toBe('0.');
        expect(leadZeroBeforePoint('.5')).toBe('0.5');
        expect(leadZeroBeforePoint('-.')).toBe('-0.');
        expect(leadZeroBeforePoint('1.5')).toBe('1.5');
        expect(filterAmountInput('.')).toBe('0.');
        expect(filterAmountInput(',')).toBe('0.');
    });
});

/**
 * Every field that takes a number from the keyboard answers to the one rule. A new
 * field that filters on its own would bring back a tenth decimal the chain cannot hold.
 */
const SRC = path.join(__dirname, '..', '..');
const NUMERIC_KEYBOARD =
    /keyboardType="(?:decimal-pad|numeric|number-pad|numbers-and-punctuation)"/;
// nextAmountText is the filter plus the two edit rules that need the direction of a change.
const THE_RULE = /\b(?:filterAmountInput|nextAmountText|capInputDecimals)\(/;

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return entry.name.endsWith('.tsx') ? [full] : [];
    });
}

// Exactly these two non-monetary fields use the BIP32 integer
// editor. Every other numeric input, including future inputs on this screen, remains
// subject to the amount contract below.
function amountSource(file: string): string {
    const text = fs.readFileSync(file, 'utf8');
    // The stepper's number is a whole count (a proxy's delay in blocks), not an amount: digits
    // only, no longer than its most.
    if (path.relative(SRC, file) === 'components/ui/NumberStepper.tsx') {
        return text.replace(/<AppTextInput\b[\s\S]*?\/>/g, field =>
            /text\.replace\(\/\\D\/g, ''\)/.test(field) &&
            /maxLength=\{String\(max\)\.length\}/.test(field)
                ? ''
                : field
        );
    }
    if (path.relative(SRC, file) !== 'screens/wallet/ConnectLedgerScreen.tsx') return text;
    return text.replace(/<AppTextInput\b[\s\S]*?\/>/g, field =>
        /testID="ledger-(?:account-index|address-offset)"/.test(field) &&
        /nextLedgerDerivationIndexText\(\s*(?:accountIndex|addressOffset),\s*next\s*\)/.test(
            field
        ) &&
        /maxLength=\{LEDGER_DERIVATION_INDEX_MAX_LENGTH\}/.test(field)
            ? ''
            : field
    );
}

describe('every numeric amount field', () => {
    const numericFiles = sourceFiles(SRC).filter(file => NUMERIC_KEYBOARD.test(amountSource(file)));

    it('finds the fields, so this cannot pass by looking at nothing', () => {
        // The amount card (Swap's pay and receive, and Send's) and the keypad-free fields.
        expect(numericFiles.length).toBeGreaterThanOrEqual(2);
    });

    it('filters what is typed through the shared rule', () => {
        const offenders = numericFiles
            .filter(file => !THE_RULE.test(fs.readFileSync(file, 'utf8')))
            .map(file => path.relative(SRC, file));
        expect(offenders).toEqual([]);
    });

    it('caps the field natively, so a tenth decimal never reaches the screen', () => {
        const offenders = numericFiles
            .filter(file => !/useAmountField\(/.test(fs.readFileSync(file, 'utf8')))
            .map(file => path.relative(SRC, file));
        expect(offenders).toEqual([]);
    });
});

/**
 * The app's own numeric pad answers to the same rule from the other side: it is not a
 * text field itself, and everyone who renders it edits through applyAmountKey — the
 * keypad path cannot invent a second filter any more than a keyboard field can.
 */
describe('the in-app keypad', () => {
    const keypad = path.join(SRC, 'components', 'ui', 'NumericKeypad.tsx');

    // It is keys, not a text field, so it cannot dodge the numeric-field scan: drawn in
    // numeric-keypad-accessibility.test.ts.

    it('is edited through applyAmountKey wherever it is rendered as an amount pad', () => {
        const consumers = sourceFiles(SRC)
            .filter(file => file !== keypad)
            .filter(file => /<NumericKeypad\b/.test(fs.readFileSync(file, 'utf8')));
        expect(consumers.length).toBeGreaterThanOrEqual(1);
        // Directly, or through the one amount-entry hook, which applies the same rule.
        const entryHook = fs.readFileSync(path.join(SRC, 'hooks', 'useUsdAmountEntry.ts'), 'utf8');
        expect(entryHook).toMatch(/\bapplyAmountKey\(/);
        const offenders = consumers
            .filter(file => {
                const source = fs.readFileSync(file, 'utf8');
                // The PIN variant types a secret, not an amount: it has no
                // decimal key, and the amount rule has nothing to govern.
                // The exemption is the explicit variant, never the absence
                // of applyAmountKey.
                if (/<NumericKeypad\b[^>]*variant="pin"/s.test(source)) return false;
                return !/\bapplyAmountKey\(|\buseUsdAmountEntry\(/.test(source);
            })
            .map(file => path.relative(SRC, file));
        expect(offenders).toEqual([]);
    });

    // It replaces the system pad on the amount card, whose field keeps the keyboard rule for a
    // hardware key: drawn in swap-amount-card.test.ts.
});
