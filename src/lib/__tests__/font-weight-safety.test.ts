/**
 * A weight is a face, never a `fontWeight`.
 *
 * Every face the app draws is loaded under its own name (`Onest_600SemiBold`), and a
 * `fontWeight` beside such a name does nothing the author meant. On iOS the name pins the
 * exact file and the weight is ignored; on Android any weight from 700 up has no registered
 * file to resolve to and falls through to the system bold — a different typeface, not a
 * heavier Onest.
 *
 * Emphasis is chosen by naming the face (`typography.fontFamily.semiBold`). The one place a
 * weight still means something is text drawn in the system font on purpose.
 */
import * as fs from 'fs';
import * as path from 'path';

const repositoryRoot = path.join(__dirname, '..', '..', '..');

/**
 * Files allowed to set a weight, and why. Each entry is text in the system face, where the
 * weight is real. Do not add an entry for text in an app face — name the face instead.
 */
const systemFaceWeights: Record<string, number> = {
    // The currency glyph: only the system face carries a light Greek tau (see the style).
    'src/components/ui/HeaderIconButton.tsx': 1,
};

function sourceFiles(directory: string): string[] {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

describe('font weight', () => {
    const weights = [
        ...sourceFiles(path.join(repositoryRoot, 'src')),
        path.join(repositoryRoot, 'App.tsx'),
    ]
        .map(file => ({
            file: path.relative(repositoryRoot, file).split(path.sep).join('/'),
            // Any spelling in code — `fontWeight: x`, `{ fontWeight }`, `['fontWeight']` —
            // with comments stripped, so explaining the rule is not breaking it.
            count: (
                fs
                    .readFileSync(file, 'utf8')
                    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
                    .match(/\bfontWeight\b/g) ?? []
            ).length,
        }))
        .filter(entry => entry.count > 0);

    it('is set only on text drawn in the system face', () => {
        const counts = Object.fromEntries(weights.map(entry => [entry.file, entry.count]));
        expect(counts).toEqual(systemFaceWeights);
    });
});
