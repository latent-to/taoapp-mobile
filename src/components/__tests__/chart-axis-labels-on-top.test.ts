import * as fs from 'fs';
import * as path from 'path';

/**
 * Axis figures sit OVER the data, on every chart.
 *
 * victory-native paints its axes first and the data above them, so a label given
 * to the library is painted over by the line that crosses it. The rule: no chart
 * hands the library an axis font — the library computes the ticks, and
 * `ChartAxisLabels` draws the figures inside `renderOutside`, the canvas's top
 * layer. This scan holds for every current and future CartesianChart.
 */
const srcRoot = path.join(__dirname, '..', '..');

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
        return entry.name.endsWith('.tsx') ? [full] : [];
    });

const chartFiles = sourceFiles(srcRoot).filter(file =>
    fs.readFileSync(file, 'utf8').includes('<CartesianChart')
);

describe('chart axis labels', () => {
    it('finds the charts at all', () => {
        expect(chartFiles.length).toBeGreaterThanOrEqual(4);
    });

    it('are never drawn by the library, where the data would cover them', () => {
        // `font: someValue` in an axis config hands the library the labels; a type
        // declaration (`font: SkFont | null`) names a type and is not a hand-over.
        // The shorthand (`{ font, ... }`) hands it over just the same.
        const offenders = chartFiles
            .filter(file =>
                /(?<![A-Za-z])font:\s+[a-z]|[{,]\s*font\s*[,}]/.test(fs.readFileSync(file, 'utf8'))
            )
            .map(file => path.relative(srcRoot, file));
        expect(offenders).toEqual([]);
    });

    it('keep the plot edge to edge: the Y axis stays inset with no labels of its own', () => {
        // The library's default 'outset' moves the plot's left edge in by the label
        // offset even when it draws nothing (see xAxisLabelSpace).
        const offenders = chartFiles
            .filter(file => {
                const source = fs.readFileSync(file, 'utf8');
                return (
                    source.includes('<ChartAxisLabels') &&
                    !source.includes("labelPosition: 'inset'")
                );
            })
            .map(file => path.relative(srcRoot, file));
        expect(offenders).toEqual([]);
    });

    it('are drawn over the data by the one overlay', () => {
        const offenders = chartFiles
            .filter(file => {
                const source = fs.readFileSync(file, 'utf8');
                // A chart with an axis font loaded must route it through the overlay.
                return source.includes('useFont(') && !source.includes('<ChartAxisLabels');
            })
            .map(file => path.relative(srcRoot, file));
        expect(offenders).toEqual([]);
    });

    it('sit under the finger: the scrub is drawn after the figures, always on top', () => {
        const offenders = chartFiles
            .filter(file => {
                const source = fs.readFileSync(file, 'utf8');
                const outside = source.indexOf('renderOutside=');
                if (outside < 0 || !source.includes('<ChartAxisLabels')) return false;
                const labels = source.indexOf('<ChartAxisLabels', outside);
                const scrubs = ['<ChartIndicator', '<ChartDot', '<Circle']
                    .map(tag => source.indexOf(tag, outside))
                    .filter(at => at >= 0);
                return scrubs.length === 0 || labels < 0 || Math.min(...scrubs) < labels;
            })
            .map(file => path.relative(srcRoot, file));
        expect(offenders).toEqual([]);
    });
});

/*
 * The opening line each price chart draws — at the value its header counts the change from,
 * only while that change is named, kept with a held line, never on the Fear & Greed index —
 * is drawn through each chart itself: subnet-price-chart, tao-price-chart,
 * position-history-chart, balance-chart, balance-chart-surfaces, wallet-screen-gates and
 * fear-greed-chart tests.
 */

describe('range buttons', () => {
    it('look the same under every chart: as on Wallet, no restyled buttons, no rule', () => {
        const hosts = sourceFiles(srcRoot).filter(file =>
            fs.readFileSync(file, 'utf8').includes('<SecondaryButtonGroup')
        );
        expect(hosts.length).toBeGreaterThanOrEqual(5);
        for (const file of hosts) {
            const source = fs.readFileSync(file, 'utf8');
            expect(source).not.toContain('buttonStyle=');
            // No rule drawn above or below the range buttons.
            expect(source).not.toMatch(/rangeSelector: \{[^}]*border/);
        }
    });
});

describe('what draws inside a chart canvas', () => {
    it('never reads React context: the Skia canvas is its own renderer, the theme stops at it', () => {
        // Colours reach these as props from the host, which sits outside the canvas.
        for (const file of [
            'components/ui/MorphingLine.tsx',
            'components/ui/ChartAxisLabels.tsx',
            'components/ui/ChartIndicator.tsx',
        ]) {
            const source = fs.readFileSync(path.join(srcRoot, file), 'utf8');
            expect(source).not.toMatch(/\buse(Theme|ModeLayout|Context)\(/);
        }
    });
});

/*
 * A held line is held only for its own network: the TAO/USD chart and the Metrics cells by
 * the network scope, not the range (tao-price-chart and market-screen-feeds tests; the rule
 * itself in range-hold.test).
 */
