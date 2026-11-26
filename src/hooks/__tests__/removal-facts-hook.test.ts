/**
 * What a removal view is said by, gathered when it opens: never held up past
 * `REMOVAL_FACTS_CHAIN_MS`, never by a file that does not read; why "This phone and chain" cannot
 * run, by the rule its operation page signs by, read fresh; and the proxy records a removal
 * takes, as `removeWallets` takes them.
 */
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import { u8aToHex } from '@polkadot/util';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { StoredWallet } from '@/src/types/wallet';

let mockHarness: ReactHookHarness<any>;
let mockWallets: StoredWallet[] = [];
let mockDurable: StoredWallet[] = [];
let mockFinalized: () => Promise<string> = async () => '0xfinal';
let mockProxies = new Map<string, { relations: unknown[] }>();
// What the head holds, where it differs from the final block.
let mockHeadProxies: Map<string, { relations: unknown[] }> | null = null;
let mockPackage: () => Promise<unknown> = async () => null;
let mockDurableRelations: Record<string, unknown[]> = {};
let mockScope = {
    generation: 1,
    genesisHash: '0xaa',
    backendIdentity: 'none',
    customSessionId: null as string | null,
    persistence: 'persistent' as 'persistent' | 'memory-only',
};
let mockSessionRelations: unknown[] = [];
let mockRoutes = true;
const mockPlanRoute = jest.fn();
const mockGiveUp = jest.fn();
const mockCheckKill = jest.fn();

let mockReachable: ReadonlySet<string> = new Set();
const mockRoutesRead = jest.fn<void, [readonly unknown[]]>();
jest.mock('@/src/hooks/useWatchedRoutes', () => ({
    useWatchedRoutes: (rows: readonly unknown[]) => {
        mockRoutesRead(rows);
        return {
            reachable: mockReachable,
            reachableKey: [...mockReachable].sort().join(','),
            reachOf: () => 'none',
        };
    },
}));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({
        profile: { id: 'testnet' },
        generation: 1,
        capabilities: { directProxyFilters: mockRoutes },
    }),
}));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({ planRoute: mockPlanRoute }),
}));
// The rule itself is pinned in chain-removal.test.ts; here, that the view asks it.
jest.mock('@/src/lib/chain-removal', () => ({
    giveUpCheck: (...args: unknown[]) => mockGiveUp(...args),
    checkKill: (...args: unknown[]) => mockCheckKill(...args),
    // Gone or not, by the one rule the menu uses too.
    pureChainState: (...args: unknown[]) =>
        jest.requireActual('@/src/lib/chain-removal').pureChainState(...args),
}));
jest.mock('@/src/contexts/PureIntentsContext', () => ({
    usePureIntentsOf: () => ({ intents: [] }),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: mockWallets, walletsDurable: mockDurable }),
}));
jest.mock('@/src/lib/wallet-store', () => ({
    isSessionRow: (id: string) => mockWallets.find(wallet => wallet.id === id)?.ephemeral === true,
}));
let mockDevKeeps = false;
jest.mock('@/src/lib/dev-accounts', () => ({ devAccountKeeps: async () => mockDevKeeps }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
}));
const mockHead = jest.fn(async () => '0xhead');
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        getFinalizedBlockHash: () => mockFinalized(),
        getHeadBlockHash: () => mockHead(),
        pinnedStateReader: async (hash: string) => ({ hash }),
    }),
}));
jest.mock('@/src/lib/proxy-relations', () => ({
    ...jest.requireActual('@/src/lib/proxy-relations'),
    readProxies: async (reader: { hash: string }, addresses: string[]) => {
        const { publicKeyOf } = jest.requireActual('@/src/lib/proxy-relations');
        const lists = reader.hash === '0xhead' && mockHeadProxies ? mockHeadProxies : mockProxies;
        return new Map(
            addresses.map(address => [
                publicKeyOf(address),
                lists.get(address) ?? { relations: [] },
            ])
        );
    },
}));
let mockOwnCalls: unknown[] = [];
// The reading itself is pinned in pending-center.test.ts (`announcedBy`); here, that it is asked.
let mockAnnouncers: { multisig: string; operation: string; announces: string | null }[] = [];
const mockAnnouncedBy = jest.fn();
jest.mock('@/src/lib/own-announcers', () => ({
    announcedByOwnOperations: async (_reader: unknown, _scope: unknown, own: unknown) => {
        mockAnnouncedBy(own);
        return mockAnnouncers;
    },
}));
// The proof itself is pinned in routed-signing.test.ts; here, what the view asks of it.
let mockProve: (request: { target: string; wallets: readonly StoredWallet[] }) => {
    proven: boolean;
    refusal?: string;
} = () => ({ proven: true });
jest.mock('@/src/lib/routed-signing', () => ({
    proveRoutes: async (_chain: unknown, request: never) => mockProve(request),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadRecoveryPackage: () => mockPackage(),
    // The network in view's package, as the menu reads it: the same file here.
    loadScopedRecoveryPackage: () => mockPackage(),
    ownPreimageRefs: async () => mockOwnCalls,
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    relationsLoaded: async () => undefined,
    relationshipsForExport: async () => mockDurableRelations,
    relationshipsNow: () => mockSessionRelations,
    relationsTokenOf: (scope: unknown) => scope,
}));

