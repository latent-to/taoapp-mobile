import { offersWalletTrade, resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import type { StoredWallet, WalletSource } from '@/src/types/wallet';

function wallet(source: WalletSource): StoredWallet {
    return {
        id: source,
        label: source,
        source,
        address: '5Example',
        createdAt: '2026-08-18T00:00:00Z',
    };
}

describe('resolveWalletTradeCapability', () => {
    it('requires connection when no account is selected', () => {
        expect(
            resolveWalletTradeCapability({
                activeWallet: null,
                address: null,
                isConnected: false,
            })
        ).toBe('connect');
    });

    it('requires reconnect for a disconnected Ledger account', () => {
        expect(
            resolveWalletTradeCapability({
                activeWallet: wallet('ledger'),
                address: null,
                isConnected: false,
            })
        ).toBe('reconnect');
    });

    it('keeps a selected view-only account non-trading', () => {
        expect(
            resolveWalletTradeCapability({
                activeWallet: wallet('viewonly'),
                address: '5Example',
                isConnected: true,
            })
        ).toBe('view-only');
    });

    it('fails closed while the active account and connected address do not match', () => {
        expect(
            resolveWalletTradeCapability({
                activeWallet: wallet('created'),
                address: '5PreviousAccount',
                isConnected: true,
            })
        ).toBe('connect');
    });

    it('requires reconnect when the Ledger session still holds the previous account address', () => {
        expect(
            resolveWalletTradeCapability({
                activeWallet: wallet('ledger'),
                address: '5PreviousAccount',
                isConnected: true,
            })
        ).toBe('reconnect');
    });

    it.each(['created', 'imported', 'ledger'] as const)(
        'allows a connected %s account to trade',
        source => {
            expect(
                resolveWalletTradeCapability({
                    activeWallet: wallet(source),
                    address: '5Example',
                    isConnected: true,
                })
            ).toBe('ready');
        }
    );
});

describe('an account a key here reaches through a route', () => {
    it('trades by its route once the route is proven, and stays view-only until then', () => {
        const input = { activeWallet: wallet('viewonly'), address: '5Example', isConnected: true };
        expect(resolveWalletTradeCapability({ ...input, routed: true })).toBe('routed');
        expect(resolveWalletTradeCapability({ ...input, routed: false })).toBe('view-only');
        expect(resolveWalletTradeCapability(input)).toBe('view-only');
    });

    it('leaves an account with its own key as it is, route or not', () => {
        expect(
            resolveWalletTradeCapability({
                activeWallet: wallet('created'),
                address: '5Example',
                isConnected: true,
                routed: true,
            })
        ).toBe('ready');
    });

    it('offers Buy and Sell on a routed account', () => {
        const network = { directStake: true, directTrade: true };
        expect(offersWalletTrade('routed', network, 1)).toBe(true);
        expect(offersWalletTrade('view-only', network, 1)).toBe(false);
    });
});
