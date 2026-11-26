/**
 * What an account is called on this phone: the name its row gives it, else its short address.
 * The one rule every screen names an account by — a key, a route, a call's counterpart — so an
 * address an account here has always reads as that account. A name comes only from this phone's
 * own rows, never from a call, a site or an identity.
 */
import { isSameAccount, truncateAddress } from './address-format';
import { accountSs58 } from './proxy-relations';
import type { StoredWallet } from '../types/wallet';

type Row = Pick<StoredWallet, 'address' | 'label'>;

/** The row's name for `account` (an ss58 address or a public key), or null when none has it. */
export function accountNameOf(rows: readonly Row[]): (account: string) => string | null {
    return account => rows.find(row => isSameAccount(row.address, account))?.label ?? null;
}

/**
 * `account` as this phone names it: its row's name, else its short ss58 address. Text that is no
 * account (a half-typed recipient) is only shortened — never a throw in a render.
 */
export function accountLabelOf(rows: readonly Row[]): (account: string) => string {
    const nameOf = accountNameOf(rows);
    return account => {
        const name = nameOf(account);
        if (name !== null) return name;
        try {
            return truncateAddress(accountSs58(account));
        } catch {
            return truncateAddress(account);
        }
    };
}
