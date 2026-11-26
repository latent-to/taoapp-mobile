import fs from 'fs';
import path from 'path';

/**
 * One radius language — AGENTS.md, "App radii". Every corner comes from the app layout,
 * through `useModeLayout()`; a hardcoded one is a shape that stops following the system
 * the moment the system moves, and the mistake is invisible until the two are seen side
 * by side.
 *
 * A corner can be fixed two ways, so both are scanned: the raw token and a bare number.
 * Each exemption below is a shape that genuinely is not a corner, and says why.
 */
const SRC = path.join(__dirname, '..', '..');

/** `path:styleKey` for corners that are deliberately fixed, with the reason. */
const DELIBERATE_TOKEN = new Map<string, string>([
    ['components/savant/chatStyles.ts:code_inline', 'code is content, in either mode'],
    ['components/savant/chatStyles.ts:code_block', 'code is content, in either mode'],
    ['components/savant/chatStyles.ts:fence', 'code is content, in either mode'],
]);

/** Circles and slider geometry: a round thing is round in either mode. */
const DELIBERATE_NUMBER = new Map<string, string>([
    ['components/SubnetLogo.tsx:circular', 'a logo is a circle'],
]);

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

/** Names every fixed corner as `path:styleKey`, using the style block it sits in. */
function fixedCorners(pattern: RegExp): string[] {
    return sourceFiles(SRC).flatMap(file => {
        const lines = fs.readFileSync(file, 'utf8').split('\n');
        const relative = path.relative(SRC, file);
        return lines.flatMap((line, index) => {
            if (!pattern.test(line)) return [];
            let key = 'unknown';
            for (let back = index; back >= 0; back -= 1) {
                const block = /^\s*(\w+): \{/.exec(lines[back]);
                if (block) {
                    key = block[1];
                    break;
                }
            }
            return [`${relative}:${key}`];
        });
    });
}

describe('corners come from the app layout', () => {
    it('sees the whole tree, so it cannot pass by looking at nothing', () => {
        expect(sourceFiles(SRC).length).toBeGreaterThan(200);
    });

    it('spends a raw radius token only where one is meant', () => {
        // `full` is exempt everywhere: a circle is a circle in either mode.
        const found = fixedCorners(/borderRadius: borderRadius\.(?!full)\w+/);
        expect(found.sort()).toEqual([...DELIBERATE_TOKEN.keys()].sort());
    });

    it('writes a bare radius only for shapes that are not corners', () => {
        expect(fixedCorners(/borderRadius: \d/).sort()).toEqual(
            [...DELIBERATE_NUMBER.keys()].sort()
        );
    });

    it('leaves no shape named after a mode the app no longer has', () => {
        const offenders = sourceFiles(SRC)
            .map(file => path.relative(SRC, file))
            .filter(relative =>
                /\b(liteLayout|proLayout)\b/.test(fs.readFileSync(path.join(SRC, relative), 'utf8'))
            );
        expect(offenders).toEqual([]);
    });
});
