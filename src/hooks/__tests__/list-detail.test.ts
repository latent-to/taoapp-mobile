import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));

import { LIST_DETAIL_SETTLE_MS, useListDetail } from '@/src/hooks/useListDetail';

describe('two-pane continuity', () => {
    let twoPane = true;
    let enabled = true;
    let chosen: number | null = 51;
    let opened: number[] = [];
    let closed: string[] = [];
    let covered = false;

    const step = (next: Partial<{ twoPane: boolean; enabled: boolean; chosen: number | null }>) => {
        if (next.twoPane !== undefined) twoPane = next.twoPane;
        if (next.enabled !== undefined) enabled = next.enabled;
        if (next.chosen !== undefined) chosen = next.chosen;
        mockHarness.render();
    };
    const settle = () => {
        jest.advanceTimersByTime(LIST_DETAIL_SETTLE_MS);
        mockHarness.render();
    };

    beforeEach(() => {
        jest.useFakeTimers();
        twoPane = true;
        enabled = true;
        chosen = 51;
        opened = [];
        closed = [];
        covered = false;
        mockHarness = new ReactHookHarness();
        mockHarness.render(() =>
            useListDetail({
                twoPane,
                enabled,
                chosen,
                open: item => {
                    opened.push(item);
                    return covered ? null : `page-${opened.length}`;
                },
                close: token => closed.push(token),
            })
        );
    });
    afterEach(() => {
        mockHarness.unmount();
        jest.useRealTimers();
    });

    it('takes back the page the list opened on one pane, when the second pane returns', () => {
        twoPane = false;
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        const hook = mockHarness.render(() =>
            useListDetail({
                twoPane,
                enabled,
                chosen,
                open: () => null,
                close: t => closed.push(t),
            })
        );
        (hook as ReturnType<typeof useListDetail>).opened('tapped');
        step({ twoPane: true });
        settle();
        expect(closed).toEqual(['tapped']);
    });

    it('pushes nothing over a page the list opened while the fold settled, and takes it back', () => {
        const hook = mockHarness.render() as ReturnType<typeof useListDetail>;
        step({ twoPane: false });
        hook.opened('tapped');
        settle();
        expect(opened).toEqual([]);
        step({ twoPane: true });
        settle();
        expect(closed).toEqual(['tapped']);
    });

    it('moves nothing on the first draw', () => {
        settle();
        expect(opened).toEqual([]);
        expect(closed).toEqual([]);
    });

    it('pushes the chosen page once the window has settled on one pane', () => {
        step({ twoPane: false });
        expect(opened).toEqual([]);
        settle();
        expect(opened).toEqual([51]);
    });

    it('moves once for a fold that reports several sizes', () => {
        step({ twoPane: false });
        jest.advanceTimersByTime(LIST_DETAIL_SETTLE_MS / 2);
        step({ twoPane: true });
        jest.advanceTimersByTime(LIST_DETAIL_SETTLE_MS / 2);
        step({ twoPane: false });
        settle();
        expect(opened).toEqual([51]);
    });

    it('pushes nothing when nothing is chosen', () => {
        chosen = null;
        step({ twoPane: false });
        settle();
        expect(opened).toEqual([]);
    });

    it('takes back only the page it pushed, when the second pane returns', () => {
        step({ twoPane: false });
        settle();
        step({ twoPane: true });
        settle();
        expect(closed).toEqual(['page-1']);
        // Opened on one pane by the user, not by the hook: never taken back.
        step({ twoPane: false });
        chosen = null;
        settle();
        step({ twoPane: true });
        settle();
        expect(closed).toEqual(['page-1']);
    });

    it('waits while its tab is hidden and reconciles once on return', () => {
        mockHarness.pause();
        twoPane = false;
        jest.advanceTimersByTime(LIST_DETAIL_SETTLE_MS * 4);
        expect(opened).toEqual([]);
        mockHarness.render();
        settle();
        expect(opened).toEqual([51]);
    });

    it('takes back nothing when it could not push (another page covered the screen)', () => {
        covered = true;
        step({ twoPane: false });
        settle();
        expect(opened).toEqual([51]);
        covered = false;
        step({ twoPane: true });
        settle();
        expect(closed).toEqual([]);
    });

    it('moves nothing in a mode that draws no second pane', () => {
        step({ enabled: false, twoPane: false });
        settle();
        step({ enabled: true });
        settle();
        expect(opened).toEqual([]);
    });
});
