import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { LockEntry } from '@/src/lib/stake-locks';
import type { LockSnapshotData } from '@/src/hooks/useLockSheetHost';

// The scope an action was requested under must be the one checked when it drains —
// a mock that ignores its argument could not tell the two apart.
let mockGeneration = 1;
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ generation: mockGeneration }),
    isNetworkCacheScopeActive: (scope: { generation: number }) =>
        scope.generation === mockGeneration,
}));

let mockHarness: ReactHookHarness<ReturnType<typeof useLockSheetHost>>;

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
    };
});

const { useLockSheetHost, lockToOpenOnArrival } =
    require('@/src/hooks/useLockSheetHost') as typeof import('@/src/hooks/useLockSheetHost');

const lock = (netuid: number, lockedMassRao = 5_000_000_000n): LockEntry => ({
    netuid,
    hotkey: `hotkey-${netuid}`,
    lockedMassRao,
    convictionRao: 1_000_000_000n,
    perpetual: false,
});

const snapshotOf = (...locks: LockEntry[]): LockSnapshotData => ({
    kind: 'data',
    locks,
    availability: new Map(),
    collateral: [],
    unlockRateBlocks: 934_866n,
    perpetualFlags: new Map(),
    nominatorMinFactor: 0n,
    rootHold: null,
});

function mountHost() {
    const openAction = jest.fn();
    let snapshot: LockSnapshotData | null = snapshotOf(lock(5), lock(7));
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => useLockSheetHost({ snapshot, openAction }));
    const act = (step: (host: ReturnType<typeof useLockSheetHost>) => void) => {
        step(mockHarness.output);
        mockHarness.render();
    };
    const refresh = (next: LockSnapshotData | null) => {
        snapshot = next;
        mockHarness.render();
    };
    return { openAction, act, refresh, host: () => mockHarness.output };
}

describe('lock sheet host', () => {
    beforeEach(() => {
        mockGeneration = 1;
    });
    afterEach(() => mockHarness.unmount());

    it('opens the action page only after the sheet has finished closing, then unmounts it', () => {
        const { openAction, act, host } = mountHost();

        act(h => h.openLock(5));
        expect(host().sheet?.visible).toBe(true);

        act(h => h.sheet!.onAction(5, 'move'));
        // Closing, still mounted with its lock, nothing pushed yet.
        expect(host().sheet?.visible).toBe(false);
        expect(host().sheet?.lock.netuid).toBe(5);
        expect(openAction).not.toHaveBeenCalled();

        act(h => h.sheet!.onCloseComplete());
        expect(openAction).toHaveBeenCalledTimes(1);
        expect(openAction).toHaveBeenCalledWith(5, 'move');
        expect(host().sheet).toBeNull();
    });

    it('closes without opening anything when no action was chosen', () => {
        const { openAction, act, host } = mountHost();

        act(h => h.openLock(5));
        act(h => h.sheet!.onClose());
        expect(host().sheet?.visible).toBe(false);
        expect(host().sheet?.lock.netuid).toBe(5);

        act(h => h.sheet!.onCloseComplete());
        expect(openAction).not.toHaveBeenCalled();
        expect(host().sheet).toBeNull();
    });

    it('reads the open lock and its snapshot live, as one vintage', () => {
        const { act, refresh, host } = mountHost();

        act(h => h.openLock(5));
        const refreshed = snapshotOf(lock(5, 9_000_000_000n), lock(7));
        refresh(refreshed);

        expect(host().sheet?.lock.lockedMassRao).toBe(9_000_000_000n);
        expect(host().sheet?.snapshot).toBe(refreshed);
    });

    it('keeps the last frame when a refresh stops listing the lock', () => {
        const { openAction, act, refresh, host } = mountHost();

        act(h => h.openLock(5));
        const opened = host().sheet!;
        act(h => h.sheet!.onAction(5, 'lock'));
        refresh(snapshotOf(lock(7)));

        expect(host().sheet?.lock).toBe(opened.lock);
        expect(host().sheet?.snapshot).toBe(opened.snapshot);
        act(h => h.sheet!.onCloseComplete());
        expect(openAction).toHaveBeenCalledWith(5, 'lock');
        expect(host().sheet).toBeNull();
    });

    it('keeps the last frame while the locks are being read again', () => {
        const { act, refresh, host } = mountHost();

        act(h => h.openLock(5));
        act(h => h.sheet!.onClose());
        refresh(null);

        expect(host().sheet?.lock.netuid).toBe(5);
        act(h => h.sheet!.onCloseComplete());
        expect(host().sheet).toBeNull();
    });

    it('drops the held action when a sheet is opened again before the close finished', () => {
        const { openAction, act, host } = mountHost();

        act(h => h.openLock(5));
        act(h => h.sheet!.onAction(5, 'mode'));
        // The sheet was reopened mid-animation, so it never reports the first close.
        act(h => h.openLock(7));
        // The new sheet's own close must not fire the first sheet's action.
        act(h => h.sheet!.onClose());
        act(h => h.sheet!.onCloseComplete());

        expect(openAction).not.toHaveBeenCalled();
        expect(host().sheet).toBeNull();
    });

    it('keeps the reopened sheet when the first close reports late', () => {
        const { openAction, act, host } = mountHost();

        act(h => h.openLock(5));
        const firstSheet = host().sheet!;
        act(h => h.sheet!.onAction(5, 'mode'));
        act(h => h.openLock(7));
        act(() => firstSheet.onCloseComplete());

        expect(host().sheet?.visible).toBe(true);
        expect(host().sheet?.lock.netuid).toBe(7);
        expect(openAction).not.toHaveBeenCalled();
    });

    it('drops the held action when the network changed during the close', () => {
        const { openAction, act, host } = mountHost();

        act(h => h.openLock(5));
        act(h => h.sheet!.onAction(5, 'lock'));
        mockGeneration = 2;
        act(h => h.sheet!.onCloseComplete());

        expect(openAction).not.toHaveBeenCalled();
        expect(host().sheet).toBeNull();
    });

    it('hands the sheet the same props object while nothing about it changed', () => {
        const { act, host } = mountHost();

        act(h => h.openLock(5));
        const first = host().sheet;
        mockHarness.render();

        expect(host().sheet).toBe(first);
    });
});

describe('a lock asked for on arrival', () => {
    it('waits while the locks are not read', () => {
        expect(lockToOpenOnArrival(5, null)).toBe('wait');
    });
    it('opens the lock the read lists', () => {
        expect(lockToOpenOnArrival(5, snapshotOf(lock(5), lock(7)))).toBe('open');
    });
    it('drops the wish where the read holds no such lock, or no locks at all', () => {
        expect(lockToOpenOnArrival(9, snapshotOf(lock(5)))).toBe('drop');
        expect(lockToOpenOnArrival(5, snapshotOf())).toBe('drop');
        expect(lockToOpenOnArrival(5, { kind: 'unsupported' })).toBe('drop');
    });
});
