import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { UsdAmountEntry } from '@/src/hooks/useUsdAmountEntry';
import { USD_META } from '@/src/lib/fiat-currencies';
import { ratioOfNumber } from '@/src/lib/swap/rational';

let mockHarness: ReactHookHarness<UsdAmountEntry>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});

const { useUsdAmountEntry } =
    require('@/src/hooks/useUsdAmountEntry') as typeof import('@/src/hooks/useUsdAmountEntry');

const FREE_TAO = { kind: 'freeTao' } as const;

describe('an amount typed in dollars', () => {
    let tokenValue: string;
    let entryActive: boolean;
    const render = () =>
        useUsdAmountEntry({
            tokenValue,
            setTokenValue: next => {
                tokenValue = next;
            },
            side: FREE_TAO,
            tokenUnit: 'τ',
            // $400 per τ.
            displayRate: ratioOfNumber(400)!,
            entryRate: entryActive ? ratioOfNumber(400)! : null,
            displayActive: true,
            entryActive,
            fiat: USD_META,
        });

    beforeEach(() => {
        tokenValue = '';
        entryActive = true;
        mockHarness = new ReactHookHarness();
    });
    afterEach(() => mockHarness.unmount());

    it('sizes the token amount from the dollars, and shows what was typed', () => {
        let entry = mockHarness.render(render);
        entry.change('100');
        entry = mockHarness.render();
        expect(tokenValue).toBe('0.25');
        expect(entry.value).toBe('100');
        expect(entry.equivalent).toBe('≈ 0.25 τ');
    });

    it('changes nothing for a keystroke that leaves the dollars reading as they did', () => {
        let entry = mockHarness.render(render);
        entry.change('1.23');
        entry = mockHarness.render();
        const sized = tokenValue;
        // A third decimal of a dollar is swallowed by the cap: the amount stays put.
        entry.applyKey('4');
        entry = mockHarness.render();
        expect(entry.value).toBe('1.23');
        expect(tokenValue).toBe(sized);
    });

    it('drops the typed dollars when the amount is put in another way', () => {
        let entry = mockHarness.render(render);
        entry.change('100');
        entry = mockHarness.render();
        entry.fill('1', null);
        entry = mockHarness.render();
        // The worth of the new amount, rounded down — never the old typed figure.
        expect(tokenValue).toBe('1');
        expect(entry.value).toBe('400.00');
    });

    it('keeps what the field holds plain past a thousand, while the line under it groups', () => {
        let entry = mockHarness.render(render);
        entry.fill('5', null);
        entry = mockHarness.render();
        // $2,000 worth: the field reads it as a number would be typed, never "2,000.00".
        expect(entry.value).toBe('2000.00');
        // A key edits that very text, and the amount is sized from it to the rao.
        entry.applyKey('backspace');
        entry = mockHarness.render();
        expect(entry.value).toBe('2000.0');
        expect(tokenValue).toBe('5');
        entry.change('1234.5');
        entry = mockHarness.render();
        expect(entry.value).toBe('1234.5');
        expect(tokenValue).toBe('3.08625');
        // Only the figure that is read groups its thousands.
        entryActive = false;
        entry = mockHarness.render();
        expect(entry.value).toBe('3.08625');
        expect(entry.equivalent).toBe('≈ $1,234.50');
    });

    it('takes the token itself while the price may not size an amount', () => {
        entryActive = false;
        let entry = mockHarness.render(render);
        entry.change('2.5');
        entry = mockHarness.render();
        expect(tokenValue).toBe('2.5');
        expect(entry.value).toBe('2.5');
        expect(entry.equivalent).toBe('≈ $1,000.00');
    });
});
