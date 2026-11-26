import { colorPalettes } from '@/src/theme';

/**
 * The separator tokens are the page's ink seen through. Each strength is set so the line
 * reads exactly the step from the page ground that the solid grey it replaced did — on a
 * plain page nothing changes; on a wash, a card or a sheet the step holds where the grey
 * turned into a seam.
 */
type Rgb = readonly [number, number, number];
const hex = (value: string): Rgb =>
    [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16)) as unknown as Rgb;
const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: Rgb, b: Rgb) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const over = (base: Rgb, ink: Rgb, amount: number): Rgb =>
    base.map((channel, at) => channel * (1 - amount) + ink[at] * amount) as unknown as Rgb;

/** A separator as the palette hands it out: the ink it is drawn in and how much of it shows. */
function seenThrough(value: string): { ink: Rgb; amount: number } {
    const match = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value);
    if (!match) throw new Error(`not a see-through line: ${value}`);
    return { ink: [+match[1], +match[2], +match[3]], amount: +match[4] };
}

// The page, the ink and the solid tokens each line replaced, as the themes declare them.
const THEMES = {
    dark: {
        page: '#1c1c1c',
        ink: '#ffffff',
        replaced: { dots: '#555657', line: '#313233', chrome: '#3d3d3e' },
    },
    light: {
        page: '#f4f3ef',
        ink: '#1a1a1a',
        replaced: { dots: '#cbcac7', line: '#e9e8e4', chrome: '#c6c5c1' },
    },
} as const;

describe('the separator tokens', () => {
    it('are the page, the ink and the solid steps the themes declare', () => {
        for (const name of ['dark', 'light'] as const) {
            const theme = THEMES[name];
            const colors = colorPalettes[name];
            expect(colors.background.primary).toBe(theme.page);
            expect(colors.text.primary).toBe(theme.ink);
            expect(colors.border.medium).toBe(theme.replaced.dots);
            expect(colors.background.tertiary).toBe(theme.replaced.line);
            expect(colors.border.chrome).toBe(theme.replaced.chrome);
        }
    });

    it('read on the page exactly the step the solid grey they replaced did', () => {
        for (const name of ['dark', 'light'] as const) {
            const theme = THEMES[name];
            const page = hex(theme.page);
            for (const kind of ['dots', 'line', 'chrome'] as const) {
                const { ink, amount } = seenThrough(colorPalettes[name].separator[kind]);
                // The line is the page's own ink, never a colour of its own.
                expect(ink).toEqual(hex(theme.ink));
                const seen = contrast(over(page, ink, amount), page);
                const before = contrast(hex(theme.replaced[kind]), page);
                expect(Math.abs(seen - before)).toBeLessThan(0.02);
            }
        }
    });
});
