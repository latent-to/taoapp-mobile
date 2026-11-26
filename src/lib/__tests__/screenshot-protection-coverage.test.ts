/**
 * The Screenshot protection help names the screens it covers. These pins keep the list true:
 * a screen that starts or stops guarding a secret has to change the help with it.
 */
import * as fs from 'fs';
import * as path from 'path';
import { helpTopic } from '@/src/lib/help-topics';

const root = path.join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

const callers = (call: string) =>
    sourceFiles(root)
        .filter(file => !file.endsWith('lib/screenshot-protection.ts'))
        .filter(file => fs.readFileSync(file, 'utf8').includes(call))
        .map(file => path.relative(root, file))
        .sort();

const helpText = helpTopic('screenshot-protection')
    .body.flatMap(block => (typeof block === 'string' ? [block] : block.list))
    .join('\n');

describe('screenshot protection coverage', () => {
    it('follows the switch on exactly the screens its help lists', () => {
        expect(callers('useScreenshotProtection()')).toEqual([
            'screens/RevealSecretScreen.tsx',
            'screens/onboarding/CreateAccountScreen.tsx',
            'screens/onboarding/ImportAccountScreen.tsx',
        ]);
        // Each by the title the screen shows.
        for (const [file, title] of [
            ['screens/onboarding/CreateAccountScreen.tsx', 'New account'],
            ['screens/onboarding/ImportAccountScreen.tsx', 'Import existing'],
            ['screens/RevealSecretScreen.tsx', 'Show seed phrase'],
            ['screens/RevealSecretScreen.tsx', 'Show secret key'],
        ]) {
            const source = fs.readFileSync(path.join(root, file), 'utf8');
            expect(source.includes(`'${title}'`) || source.includes(`"${title}"`)).toBe(true);
            expect(helpText).toContain(title);
        }
    });

    it('always protects the PIN and the transfer code, as its help says', () => {
        expect(callers('useAlwaysOnScreenshotProtection(')).toEqual([
            'components/AppLockBoundary.tsx',
            'components/FreshAuthOverlay.tsx',
            'components/PinCeremony.tsx',
            'components/TransferCodeField.tsx',
        ]);
        expect(helpText).toContain('Your PIN, wherever you type it');
        expect(helpText).toContain('the code from the TAOApp extension');
    });
});
