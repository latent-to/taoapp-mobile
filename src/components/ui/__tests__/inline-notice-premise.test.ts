import fs from 'fs';
import path from 'path';

/**
 * A notice's leading icon already carries its tone. A HelpHint passed as `trailing`
 * draws a second, identical (!) beside it on every money topic — the stutter that
 * kept coming back until the notice took the hint over: `helpTopic` renders it as
 * the question glyph, one status mark per notice. Trailing stays for everything
 * that is not a hint.
 */
const SRC = path.join(__dirname, '..', '..', '..');

function walk(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' ? [] : walk(full);
        }
        return full.endsWith('.tsx') ? [full] : [];
    });
}

/** Each `<InlineNotice …>` opening tag, its props read to the `>` outside every `{…}`. */
function noticeTags(source: string): string[] {
    const tags: string[] = [];
    for (
        let at = source.indexOf('<InlineNotice');
        at >= 0;
        at = source.indexOf('<InlineNotice', at + 1)
    ) {
        let depth = 0;
        let end = at + 1;
        for (; end < source.length; end++) {
            const char = source[end];
            if (char === '{') depth++;
            else if (char === '}') depth--;
            else if (char === '>' && depth === 0) break;
        }
        tags.push(source.slice(at, end + 1));
    }
    return tags;
}

const smugglesHint = (source: string) =>
    noticeTags(source).some(tag => /trailing=\{[\s\S]*<HelpHint/.test(tag));

test('the scan reads a notice’s own props, and only a notice’s', () => {
    expect(
        smugglesHint('<InlineNotice tone="warning" text={a} trailing={<HelpHint topic="x" />} />')
    ).toBe(true);
    // A row's (!) beside an option it cannot offer is not a notice's second mark.
    expect(smugglesHint('<AccountListRow trailing={<HelpHint topic="x" />} />')).toBe(false);
    expect(
        smugglesHint(
            '<InlineNotice icon={<Icon />} text={a} />\n<Row trailing={<HelpHint topic="x" />} />'
        )
    ).toBe(false);
});

test('no notice smuggles a HelpHint through trailing', () => {
    const offenders = walk(SRC)
        .filter(file => smugglesHint(fs.readFileSync(file, 'utf8')))
        .map(file => path.relative(SRC, file));
    expect(offenders).toEqual([]);
});
