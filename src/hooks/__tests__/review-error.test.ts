/**
 * An attempt's error lives exactly as long as the review it happened on, and a change the page
 * re-reads by itself is said only when it comes back twice in a row.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));

const { useReviewError } = require('../useReviewError');

let identity = 'a|1';
let stable = 'a';
beforeEach(() => {
    identity = 'a|1';
    stable = 'a';
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => useReviewError(identity, stable));
});

const at = (next: string, nextStable = next.split('|')[0]) => {
    identity = next;
    stable = nextStable;
    mockHarness.render();
};

describe('useReviewError', () => {
    it('keeps the error on its review and drops it for good once the form moves', () => {
        const mark = mockHarness.output.mark();
        mockHarness.output.set('Transfer failed', mark);
        mockHarness.render();
        expect(mockHarness.output.error).toBe('Transfer failed');
        at('b|1');
        expect(mockHarness.output.error).toBeNull();
        at('a|1');
        expect(mockHarness.output.error).toBeNull();
    });

    it('records the review the attempt started on, not the one it ended under', () => {
        const mark = mockHarness.output.mark();
        at('b|1');
        mockHarness.output.set('Transfer failed', mark);
        mockHarness.render();
        expect(mockHarness.output.error).toBeNull();
    });

    it('lets the page read again once for a change, and says it the second time in a row', () => {
        // As a screen runs it: every attempt clears first, then meets the same change.
        const first = mockHarness.output.mark();
        mockHarness.output.set(null, first);
        expect(mockHarness.output.reread('figures', first)).toBe(true);
        at('a|2');
        const second = mockHarness.output.mark();
        mockHarness.output.set(null, second);
        expect(mockHarness.output.reread('figures', second)).toBe(false);
        // An outcome of its own, or a change of the form, starts the count over.
        mockHarness.output.set('Transfer failed', second);
        expect(mockHarness.output.reread('figures', second)).toBe(true);
        at('c|1');
        expect(mockHarness.output.reread('figures', mockHarness.output.mark())).toBe(true);
    });
});
