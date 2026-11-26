import fs from 'fs';
import path from 'path';

/**
 * Translucency comes from the theme's named `alpha` steps, never from a raw hex pair
 * glued onto a palette color. A literal '20' says nothing and matches no step.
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
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

describe('alpha suffixes', () => {
    it('appends only named alpha steps to palette colors, never raw hex', () => {
        const offenders = sourceFiles(SRC).filter(file => {
            const source = fs.readFileSync(file, 'utf8');
            return /\b(?:colors|base)\.[\w.]+ \+ '[0-9a-fA-F]{2}'/.test(source);
        });
        expect(offenders.map(file => path.relative(SRC, file))).toEqual([]);
    });

    it('finds the tints, so this cannot pass by looking at nothing', () => {
        const withAlpha = sourceFiles(SRC).filter(file =>
            /\+ alpha\.\w+/.test(fs.readFileSync(file, 'utf8'))
        );
        expect(withAlpha.length).toBeGreaterThanOrEqual(10);
    });
});
