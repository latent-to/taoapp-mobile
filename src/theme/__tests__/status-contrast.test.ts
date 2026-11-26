import { alpha, colorPalettes, type BadgeKind, type ColorPalette } from '@/src/theme';

type Rgb = readonly [number, number, number];

/**
 * The palettes the provider hands out, read as the app reads them — whatever expression built
 * a colour, an override after a spread included.
 */
const lightColors = colorPalettes.light;
const darkColors = colorPalettes.dark;

/** Every surface a colour is read on; the scrims dim, they are not grounds. */
const surfacesOf = (colors: ColorPalette): string[] => {
    const { scrim, sheetScrim, ...surfaces } = colors.background;
    return Object.values(surfaces);
};

const hexToRgb = (hex: string): Rgb => {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!match) throw new Error(`Expected a six-digit hex color, received ${hex}`);
    return [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
};

const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
};

const luminance = ([red, green, blue]: Rgb) =>
    0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);

const contrast = (foreground: Rgb, background: Rgb) => {
    const foregroundLuminance = luminance(foreground);
    const backgroundLuminance = luminance(background);
    const lighter = Math.max(foregroundLuminance, backgroundLuminance);
    const darker = Math.min(foregroundLuminance, backgroundLuminance);
    return (lighter + 0.05) / (darker + 0.05);
};

const composite = (foreground: Rgb, background: Rgb, alphaHex: string): Rgb => {
    const opacity = parseInt(alphaHex, 16) / 255;
    return foreground.map(
        (channel, index) => channel * opacity + background[index] * (1 - opacity)
    ) as unknown as Rgb;
};

const expectContrast = (foreground: string, background: string) =>
    expect(contrast(hexToRgb(foreground), hexToRgb(background))).toBeGreaterThanOrEqual(4.5);

const expectTintContrast = (foreground: string, background: string, alphaHex: string) => {
    const foregroundRgb = hexToRgb(foreground);
    const backgroundRgb = hexToRgb(background);
    expect(
        contrast(foregroundRgb, composite(foregroundRgb, backgroundRgb, alphaHex))
    ).toBeGreaterThanOrEqual(4.5);
};

/** The same, for ink read on a tint of a *different* colour than the ink itself. */
const expectInkOnTint = (ink: string, tint: string, background: string, alphaHex: string) =>
    expect(
        contrast(hexToRgb(ink), composite(hexToRgb(tint), hexToRgb(background), alphaHex))
    ).toBeGreaterThanOrEqual(4.5);

describe('surface ladder', () => {
    /**
     * A surface has to be visible as a surface, so tone rather than a vivid accent holds the
     * layout together. The threshold is the extension's own.
     */
    const expectSeparation = (surface: string, ground: string) =>
        expect(contrast(hexToRgb(surface), hexToRgb(ground))).toBeGreaterThanOrEqual(1.08);

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('keeps every %s surface visible against the one behind it', (_name, colors) => {
        expectSeparation(colors.background.secondary, colors.background.primary);
        expectSeparation(colors.background.tertiary, colors.background.secondary);
        expectSeparation(colors.background.elevated, colors.background.primary);
    });
});

describe('a mark on a solid status fill', () => {
    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('keeps the %s ink legible on success and on error', (_name, colors) => {
        expectContrast(colors.status.on, colors.status.success);
        expectContrast(colors.status.on, colors.status.error);
    });
});

describe('buy and sell solid buttons', () => {
    /**
     * One treatment in both themes: the `action` fill with its label on top. Both themes
     * carry the same pair, so both must clear full AA for the label.
     */
    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('keeps the %s solid fills legible', (_name, colors) => {
        expectContrast(colors.action.label, colors.action.buy);
        expectContrast(colors.action.label, colors.action.sell);
    });

    /** The two themes share the fill, so a drift in one is a drift in both. */
    it('paints both themes from the same pair', () => {
        expect(darkColors.action.buy).toBe(lightColors.action.buy);
        expect(darkColors.action.sell).toBe(lightColors.action.sell);
    });
});

