/**
 * The typeface is decided in one place.
 *
 * `theme/index.tsx` names the faces, exposes roles, and nothing else may name a font at all, so
 * changing the typeface is one edit rather than a hunt through every screen. These tests fail the
 * moment that stops being true.
 */
import * as fs from 'fs';
import * as path from 'path';
import { fontFaces, typography } from '@/src/theme';

const repositoryRoot = path.join(__dirname, '..', '..', '..');
const themeFile = path.join('src', 'theme', 'index.tsx');

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });

const relative = (file: string) => path.relative(repositoryRoot, file);

describe('font sources', () => {
    it('names a font file only in the theme', () => {
        // A font family in React Native is a string like `Onest_500Medium`. Anywhere but the
        // theme, such a string is a second source of truth waiting to drift.
        const familyLiteral = /['"][A-Za-z]+_\d{3}[A-Za-z]+['"]/;

        const offenders = sourceFiles(path.join(repositoryRoot, 'src'))
            .filter(file => relative(file) !== themeFile)
            .filter(file => familyLiteral.test(fs.readFileSync(file, 'utf8')))
            .map(relative);

        expect(offenders).toEqual([]);
    });

    // That App loads exactly the faces the roles resolve to, and that a font error never
    // holds the splash, is driven through the real App in app-root.test.ts.

    it('offers roles rather than typefaces', () => {
        // A role says what the text is for. A name like `mono` says which typeface it is, which
        // couples every screen to the face and makes the interface impossible to reset.
        expect(Object.keys(typography.fontFamily).sort()).toEqual([
            'address',
            'amount',
            'body',
            'display',
            'medium',
            'semiBold',
            'symbol',
        ]);
    });

    it('keeps the interface off the monospace face', () => {
        // Monospace is for addresses and seed words, and for the Greek the UI face lacks —
        // not for reading, and not for figures: tabular digits line those up.
        const { address, symbol, ...ui } = typography.fontFamily;
        const monoFaces = Object.values(fontFaces.mono) as string[];

        for (const face of Object.values(ui)) expect(monoFaces).not.toContain(face);
        expect(monoFaces).toContain(address);
        expect(monoFaces).toContain(symbol);
    });
});
