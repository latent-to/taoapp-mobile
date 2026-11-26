/**
 * What a pure proxy still holds on chain — the bounded read set `kill_pure` is offered against
 * (§7.6): a pure that is killed can never sign again, so anything it holds is lost with it.
 * Read on one pinned block through the metadata codec, as the relations are (R-f).
 *
 * - `balance`: free TAO above the existential deposit, or any reserved or frozen. The deposit is
 *   what a keep-alive transfer must leave, so no withdrawal can take it; it stays on the address.
 * - `stake`: a staking hotkey listed for it (stake may sit behind it).
 * - `hotkeys`: a hotkey it owns.
 * - `subnet`: a subnet it owns.
 * - `lease`: a subnet lease it is the beneficiary or coldkey of, or holds shares in.
 * - `crowdloan`: a crowdloan it created, contributed to, or raises funds for.
 */
import {
    accountSs58,
    keysUnder,
    publicKeyOf,
    readAccountBalances,
    type PinnedStateReader,
    type PublicKeyHex,
} from './proxy-relations';
import { readProxyConstants } from './proxy-constants';

export type PureHolding = 'balance' | 'stake' | 'hotkeys' | 'subnet' | 'lease' | 'crowdloan';

const isSame = (value: unknown, account: PublicKeyHex) => {
    try {
        return typeof value === 'string' && publicKeyOf(value) === account;
    } catch {
        return false;
    }
};

/** Every holding of `pure` at the pinned block, in a fixed order; empty when it holds nothing. */
export async function readPureHoldings(
    reader: PinnedStateReader,
    pure: string
): Promise<PureHolding[]> {
    const account = publicKeyOf(pure);
    const address = accountSs58(account);
    const { storage } = reader;
    const [balances, single, owners, leases, crowdloans] = await Promise.all([
        readAccountBalances(reader, [account]),
        reader.getStorageBatch([
            storage.key('SubtensorModule', 'StakingHotkeys', address),
            storage.key('SubtensorModule', 'OwnedHotkeys', address),
        ]),
        keysUnder(reader, storage.key('SubtensorModule', 'SubnetOwner')),
        keysUnder(reader, storage.key('SubtensorModule', 'SubnetLeases')),
        keysUnder(reader, storage.key('Crowdloan', 'Crowdloans')),
    ]);
    const leaseIds = leases.map(key => storage.keyArgs('SubtensorModule', 'SubnetLeases', key)[0]);
    const crowdloanIds = crowdloans.map(key => storage.keyArgs('Crowdloan', 'Crowdloans', key)[0]);
    const shareKeys = leaseIds.map(id =>
        storage.key('SubtensorModule', 'SubnetLeaseShares', id, address)
    );
    const contributionKeys = crowdloanIds.map(id =>
        storage.key('Crowdloan', 'Contributions', id, address)
    );
    const values = await reader.getStorageBatch([
        ...owners,
        ...leases,
        ...crowdloans,
        ...shareKeys,
        ...contributionKeys,
    ]);
    const listed = (item: 'StakingHotkeys' | 'OwnedHotkeys') => {
        const raw = single.get(storage.key('SubtensorModule', item, address)) ?? null;
        if (raw === null) return false;
        const list = storage.value('SubtensorModule', item, raw);
        return Array.isArray(list) && list.length > 0;
    };

    const holdings: PureHolding[] = [];
    const balance = balances.get(account);
    const { existentialDeposit } = readProxyConstants(storage);
    if (
        !balance ||
        balance.free > existentialDeposit ||
        balance.reserved > 0n ||
        balance.frozen > 0n
    ) {
        holdings.push('balance');
    }
    if (listed('StakingHotkeys')) holdings.push('stake');
    if (listed('OwnedHotkeys')) holdings.push('hotkeys');
    if (
        owners.some(key =>
            isSame(
                storage.value('SubtensorModule', 'SubnetOwner', values.get(key) ?? null),
                account
            )
        )
    ) {
        holdings.push('subnet');
    }
    const leaseHeld = leases.some(key => {
        const lease = storage.value('SubtensorModule', 'SubnetLeases', values.get(key) ?? null) as
            { beneficiary?: unknown; coldkey?: unknown } | undefined;
        return isSame(lease?.beneficiary, account) || isSame(lease?.coldkey, account);
    });
    if (leaseHeld || shareKeys.some(key => (values.get(key) ?? null) !== null)) {
        holdings.push('lease');
    }
    const created = crowdloans.some(key => {
        const loan = storage.value('Crowdloan', 'Crowdloans', values.get(key) ?? null) as
            { creator?: unknown; target_address?: unknown } | undefined;
        // Created by it, or raising funds that would be sent to it.
        return isSame(loan?.creator, account) || isSame(loan?.target_address, account);
    });
    if (created || contributionKeys.some(key => (values.get(key) ?? null) !== null)) {
        holdings.push('crowdloan');
    }
    return holdings;
}
