/**
 * Pending items as rows, the one way every list draws them (the Pending page, an account's
 * Account details): whose move each is, what it asks for, where it stands and the one other
 * account it names — from the reads `usePendingAccounts` keeps. The caller says which items each
 * account's group holds; the countdown, the checking journal, the routes this phone holds and
 * the validators' names are read here once for all of them.
 */
import { useMemo } from 'react';
import { useBlockCountdown } from '@/src/hooks/useBlockCountdown';
import { itemKey, type PendingCenter } from '@/src/hooks/usePendingAccounts';
import { usePendingItemChecking } from '@/src/hooks/usePendingJournal';
import { useValidatorNames } from '@/src/hooks/useValidatorNames';
import { signsAtOnceBy } from '@/src/hooks/useSigningRouteReach';
import { useWatchedRoutes } from '@/src/hooks/useWatchedRoutes';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import { accountLabelOf } from '@/src/lib/account-label';
import { estimatedBlock } from '@/src/lib/block-countdown';
import {
    factLabel,
    factValidators,
    isOwnAnnouncement,
    itemBadge,
    itemLine,
    itemMark,
    itemMove,
    itemSubject,
    itemTitle,
    orderPendingItems,
    pendingAccess,
    pendingKindOf,
    type PendingKind,
    pendingPartiesOf,
    signsForRow,
    type ItemBadge,
    type ItemMark,
    type ItemMove,
    type ItemSubject,
    type PendingItem,
} from '@/src/lib/pending-center';
import type { StoredWallet } from '@/src/types/wallet';

export interface PendingRow {
    readonly item: PendingItem;
    readonly key: string;
    readonly move: ItemMove;
    /** Announced elsewhere: against it, a veto; by it, an alarm (§7.5) — where this phone can withdraw it. */
    readonly alarm: boolean;
    readonly veto: boolean;
    readonly kind: PendingKind;
    readonly title: string;
    readonly badge: ItemBadge;
    readonly mark: ItemMark;
    readonly line: string;
    readonly subject: (ItemSubject & { readonly label: string }) | null;
}

export interface PendingRowGroup {
    readonly wallet: StoredWallet;
    readonly center: PendingCenter;
    readonly viewOnly: boolean;
    /** What is said beside its name: only what is known, and that it is being read. */
    readonly access: 'view-only' | 'checking' | 'unchecked' | null;
    readonly rows: readonly PendingRow[];
}

export function usePendingRows(input: {
    readonly wallets: readonly StoredWallet[];
    /** Each account's read, in the order its groups come. */
    readonly groups: readonly { readonly wallet: StoredWallet; readonly center: PendingCenter }[];
    /** The items a group shows of its account's read. */
    readonly select: (wallet: StoredWallet, center: PendingCenter) => readonly PendingItem[];
    /** Read again when a countdown is due. */
    readonly refresh: () => void;
}): {
    readonly groups: readonly PendingRowGroup[];
} {
    const { wallets, groups, select, refresh } = input;
    const labelOf = useMemo(() => accountLabelOf(wallets), [wallets]);
    // Items an action was sent for and not yet settled on the block they are read on.
    const checkingAt = usePendingItemChecking();
    // One clock ticks every row, each from its own read; a read again when one is due.
    const now = useBlockCountdown(
        groups.map(({ center }) => ({
            blockNumber: center.view.blockNumber,
            readAt: center.view.readAt,
            waitsFor: center.view.items.flatMap(item =>
                item.kind === 'announcement' ? [item.maturity] : []
            ),
        })),
        refresh
    );
    const chosen = groups.flatMap(({ wallet, center }) => {
        const items = select(wallet, center);
        return items.length > 0 ? [{ wallet, center, items }] : [];
    });
    // Watched rows this phone can act for, through a route proven on chain: of those with
    // something waiting, and the other sides of what waits.
    const { reachable, reachOf } = useWatchedRoutes(
        wallets,
        chosen.flatMap(({ wallet, items }) => [wallet.address, ...pendingPartiesOf(items)])
    );
    const signsHere = signsAtOnceBy(wallets, reachable);
    // The validators the rows name, by their network names.
    const validatorNames = useValidatorNames(
        chosen.flatMap(({ center, items }) =>
            items.flatMap(item => {
                const named = itemSubject(
                    item,
                    center.summaries.get(itemKey(item)),
                    center.view.account
                );
                return named ? factValidators([named]) : [];
            })
        )
    );

    return {
        groups: chosen.map(({ wallet, center, items }) => {
            const reach = reachOf(wallet.address);
            const viewOnly = !signsForRow(wallet, reachable);
            const blockNumber = center.view.blockNumber;
            const estimated = estimatedBlock(blockNumber, center.view.readAt, now);
            return {
                wallet,
                center,
                viewOnly,
                access: pendingAccess(viewOnly, reach),
                rows: orderPendingItems(items).map(item => {
                    const key = itemKey(item);
                    const known = center.callData.get(key)?.status === 'known';
                    const ours =
                        item.kind === 'announcement' && isOwnAnnouncement(center.ours, item);
                    const move = itemMove(item, {
                        blockNumber,
                        viewOnly,
                        callKnown: known && center.decoded.has(key),
                        ours,
                        signsHere,
                        atOnce: signsHere(publicKeyOf(wallet.address)),
                    });
                    const summary = center.summaries.get(key);
                    const checking = checkingAt(key, blockNumber);
                    const named = itemSubject(item, summary, center.view.account);
                    return {
                        item,
                        key,
                        move,
                        alarm:
                            item.kind === 'announcement' &&
                            !ours &&
                            (item.direction === 'incoming' || !viewOnly),
                        veto:
                            item.kind === 'announcement' && item.direction === 'incoming' && !ours,
                        kind: pendingKindOf(item, summary),
                        title: itemTitle(item, summary, center.decoded.get(key)),
                        badge: itemBadge(item, blockNumber, estimated, checking, move),
                        mark: itemMark(item, blockNumber, estimated),
                        line: itemLine(item, { blockNumber, estimated, checking }),
                        subject: named
                            ? { ...named, label: factLabel(named, labelOf, validatorNames) }
                            : null,
                    };
                }),
            };
        }),
    };
}
