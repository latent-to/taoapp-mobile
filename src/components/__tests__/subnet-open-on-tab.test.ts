import * as fs from 'fs';
import * as path from 'path';

/**
 * Only the savant command ("show validators of SN 64") opens the subnet page on a named tab;
 * every other door opens it on its chart. What the page does with a named tab, and what the
 * bar asks for, are drawn in subnet-detail-stale-answers and ask-savant-bar.
 */
const SRC = path.join(__dirname, '..', '..');
const sources = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });

describe('a subnet page opened on a named tab', () => {
    it('is asked for only by the savant command; every other door opens the chart', () => {
        const naming = sources(SRC)
            .filter(file => fs.readFileSync(file, 'utf8').includes('initialTab'))
            .map(file => path.relative(SRC, file))
            .sort();
        expect(naming).toEqual([
            // The one door that names a tab.
            'components/AskSavantBar.tsx',
            // The page that reads it.
            'components/SubnetDetailPage.tsx',
            // The route's params.
            'navigation/RootNavigator.tsx',
        ]);
    });
});
