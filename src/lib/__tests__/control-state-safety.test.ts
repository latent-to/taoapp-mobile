import * as fs from 'fs';
import * as path from 'path';

/**
 * Disabled is never transparency, and buy/sell fills live in one place.
 *
 * A control dimmed with opacity reads as a broken app: a watch-only account sees its
 * main actions as ghosts with no word of why. The rules:
 *
 * - Form-invalid controls mute with surface (`background.tertiary` + `text.tertiary`),
 *   keeping their shape — owned by `AppButton` for text CTAs, by each shaped control
 *   for the rest. Opacity is banned for disabling.
 * - A missing capability never disables an entry point at all; the destination states
 *   the reason (`InlineNotice`) and offers the nearest action.
 * - The buy/sell fills — solid on light, status tint on dark — are decided once, in
 *   `AppButton`. A screen painting its own `action.buy` makes a Buy button unlike the rest.
 *
 * The exceptions array is the migration ledger: every entry is a file allowed to dim
 * with opacity. It may only shrink; an entry that does not match fails the test, so a
 * stale entry cannot leave a hole for regressions to hide in.
 */
const srcRoot = path.join(__dirname, '..', '..');

/**
 * Empty and staying empty: any file that dims a disabled control with opacity lands
 * here as a failure, not an entry.
 */
const OPACITY_DISABLED_EXCEPTIONS: string[] = [];

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === '__mocks__'
                ? []
                : sourceFiles(full);
        }
        // .ts as well: a styles module needs no JSX to dim a control.
        return entry.name.endsWith('.tsx') || entry.name.endsWith('.ts') ? [full] : [];
    });
}

/**
 * Style blocks named like a disabled state — `actionButtonDisabled`, `unavailableAction`.
 * Both spellings exist in the codebase, so both are matched. The block body is walked to
 * its MATCHING brace: a `[^}]*` regex stops at the first nested object (`transform`,
 * `shadowOffset`) and misses an opacity after one.
 */
function disabledBlocksWithOpacity(source: string): boolean {
    for (const match of source.matchAll(/\w*(?:[Dd]isabled|[Uu]navailable)\w*:\s*\{/g)) {
        let depth = 1;
        let index = match.index + match[0].length;
        while (index < source.length && depth > 0) {
            const char = source[index];
            if (char === '{') depth += 1;
            else if (char === '}') depth -= 1;
            index += 1;
        }
        if (/opacity:/.test(source.slice(match.index + match[0].length, index))) return true;
    }
    // The inline spelling of the same regression: `opacity: disabled ? 0.4 : 1` in a
    // style prop never forms a named block, but dims a control all the same.
    return /opacity:\s*[^,}\n]*(?:[Dd]isabled|[Uu]navailable)/.test(source);
}

describe('disabled controls', () => {
    it('never dim with opacity outside the migration ledger', () => {
        const offenders: string[] = [];
        const matchedExceptions = new Set<string>();

        for (const file of sourceFiles(srcRoot)) {
            const source = fs.readFileSync(file, 'utf8');
            if (!disabledBlocksWithOpacity(source)) continue;

            const relative = path.relative(srcRoot, file);
            if (OPACITY_DISABLED_EXCEPTIONS.includes(relative)) {
                matchedExceptions.add(relative);
            } else {
                offenders.push(relative);
            }
        }

        expect(offenders).toEqual([]);
        // A migrated file must also leave the ledger — a stale entry is a hole.
        const stale = OPACITY_DISABLED_EXCEPTIONS.filter(entry => !matchedExceptions.has(entry));
        expect(stale).toEqual([]);
    });
});

describe('buy and sell fills', () => {
    it('are painted only by AppButton', () => {
        const offenders: string[] = [];
        for (const file of sourceFiles(srcRoot)) {
            const relative = path.relative(srcRoot, file);
            if (relative === 'components/ui/AppButton.tsx') continue;
            const source = fs.readFileSync(file, 'utf8');
            if (/colors\.action\.(buy|sell)/.test(source)) offenders.push(relative);
        }
        expect(offenders).toEqual([]);
    });
});
