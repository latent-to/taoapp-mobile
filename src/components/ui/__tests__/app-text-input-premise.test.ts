import fs from 'fs';
import path from 'path';

/**
 * The keyboard is dressed by the theme in exactly one place: AppTextInput, which reads
 * `keyboardAppearance` from the current theme and forbids callers from setting it.
 * A raw <TextInput> anywhere else can summon a light keyboard under the dark theme on
 * one screen while every other screen got it right — the drift this premise guards.
 * Type references (`useRef<TextInput>`) stay legal; only rendering one raw is not.
 */
const SRC = path.join(__dirname, '..', '..', '..');
const OWNER = path.join('components', 'ui', 'AppTextInput.tsx');

/** A JSX opening tag, as opposed to a generic type argument like `useRef<TextInput>`. */
const RAW_TEXT_INPUT_JSX = /(?:^|[\s({>])<TextInput\b/;

function walk(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' ? [] : walk(full);
        }
        return full.endsWith('.tsx') ? [full] : [];
    });
}

test('only AppTextInput renders the raw TextInput', () => {
    const offenders = walk(SRC)
        .filter(file => !file.endsWith(OWNER))
        .filter(file =>
            fs
                .readFileSync(file, 'utf8')
                .split('\n')
                .some(line => RAW_TEXT_INPUT_JSX.test(line))
        )
        .map(file => path.relative(SRC, file));
    expect(offenders).toEqual([]);
});
