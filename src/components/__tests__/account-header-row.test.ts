/**
 * The account header pinned over the Wallet page: the active account's identicon at the size
 * the theme names for an account row's mark beside two lines of text, and the balance only
 * once it is handed one.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'SubstrateIdenticon',
}));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'AccountBadge',
    // Says what it is handed, so a test sees which badge the words were made from.
    accountBadgeSpeech: (badge: any) =>
        `${badge.wallet.source} ${badge.form} ${badge.proxyMark ?? '-'} ${badge.connected ?? '-'}`,
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({ GroundFill: 'GroundFill' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `proxy-of-${wallet.id}`,
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        activeWallet: { id: 'a', label: 'Alice', address: '5Alice', source: 'ledger' },
        isConnected: true,
        ledgerConnection: 'ready',
    }),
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

const { AccountHeaderRow } = require('../AccountHeaderRow') as typeof import('../AccountHeaderRow');
const { accountRowIconSize } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

describe('the account header', () => {
    it('wears the active account’s identicon at the account row’s mark size', () => {
        const row = AccountHeaderRow({ onPress: jest.fn() });
        const identicon = walk(row).find(node => node.type === 'SubstrateIdenticon');
        expect(identicon.props).toEqual({ value: '5Alice', size: accountRowIconSize });
    });

    it('states the balance only once it is handed one', () => {
        const figures = (balance: string | null) =>
            walk(AccountHeaderRow({ onPress: jest.fn(), balance }))
                .filter(node => node.type === 'AmountText')
                .map(node => node.props.children);
        expect(figures(null)).toEqual([]);
        expect(figures('12.0000 τ')).toEqual(['12.0000 τ']);
    });
});

describe('the account header’s badge', () => {
    const header = (signing?: boolean) => AccountHeaderRow({ onPress: jest.fn(), signing }) as any;
    const badge = (signing?: boolean) =>
        walk(header(signing)).find(node => node.type === 'AccountBadge').props;

    it('draws a Ledger’s state only on a screen where the account signs', () => {
        expect(badge()).toEqual({
            wallet: expect.objectContaining({ id: 'a' }),
            proxyMark: 'proxy-of-a',
            form: 'icon',
        });
        expect(badge(true)).toEqual({
            wallet: expect.objectContaining({ id: 'a' }),
            proxyMark: 'proxy-of-a',
            connected: true,
            ledgerConnection: 'ready',
            form: 'icon',
        });
    });

    it('draws it beside the address as icons, and says it in words as the header’s value', () => {
        const row = header(true);
        expect(badge(true).form).toBe('icon');
        expect(row.props.accessibilityLabel).toBe('Choose account');
        expect(row.props.accessibilityValue).toEqual({
            text: 'Alice, ledger icon proxy-of-a true',
        });
        expect(header().props.accessibilityValue).toEqual({
            text: 'Alice, ledger icon proxy-of-a -',
        });
    });
});
