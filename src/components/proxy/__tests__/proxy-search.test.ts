/**
 * The search for accounts this phone can act for, drawn with its hooks stood in: a found
 * account already watched here wears its own badge; an address of no account here wears none.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { encodeAddress } from '@polkadot/util-crypto';
import type { StoredWallet } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
let mockWallets: StoredWallet[];
const mockScan = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').colorPalettes.dark }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
// The polyfill reads native Platform constants this unit's react-native mock does not have.
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'Row' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({ AccountBadge: 'Badge' }));
// The Proxy marks come from the relations store, which is not this unit's.
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 0 }) }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => ({ wallets: mockWallets }) }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({}),
    registerNetworkKeyedCaches: () => undefined,
    networkCacheKey: (_scope: unknown, ...parts: string[]) => `here:${parts.join(',')}`,
    networkKeyIsFor: () => true,
}));
jest.mock('@/src/lib/proxy-scan', () => ({
    ...jest.requireActual('@/src/lib/proxy-scan'),
    scanForProxies: (...args: unknown[]) => mockScan(...args),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        getFinalizedBlockHash: async () => '0xblock',
        pinnedStateReader: async () => ({ genesisHash: '0xgenesis' }),
        getProxyFilterTable: async () => ({ types: [] }),
    }),
}));

import { ProxySearch } from '../ProxySearch';

function elements(node: any): any[] {
    if (node === null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const all = () => elements(mockHarness.output);
const withTestID = (id: string) => all().find(node => node.props?.testID === id);

const key = (fill: number) => `0x${fill.toString(16).padStart(2, '0').repeat(32)}`;
const ss58 = (fill: number) => encodeAddress(key(fill), 42);
const account = (id: string, source: StoredWallet['source'], fill: number): StoredWallet => ({
    id,
    label: id,
    source,
    address: ss58(fill),
    createdAt: '2026-10-01',
});
const own = account('own', 'created', 1);
const watched = account('watched', 'viewonly', 2);
const offer = (real: number) => ({
    real: key(real),
    via: { delegate: key(1), proxyType: 'Any', delay: 0 },
    hops: 1,
});

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockWallets = [own, watched];
    mockScan.mockReset();
});
afterEach(() => mockHarness.unmount());

it('badges a found account watched here as that account, and a stranger by none', async () => {
    mockScan.mockResolvedValue({
        blockHash: '0xblock',
        offers: [offer(2), offer(3)],
        complete: true,
    });
    mockHarness.render(() => ProxySearch({ onPick: jest.fn() }));
    await withTestID('find-proxies-start').props.onPress();
    await mockHarness.flush();
    const badges = all()
        .filter(node => node.type === 'Row')
        .map(node => [node.props.address, node.props.badge?.type, node.props.badge?.props]);
    expect(badges).toEqual([
        [watched.address, 'Badge', { wallet: watched, proxyMark: 'mark of watched' }],
        [ss58(3), undefined, undefined],
    ]);
});
