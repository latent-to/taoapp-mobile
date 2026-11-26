/**
 * Everything a screen needs to host the shared position sheet — Pro's portfolio and
 * Lite's wallet both host it through here.
 *
 * The sheet itself stays presentational; this hook owns the choreography around it:
 *  — which position is open, derived live from the host's own presentation source,
 *  — which position is still mounted, so the sheet finishes its close animation before
 *    it unmounts — and does unmount, instead of running its hooks behind every render,
 *  — the action chosen inside the sheet, held until the sheet is fully gone: opening the
 *    swap or navigating in the same commit would put two sheets on screen at once — a trade,
 *    the subnet page, or the position's lock on Locked stake.
 *
 * A held action is dropped, not dispatched, when a sheet was opened again before the
 * close finished (the swap would open over the new sheet) or the network changed
 * meanwhile (it would act on the old network's subnet).
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { SwapRequest } from '@/src/contexts/action-modals';
import { tradeSides, type TradeDirection } from '@/src/lib/swap/sides';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import type { HoldingSubnet } from '@/src/lib/holdings-valuation';
import type { SubnetScreenerItem } from '@/src/types/api';

export interface PositionSheetTarget {
    netuid: number;
    subnetName: string;
    /** TAO rao per whole alpha: the very spot the host values its list with. */
    priceRao: bigint | undefined;
    /** The holding exactly as the host's row values it; null when there is none. */
    holding: HoldingSubnet | null;
    symbol: string;
}

type HeldAction =
    | { kind: 'trade'; netuid: number; direction: TradeDirection; scope: NetworkCacheScope }
    | { kind: 'subnet'; subnet: SubnetScreenerItem; scope: NetworkCacheScope }
    | { kind: 'lock'; netuid: number; scope: NetworkCacheScope };

export function usePositionSheetHost({
    resolveTarget,
    subnetScreenerData,
    openSwap,
    openSubnet,
    openLock,
}: {
    /** The host's presentation of a position, or null when there is nothing to show. */
    resolveTarget: (netuid: number) => PositionSheetTarget | null;
    /** The subnet page opens only where screener data exists to hand it. */
    subnetScreenerData: readonly SubnetScreenerItem[];
    openSwap: (request: SwapRequest) => void;
    openSubnet: (subnet: SubnetScreenerItem) => void;
    /** Locked stake, with this subnet's lock opened on arrival. */
    openLock: (netuid: number) => void;
}) {
    /** The sheet the person is looking at; null the moment they close it. */
    const [openNetuid, setOpenNetuid] = useState<number | null>(null);
    /** The sheet still on screen; outlives `openNetuid` by the close animation. */
    const [mountedNetuid, setMountedNetuid] = useState<number | null>(null);
    // The close callback runs after renders it did not see; it reads the live value.
    const openNetuidRef = useRef(openNetuid);
    openNetuidRef.current = openNetuid;

    const target = useMemo(
        () => (mountedNetuid === null ? null : resolveTarget(mountedNetuid)),
        [mountedNetuid, resolveTarget]
    );
    // A position that stops resolving mid-close (sold, refreshed away) keeps its last
    // frame until the animation ends.
    const lastTarget = useRef<PositionSheetTarget | null>(null);
    if (mountedNetuid === null) lastTarget.current = null;
    else if (target) lastTarget.current = target;
    const rendered = target ?? lastTarget.current;

    const heldAction = useRef<HeldAction | null>(null);

    const openPosition = useCallback((netuid: number) => {
        // A new sheet retires whatever the previous one was about to do.
        heldAction.current = null;
        setOpenNetuid(netuid);
        setMountedNetuid(netuid);
    }, []);
    const close = useCallback(() => setOpenNetuid(null), []);

    const requestTrade = useCallback((netuid: number, direction: TradeDirection) => {
        heldAction.current = {
            kind: 'trade',
            netuid,
            direction,
            scope: captureNetworkCacheScope(),
        };
        setOpenNetuid(null);
    }, []);

    const requestOpenSubnet = useCallback((subnet: SubnetScreenerItem) => {
        heldAction.current = { kind: 'subnet', subnet, scope: captureNetworkCacheScope() };
        setOpenNetuid(null);
    }, []);

    const requestOpenLock = useCallback((netuid: number) => {
        heldAction.current = { kind: 'lock', netuid, scope: captureNetworkCacheScope() };
        setOpenNetuid(null);
    }, []);

    const onCloseComplete = useCallback(() => {
        const held = heldAction.current;
        heldAction.current = null;
        if (openNetuidRef.current !== null) return;
        setMountedNetuid(null);
        if (!held || !isNetworkCacheScopeActive(held.scope)) return;
        if (held.kind === 'subnet') {
            openSubnet(held.subnet);
            return;
        }
        if (held.kind === 'lock') {
            openLock(held.netuid);
            return;
        }
        openSwap(tradeSides(held.netuid, held.direction));
    }, [openSubnet, openSwap, openLock]);

    const renderedNetuid = rendered?.netuid ?? null;
    const destination = useMemo(
        () =>
            renderedNetuid === null
                ? undefined
                : subnetScreenerData.find(item => item.netuid === renderedNetuid),
        [renderedNetuid, subnetScreenerData]
    );
    // Without a screener destination the sheet's title row is inert.
    const onOpenSubnet = useMemo(
        () => (destination ? () => requestOpenSubnet(destination) : undefined),
        [destination, requestOpenSubnet]
    );

    // The sheet decides whether its Locked row links (a lock must stand there); this only
    // carries the request to the host.
    const onOpenLock = useMemo(
        () => (renderedNetuid === null ? undefined : () => requestOpenLock(renderedNetuid)),
        [renderedNetuid, requestOpenLock]
    );

    const visible = openNetuid !== null;
    const sheet = useMemo(
        () =>
            rendered
                ? {
                      visible,
                      onClose: close,
                      onCloseComplete,
                      netuid: rendered.netuid,
                      subnetName: rendered.subnetName,
                      priceRao: rendered.priceRao,
                      holding: rendered.holding,
                      unitSymbol: rendered.symbol,
                      onTrade: requestTrade,
                      onOpenSubnet,
                      onOpenLock,
                  }
                : null,
        [rendered, visible, close, onCloseComplete, requestTrade, onOpenSubnet, onOpenLock]
    );

    return { openPosition, sheet };
}
