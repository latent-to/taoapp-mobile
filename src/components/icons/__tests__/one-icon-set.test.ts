/**
 * Every icon in the app is drawn by `Icon` from `src/icons`, by meaning and at a role's size
 * (2026-10-28). No icon font is loaded, no glyph component of its own draws beside it, and
 * no place picks a size in points.
 */
import fs from 'fs';
import path from 'path';
import { ICONS } from '@/src/icons';

const SRC = path.join(__dirname, '../../..');

const sources = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });

const files = sources(SRC).map(file => ({
    file: path.relative(SRC, file),
    text: fs.readFileSync(file, 'utf8'),
}));

describe('one icon set', () => {
    it('loads no icon font', () => {
        expect(
            files.filter(({ text }) => text.includes('@expo/vector-icons')).map(({ file }) => file)
        ).toEqual([]);
        // Nor ships one: the package left the app with its last import.
        const manifest = JSON.parse(fs.readFileSync(path.join(SRC, '../package.json'), 'utf8'));
        expect(
            Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
        ).not.toContain('@expo/vector-icons');
    });

    it('keeps no glyph component of its own beside the set', () => {
        const retired = [
            'FeatherLine',
            'QrCodeIcon',
            'LedgerIcon',
            'SavantIcon',
            'ShieldCheckIcon',
            'SubnetsIcon',
            'SwapIcon',
        ];
        expect(
            files
                .filter(({ text }) => retired.some(name => new RegExp(`\\b${name}\\b`).test(text)))
                .map(({ file }) => file)
        ).toEqual([]);
    });

    it('sizes every icon by its role, never in points', () => {
        const sized = files.flatMap(({ file, text }) =>
            [...text.matchAll(/<Icon\b[^>]*?\/>/gs)]
                .filter(([tag]) => /\bsize=/.test(tag))
                .map(([tag]) => `${file}: ${tag}`)
        );
        expect(sized).toEqual([]);
    });

    it('names every literal icon from the set', () => {
        const unknown = files.flatMap(({ file, text }) =>
            [...text.matchAll(/<Icon\b[^>]*?\bname="([^"]+)"/gs)]
                .map(([, name]) => name)
                .filter(name => !(name in ICONS))
                .map(name => `${file}: ${name}`)
        );
        expect(unknown).toEqual([]);
    });
});
