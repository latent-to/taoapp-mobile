/**
 * Everything the Locked stake page needs to host a lock's sheet, as `usePositionSheetHost`
 * does for a position:
 *  — which lock is open, read live from the snapshot by subnet, so a refresh behind the
 *    sheet never mixes vintages between its rows,
 *  — which lock is still mounted, so the sheet finishes its close animation with the
 *    frame it had, then unmounts,
 *  — the action chosen inside the sheet, held until the sheet is fully gone: a page
 *    pushed in the same commit would slide in under a sheet still on screen.
 *
 * A held action is dropped, not dispatched, when a sheet was opened again before the
 * close finished or the network changed meanwhile (it would act on the old network's
 * subnet).
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import type { LockActionKind, LockEntry, StakeLockSnapshot } from '@/src/lib/stake-locks';

export type LockSnapshotData = StakeLockSnapshot & { kind: 'data' };

/**
 * A page that came in to show one lock (a position's Locked row): open its sheet once the
 * locks are read and list it; wait while they are not read; drop the wish where they hold no
 * such lock — the page then shows its list, as any visit does.
 */
export function lockToOpenOnArrival(
    netuid: number,
    snapshot: StakeLockSnapshot | null
): 'wait' | 'open' | 'drop' {
    if (snapshot === null) return 'wait';
    if (snapshot.kind !== 'data') return 'drop';
    return snapshot.locks.some(lock => lock.netuid === netuid) ? 'open' : 'drop';
}

/** A lock with the snapshot it was read from: the sheet's figures are one vintage. */
interface LockSheetFrame {
    lock: LockEntry;
    snapshot: LockSnapshotData;
}

interface HeldAction {
    netuid: number;
    intent: LockActionKind;
    scope: NetworkCacheScope;
}

export function useLockSheetHost({
    snapshot,
    openAction,
}: {
    /** The locks the page lists; null while there are none to show. */
    snapshot: LockSnapshotData | null;
    openAction: (netuid: number, intent: LockActionKind) => void;
}) {
    /** The sheet the person is looking at; null the moment they close it. */
    const [openNetuid, setOpenNetuid] = useState<number | null>(null);
    /** The sheet still on screen; outlives `openNetuid` by the close animation. */
    const [mountedNetuid, setMountedNetuid] = useState<number | null>(null);
    // The close callback runs after renders it did not see; it reads the live value.
    const openNetuidRef = useRef(openNetuid);
    openNetuidRef.current = openNetuid;

    const frame = useMemo<LockSheetFrame | null>(() => {
        if (mountedNetuid === null || snapshot === null) return null;
        const lock = snapshot.locks.find(entry => entry.netuid === mountedNetuid);
        return lock ? { lock, snapshot } : null;
    }, [mountedNetuid, snapshot]);
    // A lock that stops resolving (a refresh no longer lists it, the account's locks are
    // being read again) keeps its last frame until the sheet is gone.
    const lastFrame = useRef<LockSheetFrame | null>(null);
    if (mountedNetuid === null) lastFrame.current = null;
    else if (frame) lastFrame.current = frame;
    const rendered = frame ?? lastFrame.current;

    const heldAction = useRef<HeldAction | null>(null);

    const openLock = useCallback((netuid: number) => {
        // A new sheet retires whatever the previous one was about to do.
        heldAction.current = null;
        setOpenNetuid(netuid);
        setMountedNetuid(netuid);
    }, []);
    const close = useCallback(() => setOpenNetuid(null), []);

    const requestAction = useCallback((netuid: number, intent: LockActionKind) => {
        heldAction.current = { netuid, intent, scope: captureNetworkCacheScope() };
        setOpenNetuid(null);
    }, []);

    const onCloseComplete = useCallback(() => {
        const held = heldAction.current;
        heldAction.current = null;
        if (openNetuidRef.current !== null) return;
        setMountedNetuid(null);
        if (!held || !isNetworkCacheScopeActive(held.scope)) return;
        openAction(held.netuid, held.intent);
    }, [openAction]);

    const visible = openNetuid !== null;
    const sheet = useMemo(
        () =>
            rendered
                ? {
                      visible,
                      onClose: close,
                      onCloseComplete,
                      lock: rendered.lock,
                      snapshot: rendered.snapshot,
                      onAction: requestAction,
                  }
                : null,
        [rendered, visible, close, onCloseComplete, requestAction]
    );

    return { openLock, sheet };
}
