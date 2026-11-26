import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { SubnetScreenerItem } from '@/src/types/api';

// The scope a trade was requested under must be the one checked when it drains —
// a mock that ignores its argument could not tell the two apart.
let mockGeneration = 1;
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ generation: mockGeneration }),
    isNetworkCacheScopeActive: (scope: { generation: number }) =>
        scope.generation === mockGeneration,
}));

let mockHarness: ReactHookHarness<ReturnType<typeof usePositionSheetHost>>;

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

const { usePositionSheetHost } =
    require('@/src/hooks/usePositionSheetHost') as typeof import('@/src/hooks/usePositionSheetHost');
const { FREE_TAO_SIDE, netuidSide } =
    require('@/src/lib/swap/sides') as typeof import('@/src/lib/swap/sides');

const screener = [{ netuid: 5, subnet_name: 'Five' } as SubnetScreenerItem];

const holding = (netuid: number) => ({
    netuid,
    subnetName: `SN${netuid}`,
    priceRao: 500_000_000n as bigint | undefined,
    holding: { netuid, alphaRao: 3n, taoValueRao: 1n, share: null, positions: [] },
    symbol: 'α',
});

function mountHost() {
    const openSwap = jest.fn();
    const openSubnet = jest.fn();
    const openLock = jest.fn();
    // The hosts' resolveTarget is a useCallback over their presentation data: a refresh that
    // drops a position hands the hook a new function that no longer finds it.
    let resolveTarget: (netuid: number) => ReturnType<typeof holding> | null = holding;
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        usePositionSheetHost({
            resolveTarget,
            subnetScreenerData: screener,
            openSwap,
            openSubnet,
            openLock,
        })
    );
    const act = (step: (host: ReturnType<typeof usePositionSheetHost>) => void) => {
        step(mockHarness.output);
        mockHarness.render();
    };
    const sellEverything = () => {
        resolveTarget = () => null;
        mockHarness.render();
    };
    return {
        openSwap,
        openSubnet,
        openLock,
        act,
        sellEverything,
        host: () => mockHarness.output,
    };
}

