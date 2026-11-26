/**
 * Source-pinned hygiene for the PIN and biometric-token modules.
 *
 * 1. No AsyncStorage: a PIN hash or attempt counter in a plain, backup-able
 *    store would hand an offline 10^6 search to anyone holding the backup.
 * 2. No console / captureError: production Sentry attaches console output to
 *    events, so a logged record or counter leaves the device.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const read = (name: string) => readFileSync(join(__dirname, '..', name), 'utf8');

/** The comments may *explain* the rule by name; only code may not break it. */
const stripComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const GUARDED_MODULES = ['app-lock-pin.ts', 'app-lock-biometric.ts'];

describe.each(GUARDED_MODULES)('%s', name => {
    const source = stripComments(read(name));

    it('never touches AsyncStorage or the secure-storage fallback', () => {
        expect(source).not.toMatch(/async-storage/i);
        expect(source).not.toMatch(/from '\.\/secure-storage'/);
    });

    it('never logs and never reports to Sentry', () => {
        expect(source).not.toMatch(/console\./);
        expect(source).not.toMatch(/captureError|Sentry/);
    });
});
