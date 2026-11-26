import fs from 'fs';
import path from 'path';
import { CHART_CURVE } from '@/src/lib/chart-utils';

/**
 * Every time-series line is drawn with the one curve `chart-utils` names. A literal
 * `curveType="natural"` splines both axes and, on unevenly sampled data, hooks the line
 * backwards through time — a chart that cannot exist.
 *
 * The charts draw their line through MorphingLine, which evaluates that curve itself
 * (chart-morph, tested against d3's own curveMonotoneX) so a line can turn into the next.
 */
const SRC = path.join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === '__mocks__'
                ? []
                : sourceFiles(full);
        }
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

describe('chart curves', () => {
    it('draws every line with the curve chart-utils names', () => {
        const offenders = sourceFiles(SRC).filter(file => {
            const source = fs.readFileSync(file, 'utf8');
            return /curveType=(?!\{CHART_CURVE\})/.test(source);
        });
        expect(offenders.map(file => path.relative(SRC, file))).toEqual([]);
    });

    it('is the curve the morph line evaluates', () => {
        // chart-morph evaluates d3's curveMonotoneX (proved against d3 in chart-morph.test).
        expect(CHART_CURVE).toBe('monotoneX');
    });

    it('draws every chart’s line through the one morph line', () => {
        const charts = sourceFiles(SRC).filter(file =>
            fs.readFileSync(file, 'utf8').includes('<CartesianChart')
        );
        // Finds the charts, so this cannot pass by looking at nothing.
        expect(charts.length).toBeGreaterThanOrEqual(5);
        const offenders = charts
            .filter(file => {
                const source = fs.readFileSync(file, 'utf8');
                return !source.includes('<MorphingLine') || /<Line\b/.test(source);
            })
            .map(file => path.relative(SRC, file));
        expect(offenders).toEqual([]);
    });
});
