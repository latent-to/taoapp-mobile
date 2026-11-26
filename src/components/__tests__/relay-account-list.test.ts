/**
 * The MEV relay's accounts, drawn with one setup.
 *
 * The personal MEV relay may be a dev account while Developer mode shows it, like any account
 * whose key is here. Hidden, the choice that named it reads as gone.
 *
 * The TAOApp relay row says one line about itself. Where the network has no relay, that line
 * says why, and the row cannot be chosen — no mark beside it.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { StoredWallet } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
let mockWallets: StoredWallet[];
let mockPreference = {
    enabled: true,
    mode: 'external',
    personalRelayWalletId: null as string | null,
};
const mockSetPreference = jest.fn();
// The network's own relay: none unless a test gives it one.
let mockRelay: { feeRao: bigint } | null = null;
const mockColors = { text: {}, background: {}, border: {}, status: {}, accent: {} };
// The chain client: none unless a test hands the list one to read balances from.
let mockSubtensor: { getBalanceRaoStrict: (address: string) => Promise<bigint> } | null = null;

// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...a: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
    useContext: () => mockSubtensor,
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Image: 'Image',
    Text: 'Text',
    View: 'View',
}));
jest.mock('@/src/components/ui/AccountListDivider', () => ({
    AccountListDivider: 'AccountListDivider',
}));
jest.mock('@/src/components/ui/AccountListRow', () => ({
    AccountListRow: 'AccountListRow',
}));
// Drawn as a plain element, so an identicon the list drew itself would be seen in its tree.
jest.mock('@/src/components/ui/SubstrateIdenticon', () => ({
    SubstrateIdenticon: 'SubstrateIdenticon',
}));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenBackButton: 'ScreenBackButton' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'AccountBadge',
    BadgePill: 'BadgePill',
}));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ BalanceSkeleton: 'BalanceSkeleton' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('@/src/contexts/MevPreferenceContext', () => ({
    useMevPreference: () => ({ preference: mockPreference, setPreference: mockSetPreference }),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: { id: 'testnet', relay: mockRelay }, capabilities: {} }),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: mockWallets, activeWallet: mockWallets[0] }),
}));
jest.mock('@/src/backendless/features', () => ({
    hasTaoAppRelay: () => mockRelay !== null,
    offers: () => true,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('../../../assets/icon.png', () => 'app-icon');
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: jest.fn() }) }));

import { RelayAccountList } from '../RelayAccountList';
import { useMevSetup } from '@/src/hooks/useMevSetup';
import { RELAY_NOT_HERE } from '@/src/backendless/wording';

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
/** Every element in a tree, those handed down in any prop (an avatar, a badge) included. */
function everyElement(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(everyElement);
    if (!('type' in node && 'props' in node)) return [];
    return [node, ...Object.values(node.props ?? {}).flatMap(everyElement)];
}
const accountRows = () =>
    elements(mockHarness.output)
        .filter(node => node.type === 'AccountListRow')
        .map(node => node.props.testID as string)
        .filter(id => id !== 'mev-relay-account-none');

const account = (id: string, source: StoredWallet['source'], address: string): StoredWallet => ({
    id,
    label: id,
    source,
    address,
    createdAt: '2026-10-01',
});
const kept = account('kept', 'created', '5Kept');
const alice = account('dev-alice', 'dev', '5Alice');

beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockWallets = [kept, alice, account('watched', 'viewonly', '5Watched')];
    mockPreference = { enabled: true, mode: 'external', personalRelayWalletId: null };
    mockRelay = null;
    mockSubtensor = null;
});

afterEach(() => mockHarness.unmount());

it('offers a shown dev account as the relay, beside the accounts kept here', () => {
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    expect(accountRows()).toEqual(['mev-relay-account-dev-alice', 'mev-relay-account-kept']);
});

it('offers a shown dev account even when it is the only one that signs', () => {
    mockWallets = [alice];
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    expect(accountRows()).toEqual(['mev-relay-account-dev-alice']);
});

it('relays through a dev account chosen while it is shown', () => {
    mockPreference = { enabled: true, mode: 'personal', personalRelayWalletId: 'dev-alice' };
    mockHarness.render(() => useMevSetup(kept.address));
    expect(mockHarness.output.personalRelay).toEqual({
        walletId: 'dev-alice',
        address: alice.address,
        label: 'dev-alice',
    });
    expect(mockHarness.output.relayAccount).not.toBe('removed');
});

it('reads a relay choice naming a dev account as gone once it is hidden', () => {
    mockWallets = [kept, account('watched', 'viewonly', '5Watched')];
    mockPreference = { enabled: true, mode: 'personal', personalRelayWalletId: 'dev-alice' };
    mockHarness.render(() => useMevSetup(kept.address));
    expect(mockHarness.output.personalRelay).toBeNull();
    expect(mockHarness.output.relayAccount).toBe('removed');
});

