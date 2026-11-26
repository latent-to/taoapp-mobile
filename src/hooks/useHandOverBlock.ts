/**
 * What a pure's menu says of its rows that sign as it, read when its menu opens: whether the chain
 * still holds it (`pureChainState`, the rule its removal uses) and why its page would refuse
 * "Transfer ownership" (`handOverBlocks`, the page's rule), so the menu never offers a step its
 * page refuses (2026-10-30). Read on the page's own read where its host has one (the
 * account's page), else here, on the finalized block. Undefined while it is read, while the pure is
 * still being created, or when it could not be read: the choice stays, and the page decides.
 */
import { useEffect, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { actsHere, handOverBlocks, type HandOverBlock } from '@/src/lib/account-operation';
import { pureChainState, type PureChainState } from '@/src/lib/chain-removal';
import { readAccountProxyState, type AccountProxyState } from '@/src/lib/proxy-account-state';
import { accountSs58, publicKeyOf } from '@/src/lib/proxy-relations';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';

export interface PureMenuRead {
    readonly gone: boolean;
    readonly blocks: readonly HandOverBlock[];
}

export function useHandOverBlock(input: {
    /** The pure whose menu is open; null while none is. */
    readonly address: string | null;
    /** The host's own read of it, where it has one: no second read. */
    readonly hostRead?: { readonly data: AccountProxyState | null };
    /** What waits through it in Pending, by the host's read; undefined while not read. */
    readonly waitingThrough?: number;
}): PureMenuRead | undefined {
    const { address, hostRead, waitingThrough } = input;
    const { generation } = useNetwork();
    const { wallets } = useWallet();
    const [state, setState] = useState<{
        address: string | null;
        generation?: number;
        read?: AccountProxyState;
        chain?: PureChainState;
    }>({ address: null });
    const given = hostRead?.data ?? null;
    const fromHost = hostRead !== undefined;
    const givenKey = given ? `${given.blockHash}:${given.proxies.relations.length}` : null;
    useEffect(() => {
        // A closed menu, another pure or another network forgets: opened again, it is read
        // again, never shown from before. The host's next read of the same pure keeps the last
        // verdict until it is judged.
        setState(current =>
            current.address === address && current.generation === generation
                ? current
                : { address, generation }
        );
        if (!address) return;
        // The host has not read it yet: nothing to judge by, and no read of its own.
        if (fromHost && (!given || given.account !== publicKeyOf(address))) return;
        let active = true;
        const client = getActiveSubtensorClient();
        (async () => {
            const read = given ?? (await readAccountProxyState(client, address));
            const chain = await pureChainState(client, address, read.proxies.relations.length);
            if (active) setState({ address, generation, read, chain });
        })().catch(error => {
            console.warn('[useHandOverBlock] could not read its proxies:', error);
        });
        return () => {
            active = false;
        };
        // `givenKey` stands for the host's read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [address, generation, fromHost, givenKey]);
    if (
        address === null ||
        state.address !== address ||
        state.generation !== generation ||
        !state.read ||
        !state.chain
    ) {
        return undefined;
    }
    if (state.chain === 'creating') return undefined;
    if (state.chain === 'gone') return { gone: true, blocks: [] };
    return {
        gone: false,
        blocks: handOverBlocks({
            relations: state.read.proxies.relations,
            actsHere: delegate => actsHere(wallets, accountSs58(delegate)),
            openAnnouncementsBy: state.read.openAnnouncementsBy,
            ...(waitingThrough !== undefined ? { waitingThrough } : {}),
        }),
    };
}
