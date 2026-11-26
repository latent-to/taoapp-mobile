/**
 * The detailed table sizes each column to what it holds: the string it measures is the
 * longest text the column shows, whichever row it sits in.
 */
import { columnSamples, type DisplayRow } from '../columns';

const row = (cells: Record<string, string>): DisplayRow =>
    ({
        item: {} as DisplayRow['item'],
        cells: Object.fromEntries(
            Object.entries(cells).map(([key, text]) => [key, { text, tone: 'neutral' as const }])
        ),
    }) as DisplayRow;

describe('columnSamples', () => {
    it('measures a figure column by its longest text, every digit as 0', () => {
        const samples = columnSamples(
            [row({ price: '$1.20' }), row({ price: '$26.37' })],
            new Set()
        );
        expect(samples).toEqual({ price: '$00.00' });
    });

    it('keeps the sample when a tick keeps the digit count', () => {
        const before = columnSamples([row({ price: '$26.37' })], new Set());
        const after = columnSamples([row({ price: '$27.91' })], new Set());
        expect(after).toEqual(before);
    });

    it('measures a text column by its median-length name, not its longest', () => {
        const samples = columnSamples(
            [
                row({ subnet_name: 'iota' }),
                row({ subnet_name: 'Chutes' }),
                row({ subnet_name: 'Teutonic' }),
                row({ subnet_name: 'A very long subnet name indeed' }),
                row({ subnet_name: 'engy' }),
            ],
            new Set(['subnet_name'])
        );
        expect(samples).toEqual({ subnet_name: 'Chutes' });
    });

    it('has nothing to measure without rows', () => {
        expect(columnSamples([], new Set())).toEqual({});
    });
});
