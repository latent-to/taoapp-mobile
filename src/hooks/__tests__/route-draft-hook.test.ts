/** The chooser's draft as a hook: what it builds before its routes are read, and after. */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});

jest.mock('@/src/lib/route-chooser', () => {
    const actual = jest.requireActual('@/src/lib/route-chooser');
    return {
        ...actual,
        routeSteps: jest.fn(actual.routeSteps),
        listRows: jest.fn(actual.listRows),
    };
});

import { useRouteDraft, type RouteDraft, type RouteDraftInput } from '@/src/hooks/useRouteDraft';
import {
    filterTable,
    hashOf,
    key,
    read,
    relation,
    snapshotOf,
} from '@/src/lib/__tests__/fixtures/proxy-test-kit';
import { foldRoutes, type FoldNode } from '@/src/lib/route-fold';
import { resolveRoutes } from '@/src/lib/route-resolver';

const { routeSteps, listRows } = jest.requireMock('@/src/lib/route-chooser') as {
    routeSteps: jest.Mock;
    listRows: jest.Mock;
};

describe('the route draft', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
    });
    afterEach(() => mockHarness.unmount());

    it('builds nothing — names no account — while the routes are still read', async () => {
        // A screen's label lookup throws on an empty address, as Account details' does.
        const labelOf = (account: string) => {
            if (!account) throw new Error('Invalid empty address passed');
            return account.slice(0, 6);
        };
        mockHarness.render(() =>
            useRouteDraft({
                host: 'account',
                fold: null,
                routes: [],
                stored: null,
                chosen: null,
                picked: null,
                labelOf,
                thresholdOf: () => null,
                openToken: false,
                open: true,
            })
        );
        const draft = (await mockHarness.flush()) as RouteDraft;
        expect(draft.ready).toBe(false);
        expect(draft.page).toBeNull();
        expect(draft.steps).toEqual([]);
        expect(draft.list.available).toEqual([]);
        expect(draft.result()).toBeNull();
    });

    it('builds nothing while the sheet is shut, holding its last view, and builds on opening', async () => {
        const fold: FoldNode = { account: '0x01', signsAtOnce: true, signsAlone: true, edges: [] };
        let input: RouteDraftInput = {
            host: 'signing',
            fold,
            routes: [],
            stored: null,
            chosen: null,
            picked: null,
            labelOf: account => account,
            thresholdOf: () => null,
            openToken: false,
            open: false,
        };
        mockHarness.render(() => useRouteDraft(input));
        const shut = (await mockHarness.flush()) as RouteDraft;
        const built = routeSteps.mock.calls.length + listRows.mock.calls.length;

        // A new plan result while shut: new routes, nothing rebuilt, the same view held.
        input = { ...input, routes: [] };
        mockHarness.render();
        const still = (await mockHarness.flush()) as RouteDraft;
        expect(routeSteps.mock.calls.length + listRows.mock.calls.length).toBe(built);
        expect(still.steps).toBe(shut.steps);
        expect(still.list).toBe(shut.list);

        input = { ...input, routes: [], openToken: true, open: true };
        mockHarness.render();
        await mockHarness.flush();
        expect(routeSteps.mock.calls.length).toBeGreaterThan(0);
        expect(routeSteps.mock.calls.length + listRows.mock.calls.length).toBeGreaterThan(built);
    });

    /** Two delegates and no default: nothing is chosen until a host or the person says so. */
    const twoDelegates = () => {
        const target = key('target');
        const phone = key('phone key');
        const middle = key('middle');
        const leaves = new Map([
            [phone, 'in-app' as const],
            [middle, 'in-app' as const],
        ]);
        const snapshot = snapshotOf({
            target,
            known: [phone, middle],
            proxies: { [target]: [relation(phone, 'Any'), relation(middle, 'Any')] },
        });
        const resolution = resolveRoutes({
            target,
            intent: {
                moduleName: 'Balances',
                callName: 'transfer_keep_alive',
                args: { dest: key('stranger'), value: '1000' },
            },
            snapshot,
            table: filterTable('479'),
            constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
            multisigs: new Map(),
            leaves,
            preference: null,
            read,
            hashOf,
        });
        const routes = resolution.ok ? resolution.routes : [];
        expect(routes.length).toBeGreaterThan(1);
        const input: RouteDraftInput = {
            host: 'signing',
            fold: foldRoutes({ routes, truncated: false, snapshot, multisigs: new Map() }),
            routes,
            stored: null,
            chosen: null,
            picked: null,
            labelOf: account => account.slice(0, 6),
            thresholdOf: () => null,
            openToken: true,
            open: true,
        };
        return { routes, input };
    };

    it('ticks no row and keeps the button off until a path is picked', async () => {
        const { routes, input } = twoDelegates();
        mockHarness.render(() => useRouteDraft(input));
        const opened = (await mockHarness.flush()) as RouteDraft;
        expect(opened.list.available.filter(row => row.selected)).toEqual([]);
        expect(opened.route).toBeNull();
        expect(opened.incomplete).toBe(true);
        expect(opened.primary.disabled).toBe(true);

        // The first row is a row like any other: a tap picks it.
        const first = opened.list.available[0];
        opened.pickRow(first);
        const picked = (await mockHarness.flush()) as RouteDraft;
        expect(picked.list.available.filter(row => row.selected).map(row => row.at)).toEqual([
            first.at,
        ]);
        expect(picked.route).toBe(routes[first.at!]);
        expect(picked.primary.disabled).toBe(false);
    });

    it('opens on a saved default: its row ticked, the button on', async () => {
        const { routes, input } = twoDelegates();
        const stored = { v: 2 as const, prefix: routes[1].hops, updatedAt: 1 };
        mockHarness.render(() => useRouteDraft({ ...input, stored }));
        const opened = (await mockHarness.flush()) as RouteDraft;
        expect(opened.list.available.filter(row => row.selected).map(row => row.at)).toEqual([1]);
        expect(opened.route).toBe(routes[1]);
        expect(opened.primary.disabled).toBe(false);
    });

    it('takes the route a host opened on as a pick when the host has picked nothing', async () => {
        // The sheet opens on the best route, and Use takes it.
        const { routes, input: nothingChosen } = twoDelegates();
        const input: RouteDraftInput = { ...nothingChosen, chosen: routes[0].hops };
        mockHarness.render(() => useRouteDraft(input));
        const opened = (await mockHarness.flush()) as RouteDraft;
        expect(opened.result()).toMatchObject({ changed: true, prefix: routes[0].hops });

        // Picked already: the same route again changes nothing.
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useRouteDraft({ ...input, picked: routes[0].hops }));
        const again = (await mockHarness.flush()) as RouteDraft;
        expect(again.result()?.changed).toBe(false);
    });
});