describe('accent color contrast', () => {
    /**
     * Held to the same bar as the status colours. Without the roles below, three pairings
     * fail: white ink on the dark theme's periwinkle fill at 1.86:1, near-black on the light
     * fill at 3.37:1, and the accent read as text on a wash of itself at 4.03:1.
     */
    it('keeps the accents on the one lavender family the app decided on', () => {
        // Mobile's canon since 2026-09-23: the extension's key fill #aabef7,
        // sampled from its unlock screen, is the one dark accent for fills and ink
        // alike; the dark ladder is sampled from the same screen.
        expect(lightColors.accent.primary).toBe('#597196');
        expect(lightColors.accent.subtle).toBe('#324f6e');
        expect(darkColors.accent.primary).toBe('#aabef7');
        expect(darkColors.accent.subtle).toBe('#aabef7');
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('reads as a fill and a focus ring on every %s surface', (_name, colors) => {
        // Three, not four and a half: the accent is a fill, a ring and a link on the page —
        // it is not the text colour on a surface, and on the card step it does not clear a
        // text bar in either product. `subtle` is the ink; this is the mark.
        for (const background of surfacesOf(colors)) {
            expect(
                contrast(hexToRgb(colors.accent.primary), hexToRgb(background))
            ).toBeGreaterThanOrEqual(3);
        }
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('reads as text on every %s surface, in its pushed form', (_name, colors) => {
        for (const background of surfacesOf(colors)) {
            expectContrast(colors.accent.subtle, background);
        }
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('carries legible ink on a solid %s accent fill', (_name, colors) => {
        expectContrast(colors.accent.on, colors.accent.primary);
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('reads the pushed accent on a %s tint of the accent itself', (_name, colors) => {
        // The fill colour on a wash of itself is the pairing that fails; the pushed variant
        // is what the tint is for.
        //
        // The lighter wash, and only the lighter one. At `alpha.soft` the relationship
        // inverts between themes — a 20% wash of a light accent over a dark ground rises far
        // enough that the pushed variant drops to 4.07:1, while on light it is the fill
        // colour that fails instead. No single ink clears both, so accent text belongs on
        // `alpha.tint` and the heavier wash is for fills that carry no accent text.
        for (const background of surfacesOf(colors)) {
            expectInkOnTint(colors.accent.subtle, colors.accent.primary, background, alpha.tint);
        }
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)(
        'reads full ink on the %s heavier wash the current tab stands on',
        (_name, colors) => {
            // The heavier wash carries no accent text (above); the current tab's label is the
            // page's own ink instead, and it must read there in both themes.
            expectInkOnTint(
                colors.text.primary,
                colors.accent.primary,
                colors.background.primary,
                alpha.soft
            );
            // The command tiles' strong wash under their labels.
            expectInkOnTint(
                colors.text.primary,
                colors.accent.primary,
                colors.background.primary,
                alpha.strong
            );
        }
    );
});

describe('status color contrast', () => {
    it('keeps the approved semantic foregrounds authoritative', () => {
        expect(lightColors.status).toEqual({
            success: '#215c40',
            error: '#9b2b2b',
            warning: '#92400e',
            caution: '#785900',
            warningStroke: '#b45309',
            on: '#ffffff',
        });
        expect(darkColors.status).toEqual({
            success: '#10b981',
            error: '#f97c7c',
            warning: '#f59e0b',
            caution: '#facc15',
            warningStroke: '#f59e0b',
            on: '#1a1a1a',
        });
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('passes normal-text contrast on every %s theme surface', (_name, colors) => {
        // warningStroke is a mark, never text — it answers to the 3:1 graphics bar below; `on`
        // is drawn on the success and error fills, never on a surface (checked above).
        const { warningStroke, on: _onFills, ...textRoles } = colors.status;
        for (const foreground of Object.values(textRoles)) {
            for (const background of surfacesOf(colors)) {
                expectContrast(foreground, background);
            }
        }
        for (const background of surfacesOf(colors)) {
            expect(contrast(hexToRgb(warningStroke), hexToRgb(background))).toBeGreaterThanOrEqual(
                3
            );
        }
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('passes the real self-tinted text roles in the %s theme', (_name, colors) => {
        // On the surfaces these chips are actually drawn on. They sit on the page and in
        // sheets — never on a card, which is the one step dark enough to pull a self-tinted
        // chip under the bar.
        expectTintContrast(colors.status.success, colors.background.elevated, '20');
        expectTintContrast(colors.status.error, colors.background.primary, alpha.tint);
        expectTintContrast(colors.status.error, colors.background.elevated, alpha.tint);
        expectTintContrast(colors.status.error, colors.background.elevated, '20');
        expectTintContrast(colors.status.error, colors.background.elevated, '15');
        expectTintContrast(colors.status.warning, colors.background.primary, alpha.tint);
        expectTintContrast(colors.status.warning, colors.background.elevated, alpha.tint);
    });

    it('keeps solid success and error badges legible in each theme', () => {
        for (const foreground of [lightColors.status.success, lightColors.status.error]) {
            expectContrast('#ffffff', foreground);
        }
        for (const foreground of [darkColors.status.success, darkColors.status.error]) {
            expectContrast('#1a1a1a', foreground);
        }
    });

    it('keeps live badge colors derived from the semantic success role', () => {
        expect(alpha).toMatchObject({ tint: '1a', soft: '33', border: '4d' });
        for (const { badge, status } of [lightColors, darkColors]) {
            expect(badge.liveBackground).toBe(status.success + alpha.soft);
            expect(badge.liveText).toBe(status.success);
        }
    });
});

/** The extension's entity seeds per theme (its `tokens.css`), for the kinds mixed from one. */
const EXTENSION_SEEDS = {
    dark: { ledger: '#8086c4', multisig: '#57a89a', watch: '#8a97a8', vault: '#bd7e95' },
    light: { ledger: '#53599c', multisig: '#2f7d70', watch: '#5c6979', vault: '#914d68' },
} as const;

/** `share` of one colour over another, as CSS `color-mix(in srgb, …)` mixes them. */
const mixAsCss = (color: string, ground: string, share: number): string => {
    const [top, under] = [color, ground].map(hexToRgb);
    return `#${top
        .map((channel, at) => Math.round(channel * share + under[at] * (1 - share)))
        .map(channel => channel.toString(16).padStart(2, '0'))
        .join('')}`;
};

describe('account badges by kind', () => {
    const kinds: BadgeKind[] = ['ledger', 'multisig', 'proxy', 'pure', 'watch', 'dev', 'vault'];

    it.each(['dark', 'light'] as const)('keeps every kind readable on its own fill: %s', mode => {
        const { badge, background: surfaces, accent } = colorPalettes[mode];
        // Every ground a badge sits on: the page, a sheet, a card in it, and a selected row
        // (the accent's tint) over each of the first three.
        const plain = [
            surfaces.primary,
            surfaces.secondary,
            surfaces.elevated,
            surfaces.tertiary,
            surfaces.sheetCard,
        ];
        const selected = [surfaces.primary, surfaces.secondary, surfaces.elevated].map(surface => {
            const [r, g, b] = composite(
                hexToRgb(accent.primary),
                hexToRgb(surface),
                alpha.tint
            ).map(channel => Math.round(channel));
            return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
        });
        for (const kind of kinds) {
            const { background, text } = badge.kind[kind];
            if (background.length === 7) {
                expectContrast(text, background);
                continue;
            }
            // A see-through fill (the proxy accent) is read over every ground a badge sits on.
            for (const surface of [...plain, ...selected]) {
                const fill = composite(
                    hexToRgb(background.slice(0, 7)),
                    hexToRgb(surface),
                    background.slice(7)
                );
                expect(contrast(hexToRgb(text), fill)).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it.each(['dark', 'light'] as const)(
        'keeps a Ledger’s state mark visible inside its pill: %s',
        mode => {
            const { badge, status } = colorPalettes[mode];
            const fill = hexToRgb(badge.kind.ledger.background);
            // Marks, not text: the 3:1 graphics bar.
            for (const mark of [status.success, status.warning, badge.kind.ledger.text]) {
                expect(contrast(hexToRgb(mark), fill)).toBeGreaterThanOrEqual(3);
            }
        }
    );

    it('mixes each pill as the extension: the seed over the card, and over the ink', () => {
        for (const mode of ['dark', 'light'] as const) {
            const { badge, background, text, status } = colorPalettes[mode];
            // A dev account's seed is the theme's own warning hue.
            const seeds = { ...EXTENSION_SEEDS[mode], dev: status.warning };
            for (const [kind, seed] of Object.entries(seeds)) {
                expect(badge.kind[kind as BadgeKind]).toEqual({
                    background: mixAsCss(seed, background.secondary, 0.34),
                    text: mixAsCss(seed, text.primary, 0.46),
                });
            }
        }
    });

    it('paints a pure as a proxy and a dev account in the warning hue, as the extension', () => {
        for (const mode of ['dark', 'light'] as const) {
            const { badge } = colorPalettes[mode];
            expect(badge.kind.pure).toEqual(badge.kind.proxy);
            expect(badge.kind.dev.background).not.toEqual(badge.kind.watch.background);
        }
    });
});

describe('trend colors', () => {
    /**
     * One green and one red per theme. The strokes are the buy/sell seed itself — that is
     * the contract that keeps a sparkline and the Buy button the same colour on light —
     * and the text steps are the same hue pushed only as far as the worst surface demands.
     */
    it('keeps light strokes on the buy/sell seed', () => {
        expect(lightColors.trend.up).toBe(lightColors.action.buy);
        expect(lightColors.trend.down).toBe(lightColors.action.sell);
    });

    it('keeps text steps on the status roles, one hue per pole', () => {
        expect(lightColors.trend.upText).toBe(lightColors.status.success);
        expect(lightColors.trend.downText).toBe(lightColors.status.error);
        expect(darkColors.trend.upText).toBe(darkColors.status.success);
        expect(darkColors.trend.downText).toBe(darkColors.status.error);
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('draws %s strokes at 3:1 or better on every surface', (_name, colors) => {
        for (const stroke of [colors.trend.up, colors.trend.down]) {
            for (const background of surfacesOf(colors)) {
                expect(contrast(hexToRgb(stroke), hexToRgb(background))).toBeGreaterThanOrEqual(3);
            }
        }
    });

    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('reads %s trend text at 4.5:1 on every surface', (_name, colors) => {
        for (const ink of [colors.trend.upText, colors.trend.downText]) {
            for (const background of surfacesOf(colors)) {
                expectContrast(ink, background);
            }
        }
    });
});

describe('toast foreground on its opaque elevated surface', () => {
    it.each([
        ['light', lightColors],
        ['dark', darkColors],
    ] as const)('%s keeps normal text legible for every toast type', (_name, colors) => {
        expect(
            contrast(hexToRgb(colors.text.primary), hexToRgb(colors.background.elevated))
        ).toBeGreaterThanOrEqual(4.5);
    });
});
