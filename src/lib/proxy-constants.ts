/**
 * What proxies, announcements and multisig operations cost and how many fit, read from the
 * runtime's own metadata — never written down here, so a runtime that changes a deposit is
 * priced by its own numbers. Every amount is rao, exact.
 */
import type { SubtensorStorageCodec } from './subtensor-storage-codec';

export interface ProxyConstants {
    readonly proxyDepositBase: bigint;
    readonly proxyDepositFactor: bigint;
    readonly announcementDepositBase: bigint;
    readonly announcementDepositFactor: bigint;
    readonly multisigDepositBase: bigint;
    readonly multisigDepositFactor: bigint;
    readonly existentialDeposit: bigint;
    readonly maxProxies: number;
    readonly maxPending: number;
    readonly maxSignatories: number;
}

const amount = (value: unknown, what: string): bigint => {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
    throw new Error(`${what} is not an amount`);
};

const count = (value: unknown, what: string): number => {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
    throw new Error(`${what} is not a count`);
};

export function readProxyConstants(codec: Pick<SubtensorStorageCodec, 'constant'>): ProxyConstants {
    const read = (pallet: string, name: string) => codec.constant(pallet, name);
    return {
        proxyDepositBase: amount(read('Proxy', 'ProxyDepositBase'), 'ProxyDepositBase'),
        proxyDepositFactor: amount(read('Proxy', 'ProxyDepositFactor'), 'ProxyDepositFactor'),
        announcementDepositBase: amount(
            read('Proxy', 'AnnouncementDepositBase'),
            'AnnouncementDepositBase'
        ),
        announcementDepositFactor: amount(
            read('Proxy', 'AnnouncementDepositFactor'),
            'AnnouncementDepositFactor'
        ),
        multisigDepositBase: amount(read('Multisig', 'DepositBase'), 'DepositBase'),
        multisigDepositFactor: amount(read('Multisig', 'DepositFactor'), 'DepositFactor'),
        existentialDeposit: amount(read('Balances', 'ExistentialDeposit'), 'ExistentialDeposit'),
        maxProxies: count(read('Proxy', 'MaxProxies'), 'MaxProxies'),
        maxPending: count(read('Proxy', 'MaxPending'), 'MaxPending'),
        maxSignatories: count(read('Multisig', 'MaxSignatories'), 'MaxSignatories'),
    };
}