const { REMOVAL_FACTS_CHAIN_MS, useRemovalFacts } =
    require('@/src/hooks/useRemovalFacts') as typeof import('@/src/hooks/useRemovalFacts');

const bytes = (byte: number) => new Uint8Array(32).fill(byte);
const ss58 = (byte: number) => encodeAddress(bytes(byte), 42);
const hex = (byte: number) => u8aToHex(bytes(byte));
const row = (byte: number, over: Partial<StoredWallet> = {}): StoredWallet => ({
    id: `w${byte}`,
    label: `W${byte}`,
    source: 'viewonly',
    address: ss58(byte),
    createdAt: '2026-10-01T00:00:00.000Z',
    ...over,
});
const key = row(1, { source: 'created' });
// An account this phone acts for (Uuii): its proxy kind, by its descriptor.
const actAs = row(2, { signer: { v: 1, kind: 'delegated' } });
const pure = row(3, { signer: { v: 1, kind: 'pure_proxy' } });
const relation = (delegate: number) => ({ delegate: hex(delegate), proxyType: 'Any', delay: 0 });
const kept = (real: string, delegate: string) => ({
    id: `proxy:${real}:${delegate}`,
    kind: 'proxy',
    realAddress: real,
    delegateAddress: delegate,
    proxyType: 'Any',
    delay: 0,
    createdAt: '2026-10-01T00:00:00.000Z',
    // Found on chain by a read: what "the chain keeps them" may say.
    verified: true,
    realPaysFee: false,
});

async function facts(account: StoredWallet) {
    mockHarness.render(() => useRemovalFacts(account, true, new Map()));
    return mockHarness.flush();
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockWallets = [key, actAs, pure];
    mockDurable = [key, actAs, pure];
    mockFinalized = async () => '0xfinal';
    mockProxies = new Map();
    mockHeadProxies = null;
    mockPackage = async () => null;
    mockDurableRelations = {};
    mockSessionRelations = [];
    mockScope = { ...mockScope, customSessionId: null, persistence: 'persistent' };
    mockRoutes = true;
    mockProve = () => ({ proven: true });
    mockOwnCalls = [];
    mockAnnouncers = [];
    mockAnnouncedBy.mockReset();
    mockGiveUp.mockReset().mockResolvedValue({ blocks: [] });
    mockCheckKill.mockReset().mockResolvedValue({ meta: null, blocks: [], announcement: null });
});
afterEach(() => mockHarness.unmount());

describe('a multisig’s open operations that announce a call', () => {
    it('says the announced call only this phone holds goes with it, before it is removed', async () => {
        const signatories = [key.address, ss58(8)];
        const address = deriveMultisigAddress(signatories, 2);
        const multisig = row(7, {
            label: 'M',
            address,
            signer: { v: 1, kind: 'multisig', signatories, threshold: 2 },
        });
        const me = u8aToHex(decodeAddress(address));
        mockWallets = [key, multisig];
        mockDurable = mockWallets;
        const open = `0x${'0a'.repeat(32)}`;
        const shared = `0x${'0b'.repeat(32)}`;
        const send = `0x${'0c'.repeat(32)}`;
        mockOwnCalls = [
            { kind: 'multisig', multisig: multisig.address, callHash: open },
            { kind: 'multisig', multisig: multisig.address, callHash: shared },
            // Only the first one's announced call was kept by this phone.
            { kind: 'announcement', callHash: send },
        ];
        mockAnnouncers = [
            { multisig: me, operation: open, announces: send },
            { multisig: me, operation: shared, announces: `0x${'0d'.repeat(32)}` },
        ];
        const operation = (callHash: string) => ({
            kind: 'multisig-op',
            multisig: me,
            threshold: 2,
            signatories: [hex(1), hex(8)],
            operation: {
                callHash,
                when: { height: 1, index: 0 },
                depositRao: 1n,
                depositor: hex(1),
                approvals: [],
            },
        });
        const views = new Map([
            [multisig.id, { items: [operation(open), operation(shared)] }],
        ]) as never;
        mockHarness.render(() => useRemovalFacts(multisig, true, views));
        const out = (await mockHarness.flush()).facts;
        expect(mockAnnouncedBy).toHaveBeenCalledWith(mockOwnCalls.slice(0, 2));
        expect(out?.announcedOnlyHere).toBe(1);
    });
});

