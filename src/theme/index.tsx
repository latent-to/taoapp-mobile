/**
 * Theme Configuration
 * Centralized design system for consistent styling across the app
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import { getData, removeData, storeData } from '@/src/lib/storage';
import {
    LEGACY_LITE_THEME_STORAGE_KEY,
    resolveThemePreference,
    selectStoredThemePreference,
    THEME_STORAGE_KEY,
    type ResolvedTheme,
    type ThemePreference,
} from '@/src/lib/theme-preference';
import { memoStyles } from './styles-cache';

export interface ColorPalette {
    background: {
        /** The page itself — the ground everything else is measured against. */
        primary: string;
        /** A card: on light it *sinks* into the page, which is how paper reads. */
        secondary: string;
        /** A control or row sitting on a card — a step back toward the page. */
        tertiary: string;
        /**
         * The bottom chrome: the tab bar and the raised seam the Ask Savant field
         * sinks into. The page's own colour — the bar is separated by its hairline
         * alone, so the page reads as one ground from content to navigation.
         */
        chrome: string;
        /**
         * Raised above the page rather than set into it: sheets, modals, anything that
         * floats. On light this is the one white surface; on dark it is the card colour,
         * because a dark theme lifts by getting lighter and a card already has.
         */
        elevated: string;
        /**
         * The quiet service surface, halfway between the page and `elevated`
         * (2026-09-23): the swap's details row, its gear and the token
         * pills stand on it — barely off the page, never competing with content.
         */
        chosen: string;
        /**
         * A card sitting on a floating surface. On light the ordinary card colour reads
         * fine against the one white sheet; on dark `elevated` IS the card colour, so a
         * card drawn with it dissolves — this role is the step above the sheet.
         */
        sheetCard: string;
        /** Dimming behind anything that floats above the screen. */
        scrim: string;
        /** Dimming behind a bottom sheet: one level in both modes, the page held further back. */
        sheetScrim: string;
    };
    accent: {
        primary: string;
        secondary: string;
        /**
         * The accent pushed toward the theme's own ink: deeper on light, brighter on dark.
         * This is the accent used as *text*, above all on an accent tint — the fill colour
         * read against a wash of itself does not clear AA in either theme.
         */
        subtle: string;
        /**
         * What is written on a solid accent fill.
         *
         * One named role, one answer per theme, rather than each surface choosing: white on
         * the periwinkle comes to 1.86:1, near-black on the light blue to 3.37:1.
         */
        on: string;
    };
    /** Saved Ledger connection actions, matching the extension's Ledger identity. */
    ledger: {
        primary: string;
        on: string;
    };
    text: {
        primary: string;
        secondary: string;
        tertiary: string;
    };
    /** The TAO lettermark ink: white on dark, the dark theme's page ground on light. */
    brand: {
        lettermark: string;
    };
    status: {
        success: string;
        error: string;
        warning: string;
        /**
         * The step between success and warning — the extension's `--caution`, which its
         * price-impact scale needs (under 1%, over 0.5%). Text ink.
         */
        caution: string;
        /**
         * The warning hue as a wide mark — gauge arcs, bars. The text step reads as mud at
         * six points wide; this is the same hue held to the 3:1 graphics bar instead.
         */
        warningStroke: string;
        /**
         * What is drawn on a solid success or error fill — a trade's direction mark. One
         * answer per theme, as `accent.on`: the dark theme's bright fills take near-black,
         * the light theme's deep ones white.
         */
        on: string;
    };
    action: {
        buy: string;
        sell: string;
        /** Text on a buy/sell fill. Both fills are dark in both themes, so it does not invert. */
        label: string;
    };
    /**
     * Market polarity — chart strokes and up/down percent text. Strokes carry the seed
     * itself (the graphics bar, 3:1 on every surface); text is the same hue stepped darker
     * where the seed alone falls short of 4.5:1 on the grey card steps. Colour is never the
     * only carrier: the ± sign and arrows stay next to it for the red-green colourblind.
     */
    trend: {
        up: string;
        down: string;
        upText: string;
        downText: string;
    };
    border: {
        light: string;
        medium: string;
        /** The chrome's raised edge — and the outline of the Ask field set into it. */
        chrome: string;
    };
    /** Account badges (Watch / Ledger) — the single source for every list that draws them. */
    badge: {
        neutralBackground: string;
        neutralText: string;
        liveBackground: string;
        liveText: string;
        warningBackground: string;
        warningText: string;
        /**
         * Each kind of account in its own colors, as the extension's badge blocks; a proxy and a
         * pure in the extension's proxy accent (`--proxy-text` on `--proxy-soft`).
         */
        kind: Record<BadgeKind, { background: string; text: string }>;
    };
    /** The switch: its track, off, on and muted, and the thumb that rides it. */
    toggle: {
        trackOff: string;
        trackOn: string;
        trackDisabled: string;
        thumb: string;
    };
    /**
     * Every line that separates — the one source, seen through: the page's ink at a set
     * strength, so the GPU mixes it with whatever lies under it (a washed ground, a card, a
     * sheet) and it reads the same step from it everywhere.
     */
    separator: {
        /** The dotted line between two rows (Divider): its dots cover few pixels. */
        dots: string;
        /** The rule under a pinned header or between blocks of content. */
        line: string;
        /** The chrome's edge: under a title band, over the tab bar and its docked field. */
        chrome: string;
    };
    chart: {
        /**
         * The dashed line at the window's opening value — the level the header's change is
         * counted from. The page's ink seen through, like the separators, so it reads the
         * same over the wash, a card or a sheet; firmer than a separator, as it is read.
         */
        baseline: string;
    };
}

