/**
 * Where the app opens.
 *
 * The choice is one of the tabs, or `Auto` — which is not a tab but a rule: open
 * where there is something to see. With no accounts saved, a wallet screen is an
 * empty promise and the market is the app's own front page; with an account, even
 * one only being watched, the wallet is what was opened for.
 *
 * The stored value outlives the tabs it was written against, so decoding is where
 * renamed and retired pages are answered for — in memory, without rewriting the
 * preference, so nothing is lost if a page ever comes back.
 */

/** A tab the app can open on. */
export type StartTab = 'Metrics' | 'Subnets' | 'Swap' | 'Wallet';

export type DefaultPage = 'Auto' | StartTab;

export const DEFAULT_PAGE_OPTIONS: readonly DefaultPage[] = [
    'Auto',
    'Metrics',
    'Subnets',
    'Swap',
    'Wallet',
];

const START_TABS: readonly string[] = DEFAULT_PAGE_OPTIONS.filter(page => page !== 'Auto');

/** Pages that were renamed or folded into another tab, and what they mean now. */
const RENAMED_PAGES: Record<string, StartTab> = {
    // The market screen was called Market before it was called Metrics.
    Market: 'Metrics',
    // The portfolio's every part now lives in the wallet.
    Portfolio: 'Wallet',
};

export function decodeDefaultPage(stored: unknown): DefaultPage {
    if (typeof stored !== 'string') return 'Auto';
    if (stored === 'Auto') return 'Auto';
    if (START_TABS.includes(stored)) return stored as StartTab;
    // Anything else — a page that is no longer a tab, like Savant — goes back to Auto.
    return RENAMED_PAGES[stored] ?? 'Auto';
}

/**
 * The tab to open on. An explicit choice always wins — `Auto` is a choice to let
 * the accounts decide, not a fallback for one.
 */
export function resolveStartTab(page: DefaultPage, hasAccounts: boolean): StartTab {
    if (page !== 'Auto') return page;
    return hasAccounts ? 'Wallet' : 'Metrics';
}
