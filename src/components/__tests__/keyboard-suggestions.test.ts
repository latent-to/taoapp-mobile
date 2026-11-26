import * as fs from 'fs';
import * as path from 'path';

/**
 * The product's call: no QuickType strip anywhere. iOS keeps the suggestions bar
 * mounted — and, with autocorrect off, EMPTY — unless a field carries all three
 * silencing traits. AppTextInput spreads `noSuggestions` for every field it renders,
 * and `secret` is the one named exception — fields opting in keep the
 * iOS AutoFill strip. One source; a field re-spreading the traits by hand is drift
 * back toward per-screen keyboards, and this scan is what makes that a red test
 * instead of a screenshot from an annoyed founder.
 */
const SRC = path.join(__dirname, '..', '..');
const OWNER = path.join('components', 'ui', 'AppTextInput.tsx');

jest.mock('react-native', () => ({ TextInput: 'TextInput' }));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ themeMode: 'dark' }) }));
const { AppTextInput } = require('../ui/AppTextInput') as typeof import('../ui/AppTextInput');

const listTsx = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : listTsx(full);
        return entry.name.endsWith('.tsx') ? [full] : [];
    });

describe('AppTextInput silences the QuickType strip for everyone', () => {
    it('silences every field it renders, and leaves a secret one its AutoFill strip', () => {
        const field = (props: Record<string, unknown>) => {
            const drawn = (AppTextInput as any).render(props, null);
            expect(drawn.type).toBe('TextInput');
            return drawn.props;
        };
        expect(field({ value: 'a' })).toMatchObject({
            autoCorrect: false,
            spellCheck: false,
            textContentType: 'none',
            keyboardAppearance: 'dark',
        });
        const secret = field({ value: 'a', secret: true });
        expect(secret).toMatchObject({ autoCorrect: false, spellCheck: false });
        // The content type is left unset, so iOS may still offer AutoFill.
        expect(secret.textContentType).toBeUndefined();
        expect(secret.secret).toBeUndefined();
        // The keyboard follows the theme whatever a caller asks for.
        expect(field({ keyboardAppearance: 'light' } as never).keyboardAppearance).toBe('dark');
    });

    it('no field spreads the silencing traits by hand', () => {
        const offenders: string[] = [];
        for (const file of listTsx(SRC)) {
            if (file.endsWith(OWNER) || file.endsWith('KeyboardDoneBar.tsx')) continue;
            const source = fs.readFileSync(file, 'utf8');
            for (const marker of ['{...noSuggestions}', '{...secretKeyboard}']) {
                if (source.includes(marker)) {
                    offenders.push(`${path.relative(SRC, file)}: ${marker}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});
