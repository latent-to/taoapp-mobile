/**
 * What granting a proxy type hands over beyond its name (§10.4, §3.3) — the facts the red sheet
 * states on every review of a grant, read from the chain's own filter for that type. Pure.
 *
 * - `full-control`: the type allows every call the account could make itself.
 * - `announce-bypass`: it allows `Proxy.announce`, so the delegate can announce a call for any
 *   delayed relation of this account and run it later under that relation's filter alone.
 * - `consent-griefing`: it allows `Proxy.set_real_pays_fee`, so the delegate can switch off this
 *   account's consent to pay the fees of any of its delegates.
 * - `derivative-accounts`: it allows `Utility.as_derivative`, so the delegate can act as this
 *   account's derivative accounts too.
 * - `grants-proxies`: it allows `Proxy.add_proxy`, so the delegate can give this account more
 *   proxies (of types it holds), which stay after the delegate itself is removed.
 * - `preimage-holds`: it allows `Preimage.note_preimage`, so the delegate can lock this account's
 *   TAO in preimage deposits.
 * - `threshold-bypass`: the account is a multisig — one delegate acts without its approvals.
 *
 * A call the type allows only under a constraint (an amount below a limit) still counts: the
 * delegate can make it.
 */
import type { ProxyTypeFilter } from './proxy-filters';

export type GrantRisk =
    | 'full-control'
    | 'announce-bypass'
    | 'consent-griefing'
    | 'derivative-accounts'
    | 'grants-proxies'
    | 'preimage-holds'
    | 'threshold-bypass';

/** Whether a type's own filter lets any form of `pallet.call` through. */
export function typeReaches(type: ProxyTypeFilter, pallet: string, call: string): boolean {
    if (type.deprecated) return false;
    if (type.mode.kind === 'allow-all') return true;
    return type.mode.calls.some(entry => entry.pallet === pallet && entry.call === call);
}

/** The risks of granting `type` on an account; in the order the red sheet states them. */
export function grantRisks(
    type: ProxyTypeFilter,
    account: { readonly isMultisig: boolean }
): GrantRisk[] {
    const risks: GrantRisk[] = [];
    if (!type.deprecated && type.mode.kind === 'allow-all') risks.push('full-control');
    if (typeReaches(type, 'Proxy', 'announce')) risks.push('announce-bypass');
    if (typeReaches(type, 'Proxy', 'set_real_pays_fee')) risks.push('consent-griefing');
    if (typeReaches(type, 'Utility', 'as_derivative')) risks.push('derivative-accounts');
    if (typeReaches(type, 'Proxy', 'add_proxy')) risks.push('grants-proxies');
    if (typeReaches(type, 'Preimage', 'note_preimage')) risks.push('preimage-holds');
    if (account.isMultisig && !type.deprecated) risks.push('threshold-bypass');
    return risks;
}
