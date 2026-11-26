/**
 * The window is read in one place (`useWindowLayout`).
 *
 * A foldable changes the window's size while the app runs: a size read once at import, in a
 * `useState` seed or straight from `Dimensions` stays at the other screen's size. Everything
 * asks `useWindowLayout()` (src/hooks/useWindowLayout.ts) or `useFontScale()`, which follow the
 * window live and decide its layout in one pure function. A direct read anywhere else fails
 * here, naming the file.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.join(__dirname, '..', '..');

function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join('/');

/** Comments say what a file does; only code reads the window. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const READ = /\bDimensions\s*\.\s*get\s*\(|\buseWindowDimensions\s*\(/g;

/**
 * The few that read the window themselves, each with its reason. A count, so a second read
 * added beside an allowed one still fails.
 */
const WINDOW_READERS: Record<string, { count: number; reason: string }> = {
    'hooks/useWindowLayout.ts': { count: 2, reason: 'the one reader: layout and the lock' },
    'hooks/useFontScale.ts': { count: 1, reason: 'the font scale, apart from the layout' },
    'components/savant/SavantGlow.tsx': {
        count: 2,
        reason: 'a full-screen glow drawn edge to edge of the window',
    },
    'components/LaunchReveal.tsx': { count: 1, reason: 'the launch reveal covers the window' },
    'components/welcome/LaunchNetwork.tsx': {
        count: 1,
        reason: 'the launch network drawing spans the window',
    },
    'components/ui/ScreenGround.tsx': {
        count: 1,
        reason: "the ground's wash is sized to the window's height",
    },
    'hooks/useDisplayCornerRadius.ts': {
        count: 1,
        reason: 'asks the display for its corner radius, keyed by its size',
    },
};

describe('the window is read in one place', () => {
    const reads = sources(SRC).flatMap(file => {
        const found = code(fs.readFileSync(file, 'utf8')).match(READ)?.length ?? 0;
        return found > 0 ? [{ file: relative(file), found }] : [];
    });

    it('reads nowhere but the window layout hook and the listed drawings', () => {
        const unexpected = reads
            .filter(({ file, found }) => WINDOW_READERS[file]?.count !== found)
            .map(({ file, found }) => `${file}: ${found}`);
        expect(unexpected).toEqual([]);
    });

    it('lists no reader that no longer reads', () => {
        const readers = new Set(reads.map(({ file }) => file));
        expect(Object.keys(WINDOW_READERS).filter(file => !readers.has(file))).toEqual([]);
    });
});

/**
 * The column's sides are spread by the frames that draw a page, a band or the tab bar — a
 * spread the gutter guardrail (screen-layout-safety) cannot see. So the frames allowed to take
 * them are listed here; a screen that adds a column of its own fails, naming the file.
 */
const SIDE_TAKERS = new Set([
    'components/ScreenWrapper.tsx',
    'components/ui/PinnedHeaderBand.tsx',
    'components/AskSavantBar.tsx',
    'components/savant/savant-dock-state.ts',
    'components/AppLockBoundary.tsx',
    'components/FreshAuthOverlay.tsx',
    'navigation/WalletSetupNavigator.tsx',
    'screens/WelcomeScreen.tsx',
    'components/Toast.tsx',
    'components/ui/HelpPanel.tsx',
    'components/ui/TwoPane.tsx',
]);

describe('the column sides are taken by the frames only', () => {
    const takers = sources(SRC)
        .filter(file =>
            /import\s*\{[^}]*\b(?:pageSides|bandSides|columnSides|clearOfSideInsets)\b[^}]*\}\s*from\s*'@\/src\/theme\/window-layout'/.test(
                fs.readFileSync(file, 'utf8')
            )
        )
        .map(relative);

    it('lets no other file spread them', () => {
        expect(takers.filter(file => !SIDE_TAKERS.has(file))).toEqual([]);
    });

    it('lists no frame that no longer takes them', () => {
        expect([...SIDE_TAKERS].filter(file => !takers.includes(file))).toEqual([]);
    });
});