describe('position sheet host', () => {
    beforeEach(() => {
        mockGeneration = 1;
    });
    afterEach(() => mockHarness.unmount());

    it('opens the buy swap only after the sheet has finished closing, then unmounts it', () => {
        const { openSwap, act, host } = mountHost();

        act(h => h.openPosition(5));
        expect(host().sheet?.visible).toBe(true);

        act(h => h.sheet!.onTrade(5, 'buy'));
        // Closing, still mounted, nothing dispatched yet: two modals must never stack.
        expect(host().sheet?.visible).toBe(false);
        expect(openSwap).not.toHaveBeenCalled();

        act(h => h.sheet!.onCloseComplete());
        expect(openSwap).toHaveBeenCalledWith({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
        expect(host().sheet).toBeNull();
    });

    it('opens the position’s lock only after the sheet has finished closing', () => {
        const { openLock, openSwap, openSubnet, act, host } = mountHost();

        act(h => h.openPosition(5));
        act(h => h.sheet!.onOpenLock!());
        expect(host().sheet?.visible).toBe(false);
        expect(openLock).not.toHaveBeenCalled();

        act(h => h.sheet!.onCloseComplete());
        expect(openLock).toHaveBeenCalledTimes(1);
        expect(openLock).toHaveBeenCalledWith(5);
        expect(openSwap).not.toHaveBeenCalled();
        expect(openSubnet).not.toHaveBeenCalled();
        expect(host().sheet).toBeNull();
    });

    it('drops the lock request when another sheet opened or the network changed meanwhile', () => {
        const reopened = mountHost();
        reopened.act(h => h.openPosition(5));
        reopened.act(h => h.sheet!.onOpenLock!());
        reopened.act(h => h.openPosition(7));
        reopened.act(h => h.sheet!.onClose());
        reopened.act(h => h.sheet!.onCloseComplete());
        expect(reopened.openLock).not.toHaveBeenCalled();
        mockHarness.unmount();

        const moved = mountHost();
        moved.act(h => h.openPosition(5));
        moved.act(h => h.sheet!.onOpenLock!());
        mockGeneration = 2;
        moved.act(h => h.sheet!.onCloseComplete());
        expect(moved.openLock).not.toHaveBeenCalled();
    });

    it('hands the sheet the very price and holding the host valued its row with', () => {
        const { act, host } = mountHost();

        act(h => h.openPosition(5));
        expect(host().sheet).toMatchObject({
            netuid: 5,
            priceRao: 500_000_000n,
            holding: holding(5).holding,
        });
    });

    it('opens a sell as the subnet into free TAO', () => {
        const { openSwap, act } = mountHost();

        act(h => h.openPosition(5));
        act(h => h.sheet!.onTrade(5, 'sell'));
        act(h => h.sheet!.onCloseComplete());

        expect(openSwap).toHaveBeenCalledWith({ source: netuidSide(5), dest: FREE_TAO_SIDE });
    });

    it('drops the held action when a sheet is opened again before the close finished', () => {
        const { openSwap, act, host } = mountHost();

        act(h => h.openPosition(5));
        act(h => h.sheet!.onTrade(5, 'sell'));
        // The modal was reopened mid-animation, so it never reports the first close.
        act(h => h.openPosition(7));
        // The new sheet's own close must not fire the first sheet's trade.
        act(h => h.sheet!.onClose());
        act(h => h.sheet!.onCloseComplete());

        expect(openSwap).not.toHaveBeenCalled();
        expect(host().sheet).toBeNull();
    });

    it('keeps the reopened sheet when the first close reports late', () => {
        const { openSwap, act, host } = mountHost();

        act(h => h.openPosition(5));
        const firstSheet = host().sheet!;
        act(h => h.sheet!.onTrade(5, 'sell'));
        act(h => h.openPosition(7));
        act(() => firstSheet.onCloseComplete());

        expect(host().sheet?.visible).toBe(true);
        expect(host().sheet?.netuid).toBe(7);
        expect(openSwap).not.toHaveBeenCalled();
    });

    it('drops the held action when the network changed during the close', () => {
        const { openSwap, act } = mountHost();

        act(h => h.openPosition(5));
        act(h => h.sheet!.onTrade(5, 'buy'));
        mockGeneration = 2;
        act(h => h.sheet!.onCloseComplete());

        expect(openSwap).not.toHaveBeenCalled();
    });

    it('keeps the last frame while the position disappears during a trade close', () => {
        const { openSwap, act, sellEverything, host } = mountHost();

        act(h => h.openPosition(5));
        act(h => h.sheet!.onTrade(5, 'buy'));
        // A refresh re-resolves the target to nothing mid-animation; the modal must stay
        // mounted to finish and report its close, or the held trade is stranded.
        sellEverything();

        expect(host().sheet).not.toBeNull();
        expect(host().sheet?.netuid).toBe(5);
        act(h => h.sheet!.onCloseComplete());
        expect(openSwap).toHaveBeenCalledWith({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
        expect(host().sheet).toBeNull();
    });

    it('links the title to the subnet page only where the screener has it', () => {
        const { openSubnet, act, host } = mountHost();

        act(h => h.openPosition(9));
        expect(host().sheet?.onOpenSubnet).toBeUndefined();
        act(h => h.sheet!.onClose());
        act(h => h.sheet!.onCloseComplete());

        act(h => h.openPosition(5));
        act(h => h.sheet!.onOpenSubnet!());
        act(h => h.sheet!.onCloseComplete());
        expect(openSubnet).toHaveBeenCalledWith(screener[0]);
    });

    it('hands the sheet the same props object while nothing about it changed', () => {
        const { act, host } = mountHost();

        act(h => h.openPosition(5));
        const first = host().sheet;
        mockHarness.render();

        expect(host().sheet).toBe(first);
    });
});
