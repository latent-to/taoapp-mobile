/**
 * The chain a removal's verdict is read from (`awaitRemovalVerdict`): the active client, the
 * account's proxy list read at a given block.
 */
import { publicKeyOf, readProxies } from './proxy-relations';
import type { RemovalChain } from './removal-cleanup';
import { getActiveSubtensorClient } from './subtensor-client-owner';

export function removalChain(address: string): RemovalChain {
    const client = getActiveSubtensorClient();
    const account = publicKeyOf(address);
    return {
        finalizedHeight: async () =>
            (await client.getBlockNumberForHash(await client.getFinalizedBlockHash())) ?? 0,
        blockNumber: hash => client.getBlockNumberForHash(hash),
        blockHashAt: height => client.getBlockHashAt(height),
        events: receipt => client.getExtrinsicEvents(receipt),
        proxiesAt: async hash =>
            (await readProxies(await client.pinnedStateReader(hash), [account])).get(account),
        wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    };
}