// The extension's default Ledger fill; dark ink clears AA in both native themes.
const ledgerColors = { primary: '#8086c4', on: '#1a1a1a' };

/** The kinds of account a badge names; a pure wears the proxy's colors, a dev the warning's. */
export type BadgeKind = 'ledger' | 'multisig' | 'proxy' | 'pure' | 'watch' | 'dev' | 'vault';

/** The extension's entity seeds per theme (`tokens.css` `--ledger`, `--multisig`, …). */
const darkKindSeeds = {
    ledger: ledgerColors.primary,
    multisig: '#57a89a',
    proxy: '#7e93ad',
    watch: '#8a97a8',
    vault: '#bd7e95',
} as const;
const lightKindSeeds = {
    ledger: '#53599c',
    multisig: '#2f7d70',
    proxy: '#526c8a',
    watch: '#5c6979',
    vault: '#914d68',
} as const;

/**
 * The extension's proxy accent per theme (`tokens.css` `--proxy-text` on `--proxy-soft`): what a
 * proxy and a pure wear (2026-10-30). The soft fill is the seed at 13% (dark) / 18% (light).
 * Dark ink is the seed lifted toward white until it holds 4.5:1 on every ground a badge sits on —
 * the page, a sheet, a card in it, a selected row (2026-10-30); the extension's own clears
 * only 3.7:1 over a sheet.
 */
const darkProxyAccent = { background: `${darkKindSeeds.proxy}21`, text: '#aebbcb' };
// Light ink: the extension's #394f6a a step darker, for 4.5:1 on a selected row over a card too.
const lightProxyAccent = { background: `${lightKindSeeds.proxy}2e`, text: '#34495f' };

// Semantic alpha levels for use with colors.accent.primary + alpha.*
// e.g. backgroundColor: colors.accent.primary + alpha.tint
export const alpha = {
    whisper: '0d', // 5% — the faintest ground: a shape barely off the page (unchosen tabs)
    tint: '1a', // 10% — subtle background tint (selected row, badge bg)
    soft: '33', // 20% — soft fill (card accent bg)
    strong: '4d', // 30% — strong fill (the page's primary command tiles)
    border: '4d', // 30% — accent border
    overlay: '66', // 40% — stronger overlay / loading states
    none: '00', // 0% — the clear end of a fade (a chart's fill dissolving into its baseline)
} as const;

/** The screen's wash (ScreenGround): it fades out at this share of the screen's height. */
export const ground = {
    fade: 0.55,
} as const;

type PaletteBase = Omit<ColorPalette, 'badge' | 'toggle' | 'separator' | 'chart'>;

/** `share` of one hex color over another, as CSS `color-mix(in srgb, …)` mixes them. */
const mixHex = (color: string, ground: string, share: number): string => {
    const channels = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
    const over = channels(ground);
    return `#${channels(color)
        .map((value, at) => Math.round(value * share + over[at] * (1 - share)))
        .map(value => value.toString(16).padStart(2, '0'))
        .join('')}`;
};

/**
 * A kind's pill, as the extension derives it: the seed pulled toward the card for the fill (its
 * `--surface-card`, our secondary step), and toward the theme's own ink for the words — one
 * seed, so the pair stays vivid and readable.
 */
const kindColors = (base: PaletteBase, seed: string) => ({
    background: mixHex(seed, base.background.secondary, 0.34),
    text: mixHex(seed, base.text.primary, 0.46),
});

/** Badge colors derive from the palette's own tokens, so the themes cannot drift apart. */
const badgeColors = (
    base: PaletteBase,
    seeds: typeof darkKindSeeds | typeof lightKindSeeds,
    proxyAccent: { background: string; text: string }
): ColorPalette['badge'] => ({
    neutralBackground: base.text.primary + alpha.tint,
    neutralText: base.text.secondary,
    liveBackground: base.status.success + alpha.soft,
    liveText: base.status.success,
    warningBackground: base.status.warning + alpha.soft,
    warningText: base.status.warning,
    kind: {
        ledger: kindColors(base, seeds.ledger),
        multisig: kindColors(base, seeds.multisig),
        proxy: proxyAccent,
        pure: proxyAccent,
        watch: kindColors(base, seeds.watch),
        dev: kindColors(base, base.status.warning),
        vault: kindColors(base, seeds.vault),
    },
});

/** The page's ink at a given strength: what every see-through line is drawn in. */
const inkAt = (base: PaletteBase) => {
    const ink = base.text.primary.replace('#', '');
    const [red, green, blue] = [0, 2, 4].map(at => parseInt(ink.slice(at, at + 2), 16));
    return (amount: number) => `rgba(${red}, ${green}, ${blue}, ${amount})`;
};

/**
 * The ink at each line's strength, set so each reads exactly today's step from the page
 * ground (WCAG contrast: dots 2.32 / 1.48, line 1.33 / 1.10, chrome 1.57 / 1.56, dark /
 * light) — and keeps it on any surface or wash beneath, which a solid grey cannot.
 */
const separatorColors = (
    base: PaletteBase,
    strength: { dots: number; line: number; chrome: number }
): ColorPalette['separator'] => {
    const seen = inkAt(base);
    return { dots: seen(strength.dots), line: seen(strength.line), chrome: seen(strength.chrome) };
};

