import fs from 'fs';
import path from 'path';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { appLayout, colorPalettes, getModeLayout, ThemeProvider } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
let mockStoredTheme: unknown = null;
let mockSystemScheme: 'dark' | 'light' = 'dark';
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({ useColorScheme: () => mockSystemScheme }));
jest.mock('@/src/lib/storage', () => ({
    getData: async (key: string) =>
        key === jest.requireActual('@/src/lib/theme-preference').THEME_STORAGE_KEY
            ? mockStoredTheme
            : null,
    storeData: async () => undefined,
    removeData: async () => undefined,
}));

/**
 * The style cache works because every factory is called with one of the theme's own
 * constants: two palettes and two layouts, handed out by `useTheme` and `useModeLayout`.
 *
 * Pass a freshly built object instead — a spread, an inline literal, a palette with one
 * colour overridden — and the cache silently stops caching. Nothing breaks, nothing warns,
 * the sheet is just rebuilt on every render again. That is why this is pinned in source
 * rather than left to a comment.
 */
const SRC = path.join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === '__mocks__'
                ? []
                : sourceFiles(full);
        }
        return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [full] : [];
    });
}

const files = sourceFiles(SRC);

describe('what the style cache rests on', () => {
    it('finds the factories, so this test cannot pass by looking at nothing', () => {
        const wrapped = files.filter(file => fs.readFileSync(file, 'utf8').includes('memoStyles'));
        expect(wrapped.length).toBeGreaterThan(80);
    });

    it('never builds a palette or a layout at a call site', () => {
        // `styles({ ...colors, accent }, layout)` compiles, renders correctly, and quietly
        // defeats the cache for the whole screen.
        const offenders: string[] = [];
        for (const file of files) {
            const source = fs.readFileSync(file, 'utf8');
            const calls = source.match(
                /\b(?:styles|textStyles|shellStyles|settingsSectionStyles|createMarkdownStyles|createChatTextStyles|liteStyles|localStyles|sampleStyles|centeredStyles|headerActionStyles|pageOptionStyles|receiveStyles)\(\s*[{[]/g
            );
            if (calls) offenders.push(`${path.relative(SRC, file)}: ${calls.join(', ')}`);
        }
        expect(offenders).toEqual([]);
    });

    it('routes every palette-taking factory through the cache', () => {
        // The cache is only worth having if the next screen someone writes gets it too.
        // A factory declared plainly still compiles and still renders; it just quietly
        // rebuilds its sheet on every render, and nobody would notice for months.
        const escaped: string[] = [];
        let found = 0;
        for (const file of files) {
            if (file.endsWith(path.join('theme', 'styles-cache.ts'))) continue;
            const source = fs.readFileSync(file, 'utf8');
            // Two spellings of a factory: an assignment (wrapped or bare arrow — the
            // `\s*` after the wrapper survives Prettier breaking the line there), and
            // a plain `function` declaration that immediately builds a sheet. Both
            // compile, both render; only the wrapped assignment gets the cache.
            for (const match of source.matchAll(
                /=\s*(memoStyles\(|memoStylesByValue\()?\s*\(\s*\w+:\s*ColorPalette|function\s+\w+\(\s*\w+:\s*ColorPalette[^)]*\)[^{;]*\{\s*return\s+StyleSheet\.create/g
            )) {
                found += 1;
                if (!match[1]) escaped.push(`${path.relative(SRC, file)}: ${match[0].trim()}`);
            }
        }
        expect(escaped).toEqual([]);
        expect(found).toBeGreaterThan(90);
    });

    it('hands every consumer the module palette itself, render after render', async () => {
        // A palette copied or derived inside the provider is a new object on every render,
        // and the cache degrades to no cache at all.
        for (const [stored, palette] of [
            ['dark', colorPalettes.dark],
            ['light', colorPalettes.light],
        ] as const) {
            mockStoredTheme = stored;
            mockHarness = new ReactHookHarness();
            mockHarness.render(() => ThemeProvider({ children: null }));
            await mockHarness.flush();
            expect(mockHarness.output.props.value.colors).toBe(palette);
            mockHarness.render();
            expect(mockHarness.output.props.value.colors).toBe(palette);
            mockHarness.unmount();
        }
    });

    it('follows the system scheme with the same two palettes', async () => {
        mockStoredTheme = 'system';
        mockSystemScheme = 'light';
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => ThemeProvider({ children: null }));
        await mockHarness.flush();
        expect(mockHarness.output.props.value.colors).toBe(colorPalettes.light);
        mockSystemScheme = 'dark';
        mockHarness.render();
        expect(mockHarness.output.props.value.colors).toBe(colorPalettes.dark);
        mockHarness.unmount();
    });

    it('hands every component the one layout object', () => {
        expect(getModeLayout()).toBe(appLayout);
        expect(getModeLayout()).toBe(getModeLayout());
        expect(useModeLayout()).toBe(appLayout);
    });
});
