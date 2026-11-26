/**
 * A field whose value is one of this phone's accounts (`AccountChoiceField`), and the field of
 * the account in view built on it (`ActiveAccountField`): the chosen account's row wears its
 * badge, a Ledger's state drawn in it only where that account signs what the screen sends, and
 * the field says its title, the account and the badge in words.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'AccountBadge',
    // Says what it is handed, so a test sees which badge the words were made from.
    accountBadgeSpeech: (badge: any) =>
        `${badge.wallet.source} ${badge.form} ${badge.proxyMark} ${badge.connected ?? '-'} ${badge.ledgerConnection ?? '-'}`,
}));
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `proxy-of-${wallet.id}`,
}));
const mockActive = { id: 'a', label: 'Alice', address: '5Alice', source: 'ledger' };
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ activeWallet: mockActive, isConnected: true, ledgerConnection: 'ready' }),
}));
const mockOpenAccountSheet = jest.fn();
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openAccountSheet: mockOpenAccountSheet }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
// One stable palette object: the style cache is keyed by its identity.
const mockColors = jest.requireActual('@/src/theme').default;
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

import type { StoredWallet } from '@/src/types/wallet';
const { AccountChoiceField } =
    require('../AccountChoiceField') as typeof import('../AccountChoiceField');
const { ActiveAccountField } =
    require('../ActiveAccountField') as typeof import('../ActiveAccountField');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const rowOf = (tree: unknown) => walk(tree).find(node => node.type === 'Row').props;

const alice = mockActive as StoredWallet;
const bob = { id: 'b', label: 'Bob', address: '5Bob', source: 'ledger' } as StoredWallet;
const field = (account: StoredWallet, signing?: boolean) =>
    AccountChoiceField({
        title: 'Delegate',
        account,
        placeholder: 'Choose',
        onPress: jest.fn(),
        signing,
        testID: 'field',
    });

describe('the chosen account’s badge in a field', () => {
    it('draws a Ledger’s state only for the account in view, where it signs', () => {
        const badge = (account: StoredWallet, signing?: boolean) => {
            const drawn = rowOf(field(account, signing)).badge;
            expect(drawn.type).toBe('AccountBadge');
            return drawn.props;
        };
        expect(badge(alice, true)).toEqual({
            wallet: alice,
            proxyMark: 'proxy-of-a',
            connected: true,
            ledgerConnection: 'ready',
        });
        // A field whose account signs nothing says only what it is.
        expect(badge(alice)).toEqual({ wallet: alice, proxyMark: 'proxy-of-a' });
        // Another account's badge never wears the connection of the account in view.
        expect(badge(bob, true)).toEqual({ wallet: bob, proxyMark: 'proxy-of-b' });
    });

    it('says its title, the account and the badge in words, from the badge it draws', () => {
        expect(rowOf(field(alice, true)).accessibilityLabel).toBe(
            'Delegate, Alice, ledger icon proxy-of-a true ready'
        );
        expect(rowOf(field(bob, true)).accessibilityLabel).toBe(
            'Delegate, Bob, ledger icon proxy-of-b - -'
        );
    });

    it('signs as the account in view in the field built on it, opening the switcher', () => {
        const element = ActiveAccountField({ title: 'Real account', testID: 'real' }) as any;
        const row = rowOf(element.type(element.props));
        expect(row.badge.props).toEqual({
            wallet: alice,
            proxyMark: 'proxy-of-a',
            connected: true,
            ledgerConnection: 'ready',
        });
        row.onPress();
        expect(mockOpenAccountSheet).toHaveBeenCalledWith({ view: 'switcher' });
    });
});