const chartColors = (base: PaletteBase, strength: { baseline: number }): ColorPalette['chart'] => ({
    baseline: inkAt(base)(strength.baseline),
});

/** The switch wears the page on its thumb: dark on dark, light on light. */
const toggleColors = (base: PaletteBase): ColorPalette['toggle'] => ({
    trackOff: base.border.medium,
    trackOn: base.accent.primary,
    trackDisabled: base.background.tertiary,
    thumb: base.background.primary,
});

/**
 * The buy/sell hues are the anchors — they are what the product's green and red look
 * like. The ink steps are the same hues (152° and 0°) pushed darker only as far as the
 * worst surface demands: the seeds clear 3:1 for strokes and fills everywhere, but on
 * the grey card (#d7d7d3) they fall to 3.61:1 and 4.39:1 as text, so text wears the ink.
 *
 * The green and red are the Buy and Sell fills in both themes: dark borrows this pair
 * rather than keeping a muted one of its own, which read as a disabled button.
 */
const lightSeed = {
    green: '#2d7a56', // 4.69:1 on the page — strokes, fills, the Buy button
    greenInk: '#215c40', // 5.45:1 on the worst surface — percent text, success feedback
    red: '#b03030',
    redInk: '#9b2b2b',
    amber: '#b45309', // 3.48:1 on the worst surface — gauge arcs, never text
    amberInk: '#92400e', // the warning text step, same hue
} as const;

/**
 * One green and one red per theme, and everything polar is a reference to them: buy/sell
 * fills, chart strokes, percent text, success/error feedback, the sentiment gauge. The
 * light pair carries a second step per hue because its grey card surfaces need darker ink
 * for 4.5:1 text; the shade itself never forks — same hue, measured step.
 */
const darkSeed = {
    green: '#10b981',
    // A hair lighter than the old #f87171: the field surface rose to the
    // extension's #2a2a2a, and the self-tinted chip needed its 4.5:1 back.
    red: '#f97c7c',
} as const;

// Define color palettes for each theme
const darkBase = {
    background: {
        // The extension's own dark ground, sampled from its unlock screen
        // (2026-09-23): page #1c1c1c, field #2a2a2a — one ecosystem ground on both
        // products. The control step keeps #313233: the extension's brighter badge
        // gray drops the semantic status inks under 4.5:1, and those are the shared
        // canon. Chrome is the page itself - the hairline alone draws the bar's seam.
        primary: '#1c1c1c',
        secondary: '#2a2a2a',
        tertiary: '#313233',
        chrome: '#1c1c1c',
        elevated: '#2a2a2a',
        chosen: '#232323', // halfway page→elevated; the pills' #313233 still reads on it
        sheetCard: '#313233', // one step above the sheet, which already sits at card colour
        scrim: 'rgba(0, 0, 0, 0.5)',
        sheetScrim: 'rgba(0, 0, 0, 0.5)',
    },

    /**
     * The ecosystem accent, sampled from the extension's own key fill
     * (2026-09-23): one periwinkle for fills, rings, chips and text alike — primary
     * and subtle share the value, since it clears every bar both roles carry.
     */
    accent: {
        primary: '#aabef7', // the ecosystem key fill — 9.3:1 on the page, ≥6:1 on every surface
        secondary: '#8884d8', // soft lavender — matches frontend chart color
        subtle: '#aabef7', // 4.87:1 read on a tint of the accent over the brightest surface
        on: '#1a1a1a', // 9.5:1 on the accent fill
    },

    // The ink ramp comes with the surface ladder: tertiary is read against the
    // brightest ground it is placed on - a control fill - and clears 4.5:1 there.
    ledger: ledgerColors,

    text: {
        primary: '#ffffff',
        secondary: '#b0b8c4',
        tertiary: '#939daa',
    },

    brand: {
        lettermark: '#ffffff',
    },

    status: {
        success: darkSeed.green,
        error: darkSeed.red,
        warning: '#f59e0b',
        caution: '#facc15', // the extension's dark `--caution`
        warningStroke: '#f59e0b', // bright enough on dark to serve both steps
        on: '#1a1a1a', // 6.8:1 on both fills
    },

    /**
     * The same solid fills light wears. A 20% wash with the status colour as ink reads as
     * switched off next to everything live on the screen; the light pair carries its own
     * weight on a dark ground too.
     */
    action: {
        buy: lightSeed.green,
        sell: lightSeed.red,
        label: '#ffffff',
    },

    // Dark surfaces give the seed text-grade contrast on their own; one step serves both.
    trend: {
        up: darkSeed.green,
        down: darkSeed.red,
        upText: darkSeed.green,
        downText: darkSeed.red,
    },

    // Neutral, like every dark surface: a tinted hairline on these grays reads as a
    // stray color, not a line.
    border: {
        light: '#404142',
        medium: '#555657',
        chrome: '#3d3d3e',
    },
} satisfies PaletteBase;

const darkColors: ColorPalette = {
    ...darkBase,
    badge: badgeColors(darkBase, darkKindSeeds, darkProxyAccent),
    toggle: toggleColors(darkBase),
    separator: separatorColors(darkBase, { dots: 0.255, line: 0.096, chrome: 0.146 }),
    chart: chartColors(darkBase, { baseline: 0.32 }),
};

