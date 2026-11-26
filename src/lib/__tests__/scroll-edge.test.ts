import * as fs from 'fs';
import * as path from 'path';
import {
    SCROLLED_FROM_TOP_MIN,
    isScrolledFromTop,
    reachableScrollOffset,
} from '@/src/lib/scroll-edge';

describe('a list scrolled from its top', () => {
    it.each([
        [0, false],
        [-0.5, false],
        // iOS overscroll above the top.
        [-80, false],
        // Where iOS can rest a list a fraction of a point off its top.
        [0.01, false],
        [0.5, false],
        [0.99, false],
        [1, true],
        [640, true],
    ])('at offset %p is %p', (offsetY, scrolled) => {
        expect(isScrolledFromTop(offsetY)).toBe(scrolled);
    });
});

describe('where a scroll asked for lands', () => {
    it('is the top for a list that fits, wherever it was asked to go', () => {
        expect(reachableScrollOffset(120, 300, 400)).toBe(0);
        expect(reachableScrollOffset(120, 400, 400)).toBe(0);
    });

    it('is at most the end of a list that runs past the viewport', () => {
        expect(reachableScrollOffset(120, 900, 400)).toBe(120);
        expect(reachableScrollOffset(592, 900, 400)).toBe(500);
    });

    it('is the asked offset until both heights are measured', () => {
        expect(reachableScrollOffset(120, 0, 400)).toBe(120);
        expect(reachableScrollOffset(120, 900, 0)).toBe(120);
    });

    it('treats a point as the least scroll that counts', () => {
        expect(SCROLLED_FROM_TOP_MIN).toBe(1);
    });
});

describe('every scroll view in the app', () => {
    const sources = (dir: string): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
            return /\.tsx?$/.test(entry.name) ? [full] : [];
        });
    const root = path.join(__dirname, '..', '..');

    it('reports at the throttle the theme names, never a number of its own', () => {
        const throttles = sources(root).flatMap(file =>
            [...fs.readFileSync(file, 'utf8').matchAll(/scrollEventThrottle=\{([^}]*)\}/g)].map(
                match => `${path.relative(root, file)}: ${match[1]}`
            )
        );
        expect(throttles.length).toBeGreaterThanOrEqual(10);
        expect(throttles.filter(line => !line.endsWith(': scrollEventThrottleMs'))).toEqual([]);
    });
});
