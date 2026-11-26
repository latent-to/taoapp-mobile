import { ChartAxisLabels } from '../ui/ChartAxisLabels';
import { alpha, spacing } from '@/src/theme';
jest.mock('@shopify/react-native-skia', () => ({ RoundedRect: 'Backing', Text: 'Figure' }));
const font = {
    getSize: () => 12,
    getMetrics: () => ({ ascent: -9, descent: 3, leading: 0 }),
    getGlyphIDs: (text: string) => [...text].map(c => c.charCodeAt(0)),
    getGlyphWidths: (ids: number[]) => ids.map(() => 6),
};
const scale = Object.assign((v: number) => (v === 999 ? undefined : v), { domain: () => [0, 200] });
const nodes = (v: any): any[] =>
    Array.isArray(v)
        ? v.flatMap(nodes)
        : v && typeof v === 'object'
          ? [v, ...nodes(v.props?.children)]
          : [];

it('backs only visible Y figures with rounded translucent host surfaces and unchanged axis placement', () => {
    const base = {
        font: font as any,
        color: 'theme-ink',
        backgroundColor: 'theme-surface',
        radius: 16,
        xTicks: [50, 100],
        yTicks: [20, 20.1, 80, 999, -20],
        xScale: scale,
        yScale: scale,
        chartBounds: { left: 0, right: 200, top: 0, bottom: 150 },
        formatX: (v: number) => String(v),
        formatY: (v: number): string => (v < 30 ? '$300' : '$30,000.00'),
    };
    const read = (changes: Partial<typeof base> = {}) =>
        nodes(ChartAxisLabels({ ...base, ...changes }));
    const all = read();
    const backings = all.filter(n => n.type === 'Backing');
    const figures = all.filter(n => n.type === 'Figure');
    expect(backings).toHaveLength(2); // formatted duplicates/undefined/off-canvas ticks draw no new patch.
    expect(figures.map(n => [n.props.text, n.props.x, n.props.y])).toEqual([
        ['$300', 4, 24],
        ['$30,000.00', 4, 84],
        ['50', 44, 164],
        ['100', 91, 164],
    ]);
    for (let i = 0; i < backings.length; i++) {
        expect(all.indexOf(backings[i])).toBeLessThan(all.indexOf(figures[0]));
        expect(backings[i].props).toMatchObject({
            r: 16,
            color: 'theme-surface',
            opacity: parseInt(alpha.overlay, 16) / 255,
            x: 4 - spacing.xs,
            y: figures[i].props.y - 9 - spacing.xs,
            width: figures[i].props.text.length * 6 + spacing.xs * 2,
            height: 12 + spacing.xs * 2,
        });
        expect(backings[i].props.blendMode).toBeUndefined(); // ordinary translucent paint, no destructive canvas backings.
        expect(figures[i].props.color).toBe('theme-ink');
    }
    expect(read({ font: null }).filter(n => n.type)).toHaveLength(0);
    expect(read({ yTicks: [] }).filter(n => n.type === 'Backing')).toHaveLength(0);
    expect(read({ formatY: () => '' }).filter(n => n.type === 'Backing')).toHaveLength(0);
    // Theme inks change; host surface and radius remain explicit, with stable geometry.
    for (const color of ['dark-ink', 'light-ink']) {
        const variant = read({ color });
        expect(variant.filter(n => n.type === 'Backing').map(n => n.props)).toEqual(
            backings.map(n => n.props)
        );
        expect(variant.filter(n => n.type === 'Figure').every(n => n.props.color === color)).toBe(
            true
        );
    }
});