describe('the rows a key’s removal leaves view only', () => {
    it('names a watched row the phone signs for only through this key, by the proof Send reads', async () => {
        // K → D → W: the phone signs for D and W through K alone; X it reaches by no route.
        const d = row(4, { label: 'D' });
        const w = row(5, { label: 'W' });
        const x = row(6, { label: 'X' });
        mockWallets = [key, d, w, x];
        mockDurable = mockWallets;
        mockProve = ({ target, wallets }) =>
            target !== x.address && wallets.some(wallet => wallet.address === key.address)
                ? { proven: true }
                : { proven: false, refusal: 'no-route' };
        const out = (await facts(key)).facts;
        expect(out?.viewOnlyAfter).toEqual(['D', 'W']);
    });
});

describe('why "This phone and chain" cannot run, by its page’s rule', () => {
    it('asks a proxy account’s give-up check, as its page checks it', async () => {
        const announcement = { link: { kind: 'list' }, verb: 'reject' };
        mockGiveUp.mockResolvedValue({ blocks: ['last-controller', 'announcing'], announcement });
        const out = (await facts(actAs)).facts;
        expect(out?.chainBlocks).toEqual(['last-controller', 'announcing']);
        // Its open announcement travels with it: where its way out leads, and who clears it.
        expect(out?.chainAnnouncement).toEqual(announcement);
        expect(mockGiveUp).toHaveBeenCalledWith({
            account: actAs,
            wallets: mockWallets,
            planRoute: mockPlanRoute,
            signsAtOnce: expect.any(Function),
        });
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockGiveUp.mockResolvedValue({ blocks: [] });
        expect((await facts(actAs)).facts?.chainBlocks).toEqual([]);
    });

    it('reads the routes only while open, and names the clearer again once they come in', async () => {
        mockReachable = new Set();
        mockRoutesRead.mockClear();
        mockHarness.render(() => useRemovalFacts(actAs, false, new Map()));
        expect(mockRoutesRead).toHaveBeenLastCalledWith([]);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        const before = { link: { kind: 'list' }, verb: null };
        mockGiveUp.mockResolvedValue({ blocks: ['announcing'], announcement: before });
        expect((await facts(actAs)).facts?.chainAnnouncement).toEqual(before);
        // The watched rows Pending signs for come in: read again with them.
        const after = { link: { kind: 'list' }, verb: 'reject' };
        mockGiveUp.mockResolvedValue({ blocks: ['announcing'], announcement: after });
        mockReachable = new Set([actAs.address]);
        mockHarness.render();
        const out = await mockHarness.flush();
        expect(out.facts?.chainAnnouncement).toEqual(after);
        expect(mockGiveUp).toHaveBeenCalledTimes(2);
        mockReachable = new Set();
    });

    it('says what this phone holds before the chain’s step is known', async () => {
        // The give-up check never answers: removing it from this phone waits on nothing of it.
        mockGiveUp.mockReturnValue(new Promise(() => undefined));
        const out = await facts(actAs);
        expect(out.facts).not.toBeNull();
        expect(out.facts).not.toHaveProperty('chainBlocks');
    });

    it('asks a pure with proxies left its kill check, and says every block', async () => {
        mockProxies.set(pure.address, { relations: [relation(1)] });
        mockCheckKill.mockResolvedValue({ meta: null, blocks: ['balance', 'stake'] });
        expect((await facts(pure)).facts?.chainBlocks).toEqual(['balance', 'stake']);
        expect(mockCheckKill).toHaveBeenCalledWith(pure.address, mockPlanRoute, mockWallets);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockCheckKill.mockResolvedValue({ meta: null, blocks: [] });
        expect((await facts(pure)).facts?.chainBlocks).toEqual([]);
    });

    it('says a pure the chain holds no proxy for is gone, whatever its kill check says', async () => {
        mockProxies.set(pure.address, { relations: [] });
        mockCheckKill.mockResolvedValue({ meta: null, blocks: ['balance'] });
        expect((await facts(pure)).facts?.chainBlocks).toEqual(['gone']);
    });

    it('says a gone pure from its first read, its kill check not yet answered', async () => {
        mockProxies.set(pure.address, { relations: [] });
        mockCheckKill.mockReturnValue(new Promise(() => undefined));
        expect((await facts(pure)).facts?.chainBlocks).toEqual(['gone']);
    });

    it('does not judge a pure created a moment ago, held on the head before it is final', async () => {
        // Neither gone nor blocked by a finalized block that does not hold it yet: its page decides.
        mockProxies.set(pure.address, { relations: [] });
        mockHeadProxies = new Map([[pure.address, { relations: [relation(1)] }]]);
        mockCheckKill.mockResolvedValue({ meta: null, blocks: ['proxies-changed'] });
        expect((await facts(pure)).facts).not.toHaveProperty('chainBlocks');
    });

    it('says it could not check, never gone, where the head did not read', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockProxies.set(pure.address, { relations: [] });
        mockHead.mockRejectedValueOnce(new Error('node gone'));
        const out = await facts(pure);
        expect(out.failed).toBe(true);
        expect(out.facts).not.toHaveProperty('chainBlocks');
    });

    it('is not asked where the network does not sign through proxies', async () => {
        mockRoutes = false;
        expect((await facts(actAs)).facts).not.toHaveProperty('chainBlocks');
        expect(mockGiveUp).not.toHaveBeenCalled();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockProxies.set(pure.address, { relations: [relation(1)] });
        expect((await facts(pure)).facts).not.toHaveProperty('chainBlocks');
        expect(mockCheckKill).not.toHaveBeenCalled();
    });

    it('says a gone pure on any network, signing through proxies or not', async () => {
        mockRoutes = false;
        mockProxies.set(pure.address, { relations: [] });
        expect((await facts(pure)).facts?.chainBlocks).toEqual(['gone']);
    });

    it('leaves the choice open when its check fails, the rest of the facts standing', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockGiveUp.mockRejectedValue(new Error('node gone'));
        const out = await facts(actAs);
        expect(out.facts).not.toHaveProperty('chainBlocks');
        expect(out.failed).toBe(false);
    });
});