export const cinematicColors = {
    // The page ground of the app's dark theme: the launch, the lock and every surface drawn
    // before the theme is known stand on the same ground as the pages they open onto.
    background: darkColors.background.primary,
    // A screen's own black, where the drawing is of a device: a watch face, the app icon.
    trueBlack: '#000000',
    foreground: darkColors.text.primary,
    foregroundMuted: darkColors.text.secondary,
    accent: darkColors.accent.primary,
    // The sanctioned disabled look — surface, not transparency — for the rare
    // pre-provider control that must sit idle (the reset-recovery Retry while a
    // retry attempt is running). Same rungs AppButton uses.
    surfaceMuted: darkColors.background.tertiary,
    foregroundDisabled: darkColors.text.tertiary,
} as const;

const lightBase = {
    /**
     * The extension's ladder, which is a system rather than a set of colours: every surface
     * is the page mixed with a measured amount of its own ink. These are the same numbers the
     * extension uses, and they are what let tone hold the layout together instead of colour.
     */
    background: {
        primary: '#f4f3ef',
        secondary: '#d7d7d3',
        tertiary: '#e9e8e4',
        chrome: '#f4f3ef',
        elevated: '#ffffff',
        chosen: '#faf9f7', // halfway page→elevated; the pills' #e9e8e4 still reads on it
        sheetCard: '#d7d7d3', // the ordinary card: it already stands off the white sheet
        scrim: 'rgba(0, 0, 0, 0.4)',
        sheetScrim: 'rgba(0, 0, 0, 0.5)',
    },

    /**
     * The ecosystem's light accent, sampled from the extension's own key fill
     * (2026-09-23) — the steel blue the whole light side carries. The
     * backgrounds, ink, status colours and buy/sell fills remain the shared canon.
     */
    accent: {
        primary: '#597196', // the ecosystem key fill — 4.5:1 on #f4f3ef, ≥3:1 on every surface
        secondary: '#8884d8', // soft lavender
        subtle: '#324f6e', // 6.5:1 read on a tint of the accent over the page
        on: '#ffffff', // 5:1 on the accent fill
    },

    /**
     * The extension's ink ramp, and it comes with the ladder rather than after it: a
     * blue-grey ramp drops to 3.95:1 on the card step, so the surfaces cannot be taken
     * without it.
     */
    ledger: ledgerColors,

    text: {
        primary: '#1a1a1a',
        secondary: '#414140',
        tertiary: '#555554',
    },

    brand: {
        // The dark theme's original page ground, pinned: the lettermark's ink is a brand
        // constant, not a surface, so retuning the dark ladder must not repaint it here.
        lettermark: '#191a1a',
    },

    status: {
        success: lightSeed.greenInk,
        error: lightSeed.redInk,
        warning: lightSeed.amberInk,
        // The extension's light `--caution` (#7c5c00) one measured step darker, same hue:
        // as given it reads 4.29:1 on the card, under the 4.5:1 every status ink clears.
        caution: '#785900',
        warningStroke: lightSeed.amber,
        on: '#ffffff', // 7.5:1 on both fills
    },

    action: {
        buy: lightSeed.green,
        sell: lightSeed.red,
        label: '#ffffff',
    },

    trend: {
        up: lightSeed.green,
        down: lightSeed.red,
        upText: lightSeed.greenInk,
        downText: lightSeed.redInk,
    },

    border: {
        light: '#dfdedb',
        medium: '#cbcac7',
        chrome: '#c6c5c1',
    },
} satisfies PaletteBase;

const lightColors: ColorPalette = {
    ...lightBase,
    badge: badgeColors(lightBase, lightKindSeeds, lightProxyAccent),
    toggle: toggleColors(lightBase),
    separator: separatorColors(lightBase, { dots: 0.189, line: 0.051, chrome: 0.212 }),
    chart: chartColors(lightBase, { baseline: 0.26 }),
};

/** Both palettes: the provider picks one, and the contrast tests read both. */
export const colorPalettes: Readonly<Record<ResolvedTheme, ColorPalette>> = {
    dark: darkColors,
    light: lightColors,
};

// Theme context
type ThemeMode = ResolvedTheme;

interface ThemeContextType {
    colors: ColorPalette;
    themeMode: ThemeMode;
    themePreference: ThemePreference;
    setThemePreference: (preference: ThemePreference) => Promise<void>;
    isHydrated: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
    children: React.ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
    const systemScheme = useColorScheme();
    const [themePreference, setThemePreferenceState] = useState<ThemePreference>('dark');
    const [isHydrated, setIsHydrated] = useState(false);

    const loadTheme = useCallback(async (): Promise<void> => {
        const savedTheme = await getData<unknown>(THEME_STORAGE_KEY);
        const legacyLiteTheme =
            savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark'
                ? null
                : await getData<unknown>(LEGACY_LITE_THEME_STORAGE_KEY);
        const { preference, shouldMigrateLegacy } = selectStoredThemePreference(
            savedTheme,
            legacyLiteTheme
        );
        if (shouldMigrateLegacy) {
            try {
                await storeData(THEME_STORAGE_KEY, preference);
                await removeData(LEGACY_LITE_THEME_STORAGE_KEY);
            } catch (error) {
                console.error('[ThemeProvider] Failed to migrate theme:', error);
            }
        }
        setThemePreferenceState(preference);
        setIsHydrated(true);
    }, []);

    useEffect(() => {
        loadTheme();
    }, [loadTheme]);

    const setThemePreference = useCallback(async (preference: ThemePreference) => {
        await storeData(THEME_STORAGE_KEY, preference);
        setThemePreferenceState(preference);
    }, []);

    const themeMode = resolveThemePreference(themePreference, systemScheme);
    const colors = colorPalettes[themeMode];

