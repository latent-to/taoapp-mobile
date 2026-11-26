import * as fs from 'fs';
import * as path from 'path';
import { helpTopics } from '@/src/lib/help-topics';

const srcRoot = path.join(__dirname, '..', '..');

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return entry.name.endsWith('.tsx') || entry.name.endsWith('.ts') ? [full] : [];
    });

describe('help hint wiring', () => {
    it('opens every hint on a topic that exists', () => {
        const used = sourceFiles(srcRoot).flatMap(file =>
            [...fs.readFileSync(file, 'utf8').matchAll(/<HelpHint\s+topic="([^"]+)"/g)].map(
                match => match[1]
            )
        );

        expect(used.length).toBeGreaterThan(0);
        for (const topic of used) expect(Object.keys(helpTopics)).toContain(topic);
    });
});

describe('addresses', () => {
    it('shortens addresses through the shared helper', () => {
        // ReceiveModal is the deliberate exception: an address someone is about to be given is
        // shown in full, with its ends emphasised.
        const allowed = ['ReceiveModal.tsx', 'address-format.ts'];
        const offenders = sourceFiles(srcRoot)
            .filter(file => !allowed.some(name => file.endsWith(name)))
            .filter(file => /\b(address|addr)\.slice\(/.test(fs.readFileSync(file, 'utf8')));

        expect(offenders).toEqual([]);
    });
});
