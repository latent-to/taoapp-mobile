import * as fs from 'fs';
import * as path from 'path';

/**
 * An input that strips its own padding has to say how tall its line is.
 *
 * React Native gives a single-line `TextInput` the height its font reports, and the faces
 * this app uses stand taller than the number they are set at. With the field's own padding
 * left in place the slack hides that; with `padding: 0` there is no slack, the box closes
 * to the reported line and whatever hangs below the baseline is cut off. A field with no
 * background of its own shows no visible edge to be clipped against, so the cut goes unnoticed.
 *
 * So the rule is narrow and mechanical: a style that both feeds a `TextInput` and sets
 * `padding: 0` must reserve a height — a fixed one, a line height, or a floor tall enough to
 * hold the line. Fields that keep their padding are not the subject.
 */
const srcRoot = path.join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === '__mocks__'
                ? []
                : sourceFiles(full);
        }
        return entry.name.endsWith('.tsx') ? [full] : [];
    });
}

/** The style names a file actually hands to a `TextInput` (raw or via AppTextInput). */
function inputStyleNames(source: string): string[] {
    return [
        ...source.matchAll(/<(?:App)?TextInput\b[\s\S]{0,800}?style=\{[\w()., ]*?\.(\w+)\}/g),
    ].map(match => match[1]);
}

function styleBlock(source: string, name: string): string | null {
    return new RegExp(`\\n\\s{4,}${name}: \\{([\\s\\S]*?)\\n\\s{4,}\\},`).exec(source)?.[1] ?? null;
}

describe('text input line height', () => {
    it('reserves a line wherever an input strips its own padding', () => {
        const offenders: string[] = [];

        for (const file of sourceFiles(srcRoot)) {
            const source = fs.readFileSync(file, 'utf8');
            if (!/<(?:App)?TextInput\b/.test(source)) continue;

            for (const name of new Set(inputStyleNames(source))) {
                const block = styleBlock(source, name);
                if (block === null) continue;
                if (!/padding:\s*0/.test(block)) continue;
                if (/\bheight:/.test(block) || /lineHeight:/.test(block)) continue;
                if (/minHeight:/.test(block)) continue;
                offenders.push(`${path.relative(srcRoot, file)}: ${name}`);
            }
        }

        expect(offenders).toEqual([]);
    });

    it('finds the inputs, so this cannot pass by looking at nothing', () => {
        const withInputs = sourceFiles(srcRoot).filter(file =>
            /<(?:App)?TextInput\b/.test(fs.readFileSync(file, 'utf8'))
        );
        expect(withInputs.length).toBeGreaterThan(15);
    });
});
