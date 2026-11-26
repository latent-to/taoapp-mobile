/**
 * An account's proxy picture on one finalized block: whom it made its proxies, what that
 * reserves, the announcements its proxies have open against it, its balance, and the runtime's
 * proxy types and constants — what Account details and the proxy operations are drawn from.
 */
import type { ProxyFilterTable } from './proxy-filters';
import { readProxyConstants, type ProxyConstants } from './proxy-constants';
import {
    publicKeyOf,
    readAccountBalances,
    readAnnouncements,
    readProxies,
    readRealPaysFeeConsents,
    type AccountProxies,
    type PinnedBalances,
    type PublicKeyHex,
} from './proxy-relations';
import type { RoutedSigningChain } from './routed-signing';

/** An announcement a proxy of the account made against it, not yet run or rejected. */
export interface OpenAnnouncement {
    readonly delegate: PublicKeyHex;
    readonly callHash: string;
    readonly height: number;
}

export interface AccountProxyState {
    readonly genesisHash: string;
    readonly blockHash: string;
    readonly account: PublicKeyHex;
    readonly proxies: AccountProxies;
    /** Its proxies it consented to pay the fees of (`RealPaysFeeConsentV1`). */
    readonly consents: ReadonlySet<PublicKeyHex>;
    readonly balance: PinnedBalances;
    /** Announcements its proxies have made against it and not yet run or rejected. */
    readonly openAnnouncements: number;
    /** The same, by the delegate that made them. */
    readonly openAnnouncementsBy: ReadonlyMap<PublicKeyHex, number>;
    /** The same, each one: what a refusal over them links to. */
    readonly announcementsOpen: readonly OpenAnnouncement[];
    readonly constants: ProxyConstants;
    readonly table: ProxyFilterTable | null;
}

export async function readAccountProxyState(
    chain: Pick<
        RoutedSigningChain,
        'getFinalizedBlockHash' | 'pinnedStateReader' | 'getProxyFilterTable'
    >,
    address: string,
    /** The block to read on, when the caller reads more on that same block. */
    at?: Awaited<ReturnType<RoutedSigningChain['pinnedStateReader']>>
): Promise<AccountProxyState> {
    const account = publicKeyOf(address);
    const reader = at ?? (await chain.pinnedStateReader(await chain.getFinalizedBlockHash()));
    const [lists, balances, table] = await Promise.all([
        readProxies(reader, [account]),
        readAccountBalances(reader, [account]),
        chain.getProxyFilterTable(),
    ]);
    const proxies = lists.get(account) ?? { relations: [], depositRao: 0n };
    const delegates = [...new Set(proxies.relations.map(relation => relation.delegate))];
    const [announced, consenting] =
        delegates.length > 0
            ? await Promise.all([
                  readAnnouncements(reader, delegates),
                  readRealPaysFeeConsents(
                      reader,
                      delegates.map(delegate => ({ real: account, delegate }))
                  ),
              ])
            : [new Map(), new Set<string>()];
    const openAnnouncementsBy = new Map<PublicKeyHex, number>();
    const announcementsOpen: OpenAnnouncement[] = [];
    for (const [delegate, pending] of announced) {
        const open = pending.announcements.filter(
            (entry: { real: PublicKeyHex }) => entry.real === account
        );
        if (open.length > 0) openAnnouncementsBy.set(delegate, open.length);
        for (const entry of open) {
            announcementsOpen.push({ delegate, callHash: entry.callHash, height: entry.height });
        }
    }
    return {
        genesisHash: reader.genesisHash,
        blockHash: reader.blockHash,
        account,
        proxies,
        consents: new Set(delegates.filter(delegate => consenting.has(`${account}:${delegate}`))),
        balance: balances.get(account) ?? { free: 0n, reserved: 0n, frozen: 0n },
        openAnnouncements: announcementsOpen.length,
        openAnnouncementsBy,
        announcementsOpen,
        constants: readProxyConstants(reader.storage),
        table,
    };
}
