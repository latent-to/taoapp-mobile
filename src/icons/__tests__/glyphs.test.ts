import { ICONS, iconDashUnits, iconStrokeUnits, type IconGlyph, type IconNode } from '@/src/icons';
import { FEATHER, TABLER, TABLER_FILLED } from '@/src/icons/contours';

const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/;

function* walk(nodes: readonly IconNode[]): Generator<IconNode> {
    for (const node of nodes) {
        yield node;
        if (node.kind === 'group' || node.kind === 'cut') yield* walk(node.children);
        if (node.kind === 'cut') yield* walk(node.hole);
    }
}

function problems(nodes: readonly IconNode[]): string[] {
    const found: string[] = [];
    for (const node of walk(nodes)) {
        const numbers =
            node.kind === 'circle'
                ? [node.cx, node.cy, node.r]
                : node.kind === 'rect'
                  ? [node.x, node.y, node.width, node.height, node.rx]
                  : node.kind === 'group'
                    ? [node.x, node.y, node.scale]
                    : node.kind === 'cut'
                      ? [node.gap === 'line' ? 1 : node.gap]
                      : [];
        if (numbers.some(n => !Number.isFinite(n))) found.push(`${node.kind}: not a number`);
        if (node.kind === 'path' && !PATH_DATA.test(node.d)) found.push(`path: ${node.d}`);
        if (node.kind === 'group' && node.scale <= 0) found.push('group: scale');
        if (
            node.kind === 'cut' &&
            ((node.gap !== 'line' && node.gap < 0) || node.hole.length === 0)
        )
            found.push('cut');
    }
    return found;
}

/** A line-only path as the points it visits: `M22 12h-4…` and `M22 12H18…` are one drawing. */
function outline(d: string): string {
    if (!/^[MmLlHhVvZz0-9.,\s-]+$/.test(d)) return d;
    const tokens = d.match(/[MmLlHhVvZz]|-?\d*\.?\d+/g) ?? [];
    const points: string[] = [];
    let [x, y, command, i] = [0, 0, '', 0];
    while (i < tokens.length) {
        const token = tokens[i];
        if (/[A-Za-z]/.test(token)) {
            command = token;
            i += 1;
            if (command === 'Z' || command === 'z') points.push('Z');
            continue;
        }
        const at = (k: number) => Number(tokens[i + k]);
        if (command === 'M' || command === 'L') [x, y, i] = [at(0), at(1), i + 2];
        else if (command === 'm' || command === 'l') [x, y, i] = [x + at(0), y + at(1), i + 2];
        else if (command === 'H') [x, i] = [at(0), i + 1];
        else if (command === 'h') [x, i] = [x + at(0), i + 1];
        else if (command === 'V') [y, i] = [at(0), i + 1];
        else if (command === 'v') [y, i] = [y + at(0), i + 1];
        else return d;
        points.push(`${+x.toFixed(3)},${+y.toFixed(3)}`);
    }
    return points.join(' ');
}

/** What an icon draws, whatever notation its paths were written in. */
const drawing = (nodes: readonly IconNode[]): string =>
    JSON.stringify(nodes, (key, value) =>
        key === 'd' && typeof value === 'string' ? outline(value) : value
    );

/** The shares `docs/ui-rules.md` lists ("Named by meaning"); keep new shared meanings documented. */
const LISTED_SHARES = [
    ['next', 'slide'],
    ['import', 'receive'],
    ['regenerate', 'retry'],
    ['info', 'about', 'account-details'],
    ['show', 'watch-only', 'ledger-verify'],
    ['locked', 'ledger-unlock', 'locked-stake'],
    ['rename', 'ledger-approve'],
    ['baskets', 'root'],
    ['person', 'holders'],
    ['settings', 'swap-settings', 'working'],
    ['theme', 'theme-light'],
    ['developers', 'testnet'],
    ['website', 'site'],
    // Shared since the set was drawn (2026-10-28); the rules' list now names it too.
    ['time', 'pending'],
];

describe('icons', () => {
    it('gives two meanings one drawing only where the rules list the share', () => {
        const byDrawing = new Map<string, string[]>();
        for (const [name, glyph] of Object.entries(ICONS)) {
            const key = drawing(glyph.nodes);
            byDrawing.set(key, [...(byDrawing.get(key) ?? []), name]);
        }
        const shares = [...byDrawing.values()]
            .filter(names => names.length > 1)
            .map(names => [...names].sort().join(' / '))
            .sort();
        expect(shares).toEqual(LISTED_SHARES.map(names => [...names].sort().join(' / ')).sort());
    });

    it("draws Activity as its own receipt, never the Metrics tab's pulse", () => {
        expect(drawing(ICONS.activity.nodes)).not.toBe(drawing(ICONS['tab-metrics'].nodes));
    });

    it('draws every icon, and its selected state, from sound shapes', () => {
        for (const [name, glyph] of Object.entries(ICONS)) {
            expect([name, glyph.nodes.length > 0]).toEqual([name, true]);
            expect([name, problems(glyph.nodes)]).toEqual([name, []]);
            const selected: IconGlyph['selected'] =
                'selected' in glyph ? glyph.selected : undefined;
            if (selected) expect([name, problems(selected)]).toEqual([name, []]);
        }
    });

    it('keeps the left arrow for a route step alone', () => {
        const drawers = Object.entries(ICONS)
            .filter(([, glyph]) => glyph.nodes === FEATHER['arrow-left'])
            .map(([name]) => name);
        expect(drawers).toEqual(['signs-for']);
    });

    it('names each icon by its meaning, in kebab case', () => {
        for (const name of Object.keys(ICONS)) expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/);
    });

    it('gives the tabs and the header toggles a selected state', () => {
        for (const name of [
            'tab-metrics',
            'tab-subnets',
            'swap',
            'wallet',
            'tab-more',
            'pending',
            'multisig',
            'favorite',
            'notifications',
            'checkbox',
        ] as const) {
            expect([name, 'selected' in ICONS[name]]).toEqual([name, true]);
        }
    });

    it('keeps every copied contour sound', () => {
        for (const set of [FEATHER, TABLER, TABLER_FILLED]) {
            for (const [name, nodes] of Object.entries(set)) {
                expect([name, problems(nodes)]).toEqual([name, []]);
            }
        }
    });

    it('draws one line weight at every size', () => {
        // 1.67 pt at every size: the grid's stroke grows as the icon shrinks.
        expect((iconStrokeUnits(20) * 20) / 24).toBeCloseTo(1.67, 5);
        expect((iconStrokeUnits(44) * 44) / 24).toBeCloseTo(1.67, 5);
        const [dash, gap] = iconDashUnits(20, 0.86);
        expect(dash).toBeCloseTo((1.1 * iconStrokeUnits(20)) / 0.86, 5);
        expect(gap).toBeCloseTo((2.5 * iconStrokeUnits(20)) / 0.86, 5);
    });
});
