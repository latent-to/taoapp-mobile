/**
 * The name a new account arrives with.
 *
 * Nobody wants to invent a name before they have an account, and an empty field asks them to.
 * The suggestion follows how many accounts the wallet already holds — the fourth account is
 * "Account 4" whatever the first three are called — and steps past any number already taken so
 * two accounts never end up wearing the same name.
 */

export function suggestAccountName(existingLabels: readonly string[]): string {
    const taken = new Set(existingLabels.map(label => label.trim().toLowerCase()));

    let number = existingLabels.length + 1;
    while (taken.has(`account ${number}`)) number += 1;

    return `Account ${number}`;
}

/** Ledger names follow the device derivation index, as in the extension. */
export function ledgerAccountLabel(accountIndex: number): string {
    return `Ledger ${accountIndex}`;
}