    // Held steady, because 106 files read this. Rebuilt on every render, it would re-render
    // all of them whenever anything above it moved — which is also why the two functions
    // keep a stable identity.
    const value: ThemeContextType = useMemo(
        () => ({
            colors,
            themeMode,
            themePreference,
            setThemePreference,
            isHydrated,
        }),
        [colors, themeMode, themePreference, setThemePreference, isHydrated]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * Draws its children in the dark palette whatever the app's theme: a surface that is always dark
 * (App Lock) — so every control inside it, read through `useTheme`, matches the ground it stands
 * on (2026-10-30).
 */
export function DarkTheme({ children }: { children: React.ReactNode }) {
    const parent = useTheme();
    const value = useMemo(
        (): ThemeContextType => ({ ...parent, colors: darkColors, themeMode: 'dark' }),
        [parent]
    );
    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextType {
    const context = useContext(ThemeContext);
    if (context === undefined) {
        throw new Error('useTheme must be used within a ThemeProvider');
    }
    return context;
}

/**
 * The only place a font file is named.
 *
 * Everything else in the app asks for a *role* — `display`, `body`, `medium`, `semiBold`,
 * `address`, `amount` — and never for a typeface. Changing what the product is set in is
 * therefore an edit to this one object, not to the two hundred places that render text.
 *
 * `ui` is the proportional face the interface is set in, figures included: its tabular digits
 * line a column up without a monospace face. `mono` is kept for what is read character by
 * character — an ss58 address, a seed phrase, a hash — and for the Greek the UI face does not
 * have: τ, α and the subnet token signs. An entire interface set in a monospace face reads
 * like a printed form rather than a product.
 */
const faces = {
    ui: {
        light: 'Onest_300Light',
        regular: 'Onest_400Regular',
        medium: 'Onest_500Medium',
        semiBold: 'Onest_600SemiBold',
    },
    mono: {
        regular: 'JetBrainsMono_400Regular',
        medium: 'JetBrainsMono_500Medium',
    },
} as const;

/** Every font file the app loads, so `App.tsx` cannot drift from what the theme names. */
export const fontFaces = faces;

export const typography = {
    fontFamily: {
        /** Large display text and headings. */
        display: faces.ui.light,
        /** Body text and descriptions. */
        body: faces.ui.regular,
        /** Labels, captions, small emphasis. */
        medium: faces.ui.medium,
        /** Buttons and strong emphasis. */
        semiBold: faces.ui.semiBold,
        /** ss58 addresses, seed words, hashes — anything read character by character. */
        address: faces.mono.regular,
        /** Figures under the headline one: balances, prices, fees. Wear `amountFigures`. */
        amount: faces.ui.medium,
        /** τ, α and subnet token signs: Greek, which the UI face does not have. */
        symbol: faces.mono.medium,
    },

    // SF Pro inspired scale - minimum 13px for accessibility (xs token)
    fontSize: {
        xs: 13,
        sm: 14,
        base: 15,
        md: 17,
        lg: 19,
        xl: 21,
        xxl: 24,
        xxxl: 32,
        /** The one figure a screen is built around: the balance a wallet leads with. */
        hero: 48,
    },

    // SF Pro line height guidelines
    lineHeight: {
        tight: 1.2, // headings/display only
        normal: 1.4, // body text
        relaxed: 1.6,
    },
};

export const spacing = {
    /** The smallest step: between the lines of one block of text, and inside a badge. */
    xxs: 2,
    xs: 4,
    sm: 8,
    md: 12,
    base: 16,
    lg: 20,
    xl: 24,
    xxl: 32,
    xxxl: 48,
};

/**
 * The bottom step for a footer pinned over the physical edge — a sheet's footer, a sticky
 * Buy/Sell bar drawn absolute over the ground. The surface ends at the edge, so the footer
 * itself clears the home indicator; bezel devices keep the plain step. A full screen's actions
 * after its ScrollView take `ScreenFooter`'s own step instead.
 */
export const footerSafeBottom = (bottomInset: number): number =>
    Math.max(spacing.lg, bottomInset + spacing.sm);

/**
 * Minimum touch target sizes per Apple HIG / WCAG 2.5.5.
 * Use these instead of hardcoding 44 anywhere in the codebase.
 */
export const componentSizes = {
    touchTarget: 44, // minimum tappable area (Apple HIG, WCAG 2.5.5)
    /**
     * A fact row under an item's head (Account details, Pending item): one line, the pitch of a
     * block read as one (2026-11-01).
     */
    factRow: 36,
    /** The mark over each door's caption on the More hub: half again a heading's size, so the door leads. */
    hubIcon: 36,
    /** Extra tappable area beyond visible bounds for small icon buttons (React Native `hitSlop`). */
    touchHitSlop: spacing.sm,
    /** The wider reach of a control that folds a search away, which sits at the row's very edge. */
    touchHitSlopWide: 10,
    /** A slider's grip and the track it rides — one size everywhere a slider appears. */
    sliderThumb: 24,
    sliderTrack: 4,
    /** The accent ring a focused or chosen control wears. */
    focusRing: 2,
    /** The rule under the active tab, which travels to the tab chosen next. */
    tabMarker: { width: 24, height: 2 },
    /**
     * The folded Savant glyph's disc on the tab bar's edge: drawn smaller than the touch target,
     * which the glyph keeps whole around it.
     */
    savantDisc: 40,
    /** A drawn edge: a field's outline, the rule under an inline field, a seam between controls. */
    stroke: 1,
    /**
     * Multi-line fields, as tall as what they are made for: a recovery phrase (two and a half
     * tap targets) and a pasted backup (three).
     */
    textArea: { phrase: 110, backup: 132 },
    /** A field for a short number — a Ledger account index: two tap targets wide at least. */
    numberFieldMinWidth: 88,
    /** A bottom sheet: the share of the screen it rises to, and the grab bar on its top edge. */
    sheet: { heightShare: 0.85, handleWidth: 40, handleHeight: 4 },
    /** A QR scanner's camera: its share of the window's height. */
    camera: { heightShare: 0.45 },
    /**
     * The token picker's two columns of figures, fixed so they line up down the list: the
     * price in the middle, what the account holds on the right.
     */
    // `status`: the widest lock mode badge ("Perpetual"), so a column of badges stays lined up.
    pickerColumns: { price: 72, holding: 112, status: 88 },
} as const;

/**
 * An icon's size is its role, never a number: `inline` beside small text, `control` on a
 * button or a one-line row, `tab` in the tab bar, `fold` the Savant glyph folded over it, `hub`
 * over a More door's caption, `mark` before a row two lines tall and over an empty state. One line
 * weight at every size (`src/icons`).
 */
export const iconSizes = {
    /** Inside an 18 pt corner badge on a logo (a trade's buy or sell): the badge is the plate. */
    badge: 10,
    inline: 16,
    control: 20,
    tab: 28,
    /** The Savant glyph folded on the tab bar's edge, in its disc. */
    fold: 24,
    hub: componentSizes.hubIcon,
    mark: componentSizes.touchTarget,
} as const;

export type IconRole = keyof typeof iconSizes;

/**
 * Size for a mark that stands beside text — an identicon, an avatar, a leading icon — so that it
 * is exactly as tall as the lines next to it. Pass the font sizes of those lines, in order.
 *
 * One source of truth: every list that pairs a mark with a label and a line under it asks for
 * `iconSizeForTextLines(typography.fontSize.base, typography.fontSize.sm)` rather than guessing a
 * number that drifts the moment the type scale moves.
 */
export function iconSizeForTextLines(...fontSizes: number[]): number {
    const gap = fontSizes.length > 1 ? spacing.xs * (fontSizes.length - 1) : 0;
    const lines = fontSizes.reduce(
        (total, fontSize) => total + Math.round(fontSize * typography.lineHeight.normal),
        0
    );
    // Never smaller than a tap target: these marks double as the row's touch affordance.
    return Math.max(lines + gap, componentSizes.touchTarget);
}

/** The mark beside an account row: its label and the address line under it. */
export const accountRowIconSize = iconSizeForTextLines(
    typography.fontSize.base,
    typography.fontSize.sm
);

/**
 * The floor for a list row, everywhere in the app.
 *
 * The reference is the Subnets table in Pro's Simple view: `spacing.md` above and below a
 * two-line block — a `caption` name over a `label` subtitle, separated by a hairline. Every
 * list that shows rows of things (Portfolio, Market, Wallet, Discover, the Swap token
 * pickers) sits on this number, so moving between them keeps one rhythm instead of five.
 *
 * A minimum, never a fixed height: a wrapped name or a larger system font has to make the
 * row grow rather than clip its own content.
 */
export function listRowHeightFor(scale: {
    spacing: { md: number };
    typography: { fontSize: { sm: number; xs: number }; lineHeight: { normal: number } };
}): number {
    const { spacing: space, typography: type } = scale;
    return Math.ceil(
        space.md * 2 +
            type.fontSize.sm * type.lineHeight.normal +
            // The hairline between the two lines, as the reference row sets it.
            1 +
            type.fontSize.xs * type.lineHeight.normal
    );
}
export const listRowHeight = listRowHeightFor({ spacing, typography });

/**
 * A row of a data list: the wallet's assets, trades and transfers, and a subnet's swaps.
 * One set of metrics, spread into every such row, so the lists line up to the point and
 * move together. The row adds no horizontal inset: its leading mark is its edge. Tab
 * roots and pushed screens place it on the same screen gutter.
 */
export const dataListRow = {
    minHeight: listRowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
} as const;

/**
 * The leading mark of a data list row — a token's logo, a transfer's arrow disc — as the
 * trades list draws it: one slot every row reserves, one disc inside it. The wallet's three
 * lists wear marks of one size, and their text starts on one line.
 */
export const dataListMark = { slot: 36, disc: 32 } as const;

/** The slot itself, the mark centred in it. */
export const dataListMarkSlot = {
    width: dataListMark.slot,
    height: dataListMark.slot,
    alignItems: 'center',
    justifyContent: 'center',
} as const;

/**
 * The slot of a list whose mark stands on the page inset (the wallet's three lists): as wide as
 * the disc, so the air from the mark to the text is the row's gap — the same as from the edge.
 */
export const dataListLeadingMarkSlot = { ...dataListMarkSlot, width: dataListMark.disc } as const;

/**
 * How far chrome text may follow the system font size.
 *
 * A person raising the system font wants the content larger — balances, names,
 * messages — not the furniture around it: badges, chips, glyphs inside fixed discs.
 * The platform draws the same line (tab titles do not grow), so chrome follows the
 * setting only this far. Content text never gets this cap.
 */
export const chromeMaxFontMultiplier = 1.2;

/** The one step a one-line label or title shrinks by before it is cut. */
export const labelMinimumFontScale = 0.8;

/** A one-line chrome label: capped, and shrinks a little rather than break or cut. */
export const chromeLabelProps = {
    maxFontSizeMultiplier: chromeMaxFontMultiplier,
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    minimumFontScale: labelMinimumFontScale,
} as const;

/** A figure beside its label shrinks this far before its unit would fold onto a second line. */
export const figureMinimumFontScale = 0.75;

/** A control stepped back while something runs: still in its place, plainly not answering. */
export const steppedBackOpacity = 0.4;

/** A figure in a fixed-width cell shrinks to fit instead of wrapping mid-number. */
export const figureFitProps = {
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    minimumFontScale: 0.6,
} as const;

/**
 * How much of a row its trailing value may take before it shrinks: a setting's current value,
 * an account's figures. The rest stays the name's.
 */
export const rowTrailingShare = { setting: '45%', figures: '60%' } as const;

/** How far a pressed control fades while the finger is on it. */
export const pressedOpacity = 0.7;

/** From this system font scale, blocks that sit side by side stack into one column. */
export const stackFontScale = 1.3;

/** Chart axis labels: caption-sized digits that follow the system font up to the chrome cap. */
export const chartAxisFontSize = (fontScale: number): number =>
    Math.round(10 * Math.min(fontScale, chromeMaxFontMultiplier));

/** The opening-value line on a chart: a hairline of short dashes, quieter than the data. */
export const chartBaseline = {
    width: 1,
    dash: [3, 4],
} as const;

/** How long a chart's line takes to turn into its next shape (range, unit, a new candle). */
export const chartMorphMs = 300;

/** How long a view pushed inside one sheet takes to slide in: the relay list, the route choice. */
export const sheetPushMs = 260;

/** How long a search folded into its loupe takes to unroll across its row, and to fold back. */
export const searchFoldMs = 240;

/** How often a scroll view reports its offset while it moves: once a frame. */
export const scrollEventThrottleMs = 16;

/**
 * The inset every side of the balance card keeps, in both modes.
 *
 * One number for the whole card: the figure, the reading under it, the buttons, and the
 * chart in the corner all start the same distance from the edge.
 */
export const heroCardInset = spacing.base;
/**
 * The hero card's round trailing control — the chart toggle. The account row above the
 * card centres its chevron on the same vertical, so the two read as one column.
 */
export const heroToggleSize = 36;

/**
 * The confirm slider's track: the one height every control that shares the keyboard
 * strip with it also wears — the amount-share chips, the dismiss key, the fault capsule.
 * Never shorter than the base, and at larger system font sizes tall enough for the
 * status label's line, so the strip's tenants grow together.
 */
export const SWIPE_TRACK_HEIGHT = componentSizes.touchTarget + 4;

export const swipeTrackHeight = (fontScale: number): number =>
    Math.max(
        SWIPE_TRACK_HEIGHT,
        Math.ceil(typography.fontSize.sm * typography.lineHeight.normal * fontScale) +
            spacing.sm * 2
    );

/** Uniform `hitSlop` for small icon buttons — use with `componentSizes.touchHitSlop`. */
export const touchHitSlopIconButton = {
    top: componentSizes.touchHitSlop,
    bottom: componentSizes.touchHitSlop,
    left: componentSizes.touchHitSlop,
    right: componentSizes.touchHitSlop,
} as const;

export const touchHitSlopWide = {
    top: componentSizes.touchHitSlopWide,
    bottom: componentSizes.touchHitSlopWide,
    left: componentSizes.touchHitSlopWide,
    right: componentSizes.touchHitSlopWide,
} as const;

export const borderRadius = {
    sm: 4,
    base: 8,
    md: 12,
    lg: 16,
    xl: 20,
    full: 9999,
};

/**
 * The glyph box of a single-line input. Onest's tall ascender reserve makes a bare
 * TextInput hang its glyphs low inside a taller frame, so the input takes exactly one
 * line's box — descenders included — and the surrounding row centres that box. Every
 * field shares the recipe.
 */
export const inputLineBox = (fontSize: number) =>
    ({
        fontSize,
        // The line height alone reserves the box — it follows the system font size,
        // where a fixed height would stay put and cut the scaled glyphs.
        lineHeight: Math.round(fontSize * 1.35),
        paddingVertical: 0,
    }) as const;

/**
 * The same line box carrying its own 44pt frame: symmetric padding makes the input a
 * full touch target with the glyphs centred by construction — for fields that are the
 * plate themselves rather than a bare row inside one. A field that must stand as tall as
 * something else (the account card an address becomes) names that height as its frame.
 */
export const inputCentered = (fontSize: number, frame: number = componentSizes.touchTarget) => {
    const line = Math.round(fontSize * 1.35);
    return {
        fontSize,
        lineHeight: line,
        paddingVertical: (frame - line) / 2,
    } as const;
};

/**
 * One horizontal page inset, everywhere: screenPadding is the only token deciding
 * the distance from either screen edge to page content, on tab roots, pushed screens
 * and bottom sheets. The owning frame applies it once; headings, flat rows, lists
 * and controls add no second inset. Surface interiors retain their own padding.
 * Full-bleed bands cancel and restore this same token around their content.
 * Corners share one rounded language regardless of the hosting screen.
 */
export const appLayout = {
    radius: {
        card: 24,
        sheet: 28,
        control: 16,
        pill: borderRadius.full,
    },
    /** The sole page gutter: 12pt, applied once by the screen or sheet frame. */
    screenPadding: spacing.md,
    sectionGap: spacing.lg,
    /**
     * From a title — a page's or a sheet's — to the box of the first block under it, and from
     * a block pinned under a title to the list below it. A page header's own bottom inset is
     * this gap, so a page adds nothing under it.
     */
    titleGap: spacing.sm,
} as const;

export type ModeLayout = typeof appLayout;

/**
 * The layout tokens. Prefer `useModeLayout()` in components; this exists for the
 * few places that read them outside a render.
 */
export function getModeLayout(): ModeLayout {
    return appLayout;
}

export const shadows = {
    sm: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 1,
    },
    card: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 6,
        elevation: 2,
    },
    base: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
        elevation: 2,
    },
    lg: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 8,
        elevation: 4,
    },
};