it('draws the accounts flat: the shared row, one divider between rows', () => {
    mockWallets = [kept, alice, account('second', 'imported', '5Second')];
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    const drawn = elements(mockHarness.output).filter(
        node => node.type === 'AccountListRow' || node.type === 'AccountListDivider'
    );
    // The relay service heads its own group; the accounts follow, a divider between each.
    expect(drawn.map(node => node.props.testID ?? node.type)).toEqual([
        'mev-relay-account-none',
        'mev-relay-account-dev-alice',
        'AccountListDivider',
        'mev-relay-account-kept',
        'AccountListDivider',
        'mev-relay-account-second',
    ]);
    expect(drawn.every(node => node.props.variant === undefined)).toBe(true);
    // The identicon is the shared row's: no identicon drawn by the list, in a prop or a child.
    expect(
        everyElement(mockHarness.output).filter(node => node.type === 'SubstrateIdenticon')
    ).toEqual([]);
});

it('orders the accounts by name, whatever order or kind the wallet holds them in', () => {
    const named = (id: string, label: string, source: StoredWallet['source']) => ({
        ...account(id, source, `5${id}`),
        label,
    });
    mockWallets = [
        named('z', 'Zed', 'created'),
        named('d', 'Mid', 'dev'),
        named('a', 'amy', 'imported'),
        named('w', 'Bob', 'viewonly'),
    ];
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    expect(accountRows()).toEqual([
        'mev-relay-account-a',
        'mev-relay-account-d',
        'mev-relay-account-z',
    ]);
});

// The shared row draws the badge before the address (account-list-row-a11y).
it('hands each row its account’s badge, its Proxy mark included', () => {
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    const badges = elements(mockHarness.output)
        .filter(
            node => node.type === 'AccountListRow' && node.props.testID !== 'mev-relay-account-none'
        )
        .map(node => node.props.badge);
    expect(badges.map(badge => [badge?.type, badge?.props.wallet, badge?.props.proxyMark])).toEqual(
        [
            ['AccountBadge', alice, 'mark of dev-alice'],
            ['AccountBadge', kept, 'mark of kept'],
        ]
    );
});

it('marks the TAOApp relay with the app’s icon, in the shared round mark', () => {
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    const relay = elements(mockHarness.output).find(
        node => node.props?.testID === 'mev-relay-account-none'
    );
    const { AccountListMark } = jest.requireActual('../ui/AccountListMark');
    const mark = relay.props.avatar.type(relay.props.avatar.props);
    expect(mark.type).toBe(AccountListMark);
    expect(mark.props).toEqual({ image: 'app-icon' });
});

it('offers an account as the relay from the floor up, judged on the rao the chain read', async () => {
    const { MIN_RELAY_BALANCE_RAO } = jest.requireActual('@/src/lib/swap/mev-mode');
    const held: Record<string, bigint> = {
        [kept.address]: MIN_RELAY_BALANCE_RAO - 1n,
        [alice.address]: MIN_RELAY_BALANCE_RAO,
    };
    mockSubtensor = { getBalanceRaoStrict: async address => held[address] };
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    await mockHarness.flush();
    const row = (id: string) =>
        elements(mockHarness.output).find(node => node.props?.testID === id)!.props;
    const warned = (id: string) =>
        elements(row(id).trailing).some(
            node => node.type === 'BadgePill' && node.props.label === 'Insufficient balance'
        );
    expect(row('mev-relay-account-kept').disabled).toBe(true);
    expect(warned('mev-relay-account-kept')).toBe(true);
    expect(row('mev-relay-account-dev-alice').disabled).toBe(false);
    expect(warned('mev-relay-account-dev-alice')).toBe(false);
});

it('keeps an account whose balance could not be read on offer: unknown is not broke', async () => {
    mockSubtensor = {
        getBalanceRaoStrict: async () => {
            throw new Error('node unreachable');
        },
    };
    mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
    await mockHarness.flush();
    const unread = elements(mockHarness.output).find(
        node => node.props?.testID === 'mev-relay-account-kept'
    )!.props;
    expect(unread.disabled).toBe(false);
});

describe('the TAOApp relay row', () => {
    const relayRow = () =>
        elements(mockHarness.output).find(node => node.props?.testID === 'mev-relay-account-none')
            .props;
    beforeEach(() => {
        mockWallets = [];
    });

    it('without a relay: one caption line saying why, the row greyed, nothing else', () => {
        mockRelay = null;
        mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
        const row = relayRow();
        expect(row.label).toBe('TAOApp relay');
        expect(row.caption).toBe(RELAY_NOT_HERE);
        expect(row.note).toBeUndefined();
        expect(row.trailing).toBeUndefined();
        expect(row.disabled).toBe(true);
        expect(row.accessibilityState).toEqual({ selected: true, disabled: true });
    });

    it('with a relay: the fee on the right, and the row chosen as before', () => {
        mockRelay = { feeRao: 1_000_000n };
        mockHarness.render(() => RelayAccountList({ onChosen: jest.fn() }));
        const row = relayRow();
        expect(row.caption).toBe('Encrypted delivery');
        expect(row.note).toBeUndefined();
        expect(row.trailing.type).toBe('AmountText');
        expect(row.disabled).toBe(false);
        expect(row.accessible).toBeUndefined();
    });
});
