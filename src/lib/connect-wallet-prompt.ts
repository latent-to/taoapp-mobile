/**
 * The way to an account, where something needs one: the app is the wallet, so nothing here
 * says "connect a wallet". With no account yet it offers to add one; with accounts but none
 * chosen for this, it offers to choose one.
 */
export function accountPromptLabel(walletCount: number): 'Add account' | 'Choose account' {
    return walletCount > 0 ? 'Choose account' : 'Add account';
}

/**
 * What a form's button says while there is no account it can act with — none yet, none
 * chosen, or a Ledger not connected. It names the state; the prompt under it names the way
 * out ("Add account", "Choose account", "Connect Ledger"), so the two never disagree.
 */
export const ACCOUNT_NEEDED_LABEL = 'Account needed';

/**
 * Where the prompt leads: the switcher for saved accounts, or the AddAccount page for
 * first-timers. Mode-independent — Lite and Pro share one flow.
 */
export function resolveConnectWalletDestination(walletCount: number): 'switcher' | 'add' {
    return walletCount > 0 ? 'switcher' : 'add';
}