describe('a removal view never held up', () => {
    afterEach(() => jest.useRealTimers());

    it('says what this phone holds once the chain runs past its bound', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        mockFinalized = () => new Promise(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockHarness.render(() => useRemovalFacts(pure, true, new Map()));
        expect((await mockHarness.flush()).facts).toBeNull();
        jest.advanceTimersByTime(REMOVAL_FACTS_CHAIN_MS);
        const out = await mockHarness.flush();
        expect(out.failed).toBe(true);
        expect(out.facts).not.toBeNull();
        // Not known: the chain's choice stays one.
        expect(out.facts).not.toHaveProperty('chainBlocks');
    });

    it('says its facts with a file that does not read', async () => {
        mockPackage = async () => {
            throw new Error('Unknown recovery package schema');
        };
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const out = await facts(pure);
        expect(out.facts).not.toBeNull();
        expect(out.failed).toBe(true);
    });
});

describe('the proxy records a removal takes', () => {
    it('counts both sides on every stored network for the last stored row of its address', async () => {
        mockDurableRelations = {
            '0xaa': [kept(actAs.address, key.address), kept(key.address, ss58(7))],
            '0xbb': [kept(ss58(8), actAs.address), { broken: true }],
        };
        expect((await facts(actAs)).facts?.relationRecords).toBe(2);
    });

    it('counts no relation the chain no longer holds: of those, the chain keeps nothing', async () => {
        mockDurableRelations = {
            '0xaa': [
                kept(actAs.address, key.address),
                { ...kept(ss58(8), actAs.address), verified: false },
                // A backup's row no read has found yet: nothing is known of it on chain.
                { ...kept(ss58(9), actAs.address), verified: undefined },
            ],
        };
        expect((await facts(actAs)).facts?.relationRecords).toBe(1);
    });

    it('counts none while another stored row of its address keeps them', async () => {
        mockDurable = [key, actAs, { ...actAs, id: 'twin' }];
        mockDurableRelations = { '0xaa': [kept(actAs.address, key.address)] };
        expect((await facts(actAs)).facts?.relationRecords).toBe(0);
    });

    it('counts none while a dev account switched on keeps its address', async () => {
        mockDevKeeps = true;
        mockDurableRelations = { '0xaa': [kept(actAs.address, key.address)] };
        expect((await facts(actAs)).facts?.relationRecords).toBe(0);
        mockDevKeeps = false;
    });

    it('counts a stored row’s records in the session in view too', async () => {
        mockScope = { ...mockScope, customSessionId: 'custom-s', persistence: 'memory-only' };
        mockSessionRelations = [kept(actAs.address, ss58(6))];
        mockDurableRelations = { '0xaa': [kept(actAs.address, key.address)] };
        expect((await facts(actAs)).facts?.relationRecords).toBe(2);
    });

    it('counts a session row’s own session alone, and never calls it the last', async () => {
        const session = { ...actAs, id: 'session', ephemeral: true as const };
        mockWallets = [session];
        mockDurable = [key];
        mockScope = { ...mockScope, customSessionId: 'custom-s', persistence: 'memory-only' };
        mockSessionRelations = [kept(actAs.address, key.address)];
        mockDurableRelations = { '0xaa': [kept(actAs.address, ss58(7))] };
        const out = await facts(session);
        expect(out.facts?.relationRecords).toBe(1);
        expect(out.facts?.isLastAccount).toBe(false);
    });
});