// Helper function to create consistent text styles
// Font weight is encoded in the fontFamily name — do NOT add fontWeight overrides.
export const textStyles = memoStyles((colors: ColorPalette) => ({
    h1: {
        fontFamily: typography.fontFamily.display,
        fontSize: typography.fontSize.xxxl,
        color: colors.text.primary,
        lineHeight: typography.fontSize.xxxl * typography.lineHeight.tight,
    },
    h2: {
        fontFamily: typography.fontFamily.display,
        fontSize: typography.fontSize.xxl,
        color: colors.text.primary,
        lineHeight: typography.fontSize.xxl * typography.lineHeight.tight,
    },
    h3: {
        fontFamily: typography.fontFamily.display,
        fontSize: typography.fontSize.xl,
        color: colors.text.primary,
        lineHeight: typography.fontSize.xl * typography.lineHeight.tight,
    },
    body: {
        fontFamily: typography.fontFamily.body,
        fontSize: typography.fontSize.base,
        color: colors.text.primary,
        lineHeight: typography.fontSize.base * typography.lineHeight.normal,
    },
    bodyLarge: {
        fontFamily: typography.fontFamily.body,
        fontSize: typography.fontSize.md,
        color: colors.text.primary,
        lineHeight: typography.fontSize.md * typography.lineHeight.normal,
    },
    /**
     * The name a list row leads with — an asset in the wallet, an account, a Settings row.
     * One face for every row a finger picks from a list, so two lists never disagree on
     * how their rows are named.
     */
    rowTitle: {
        fontFamily: typography.fontFamily.medium,
        fontSize: typography.fontSize.base,
        color: colors.text.primary,
    },
    caption: {
        fontFamily: typography.fontFamily.medium,
        fontSize: typography.fontSize.sm,
        color: colors.text.secondary,
        lineHeight: typography.fontSize.sm * typography.lineHeight.normal,
    },
    label: {
        fontFamily: typography.fontFamily.medium,
        fontSize: typography.fontSize.xs,
        color: colors.text.tertiary,
        lineHeight: typography.fontSize.xs * typography.lineHeight.normal,
    },
    /**
     * The one micro-title for a section written in caps — MARKET CAP, TOP TRADED,
     * table column heads. Screens take this rather than assembling their own from
     * label/caption, so every such title has one size, one color and one voice.
     */
    overline: {
        fontFamily: typography.fontFamily.semiBold,
        fontSize: typography.fontSize.sm,
        color: colors.text.primary,
        textTransform: 'uppercase' as const,
        lineHeight: typography.fontSize.sm * typography.lineHeight.normal,
    },
    /**
     * An ss58 address, a seed word, a hex secret — anything the user reads or compares character
     * by character, where a fixed width is the point rather than a style.
     */
    address: {
        fontFamily: typography.fontFamily.address,
        fontSize: typography.fontSize.sm,
        color: colors.text.primary,
        lineHeight: typography.fontSize.sm * typography.lineHeight.normal,
    },
}));

