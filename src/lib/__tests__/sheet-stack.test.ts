/**
 * What the sheet host draws: sheets in the order they opened, each replaced in place when its
 * screen hands it over again — the others keep their identity, so the host redraws only it.
 */
import {
    getHostedSheets,
    hostSheet,
    isSheetHosted,
    releaseClosedSheet,
    nextSheetOrder,
    subscribeHostedSheets,
    unhostSheet,
} from '../sheet-stack';

const sheet = (id: string, order: number, visible = true) =>
    ({
        id,
        order,
        visible,
        shown: true,
        tab: undefined,
        element: { id } as any,
        navigation: undefined,
        route: undefined,
    }) as const;

afterEach(() => getHostedSheets().forEach(entry => unhostSheet(entry.id)));

it('orders sheets by when they opened; never-opened ones keep their mount order below', () => {
    hostSheet(sheet('closed-1', 0));
    const earlier = nextSheetOrder();
    const later = nextSheetOrder();
    hostSheet(sheet('opened-late', later));
    hostSheet(sheet('opened-early', earlier));
    hostSheet(sheet('closed-2', 0));
    expect(getHostedSheets().map(entry => entry.id)).toEqual([
        'closed-1',
        'closed-2',
        'opened-early',
        'opened-late',
    ]);
    expect(nextSheetOrder()).toBeGreaterThan(later);
});

it('replaces a sheet handed over again and keeps every other one as it was', () => {
    hostSheet(sheet('a', 1));
    hostSheet(sheet('b', 2));
    const [a] = getHostedSheets();
    hostSheet(sheet('b', 2));
    expect(getHostedSheets()[0]).toBe(a);
    expect(getHostedSheets()).toHaveLength(2);
});

it('lets a sheet that slid away go, but not one its screen opened again meanwhile', () => {
    hostSheet(sheet('a', 1, false));
    expect(isSheetHosted('a')).toBe(true);
    releaseClosedSheet('a');
    expect(isSheetHosted('a')).toBe(false);
    hostSheet(sheet('b', 2, true));
    releaseClosedSheet('b');
    expect(isSheetHosted('b')).toBe(true);
});

it('tells the host of every change and of nothing else', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeHostedSheets(listener);
    hostSheet(sheet('a', 1));
    unhostSheet('a');
    unhostSheet('a');
    unsubscribe();
    hostSheet(sheet('b', 1));
    expect(listener).toHaveBeenCalledTimes(2);
});