/**
 * The command species' dress — one source for every control that acts on a tap: the
 * swap's MAX and share chips, Savant's ready questions over its field, and the wallet's
 * action tiles (the fill only: a tile sets its own label under its icon). The accent's
 * strongest wash, with the label in full ink: accent text holds 4.5:1 only on the
 * lightest wash, so the fill carries the hue. Change it here and every command follows.
 */
export const commandDress = memoStyles((colors: ColorPalette) => ({
    fill: {
        backgroundColor: colors.accent.primary + alpha.strong,
    },
    label: {
        ...textStyles(colors).label,
        fontFamily: typography.fontFamily.semiBold,
        color: colors.text.primary,
    },
}));

/**
 * A headline figure — a balance, a price, an amount being typed. Every such figure shares
 * this face and these digits; only the size differs. Digits are equal-width so a ticking
 * number does not shift sideways, and the line runs left-to-right in every locale.
 * `FigureText` renders one with its unit; an input that cannot nest a unit spreads this.
 */
export function figureStyle(fontSize: number) {
    return {
        fontFamily: typography.fontFamily.semiBold,
        fontSize,
        fontVariant: ['tabular-nums'] as ['tabular-nums'],
        writingDirection: 'ltr' as const,
    };
}

/**
 * A figure under the headline one — a balance, a price, a fee. The UI face with equal-width
 * digits, so a column lines up and a ticking number holds still. `AmountText` draws one, so
 * that a τ or a subnet sign inside it keeps the face that has its glyph.
 */
export const amountFigures = {
    fontFamily: typography.fontFamily.amount,
    fontVariant: ['tabular-nums'] as ['tabular-nums'],
};

export type Theme = typeof darkColors;

export default darkColors;
