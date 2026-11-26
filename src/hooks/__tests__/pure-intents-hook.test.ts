/**
 * The poller that settles pure proxies being created (run by one host):
 * bound to the network it started on, letting go only of creations never sent, asking
 * again while any stays open, and only while the app is in front and unlocked.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
let mockAppState = 'active';
jest.mock('react-native', () => ({
    ...jest.requireActual('react-native'),
    AppState: {
        get currentState() {
            return mockAppState;
        },
        addEventListener: () => ({ remove: () => undefined }),
    },
}));
let mockLock: { status: string; session?: string } = { status: 'disabled' };
jest.mock('@/src/contexts/AppLockContext', () => ({ useAppLock: () => ({ state: mockLock }) }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 1 }) }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ reloadWallets: mockReload, wallets: [] }),
}));
const mockReload = jest.fn(async () => undefined);
let mockActive = true;
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: '0xg', generation: 1 }),
    isNetworkCacheScopeActive: () => mockActive,
}));
let mockIntents: unknown[] = [];
let mockReads = 0;
const mockUpdate = jest.fn(async () => undefined);
let mockIntentsKept: (() => void) | null = null;
let mockPures: Record<string, unknown> = {};
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadScopedRecoveryPackage: async () => ({ networks: { '0xg': { pureMetas: mockPures } } }),
    readIntents: async () => {
        mockReads += 1;
        return mockIntents;
    },
    updateIntent: (...args: unknown[]) => mockUpdate(...(args as [])),
    subscribeIntents: (listener: () => void) => {
        mockIntentsKept = listener;
        return () => {
            mockIntentsKept = null;
        };
    },
}));
jest.mock('@/src/lib/account-definitions', () => ({ keepPureProxyAccount: jest.fn() }));
jest.mock('uuid', () => ({ v4: () => 'id' }));
const mockSettleOpened = jest.fn();
jest.mock('@/src/lib/pure-creation', () => ({
    ...jest.requireActual('@/src/lib/pure-creation'),
    settleOpenedPureIntent: (...args: unknown[]) => mockSettleOpened(...args),
}));
const mockFind = jest.fn(async () => ({ status: 'unknown' }));
const mockClient = {
    getProxyFilterTable: async () => ({ types: [{ name: 'Any', index: 0 }] }),
    getFinalizedBlockHash: async () => '0xf',
    getBlockNumberForHash: async () => 2_000,
    findExtrinsicInRange: mockFind,
    getExtrinsicEvents: async () => [],
};
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockClient,
    getHistoricalSubtensorClient: () => null,
}));

const { usePureIntents } =
    require('@/src/hooks/usePureIntents') as typeof import('@/src/hooks/usePureIntents');

const SPAWNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const intent = (state: string, minutesAgo: number, extra: object = {}) => ({
    id: `int_${state.padEnd(24, '0').slice(0, 24)}`,
    kind: 'create-pure',
    state,
    createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    spawner: SPAWNER,
    label: 'Vault',
    proxyType: 'Any',
    index: 0,
    path: [],
    ...extra,
});

describe('the pure intents poller', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
        mockHarness = new ReactHookHarness();
        mockActive = true;
        mockIntents = [];
        mockPures = {};
        mockReads = 0;
        mockAppState = 'active';
        mockLock = { status: 'disabled' };
        jest.clearAllMocks();
    });
    afterEach(() => {
        mockHarness.unmount();
        jest.useRealTimers();
    });

    it('lets go of a creation never sent only after the hour, and only while still unsent', async () => {
        mockIntents = [intent('signing', 61), intent('submitted', 5)];
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        const [scope, , patch, onlyIf] = mockUpdate.mock.calls[0] as unknown as [
            { genesisHash: string },
            string,
            object,
            (kept: { state: string }) => boolean,
        ];
        expect([scope.genesisHash, patch]).toEqual(['0xg', { state: 'absent' }]);
        expect(onlyIf({ state: 'signing' })).toBe(true);
        expect(onlyIf({ state: 'submitted' })).toBe(false);

        jest.clearAllMocks();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockIntents = [intent('signing', 59)];
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('closes a creation a pure kept another way answers, and asks the chain nothing of it', async () => {
        const stuck = intent('opened', 5, {
            shareNeeded: true,
            signedValidity: { version: 1, firstValidBlock: 1_000, lastValidBlock: 1_063 },
        });
        mockIntents = [stuck];
        mockPures = {
            pure: {
                address: 'pure',
                spawner: SPAWNER,
                proxyType: 'Any',
                index: 0,
                height: 1_500,
                extIndex: 1,
                status: 'verified',
            },
        };
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockSettleOpened).not.toHaveBeenCalled();
        const [, id, patch, onlyIf] = mockUpdate.mock.calls[0] as unknown as [
            unknown,
            string,
            object,
            (kept: { state: string }) => boolean,
        ];
        expect([id, patch]).toEqual([stuck.id, { state: 'settled', pure: 'pure' }]);
        expect(onlyIf({ state: 'opened' })).toBe(true);
        expect(onlyIf({ state: 'absent' })).toBe(false);
    });

    it('stops following a signed creation on request, and never one still being signed', async () => {
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        const hook = mockHarness.output as {
            stopFollowing: (kept: never) => Promise<void>;
        };
        await hook.stopFollowing(intent('signing', 1) as never);
        expect(mockUpdate).not.toHaveBeenCalled();
        const stuck = intent('submitted', 90);
        await hook.stopFollowing(stuck as never);
        const [, id, patch, onlyIf] = mockUpdate.mock.calls[0] as unknown as [
            unknown,
            string,
            object,
            (kept: { state: string }) => boolean,
        ];
        expect([id, patch]).toEqual([stuck.id, { state: 'absent' }]);
        expect(onlyIf({ state: 'submitted' })).toBe(true);
        expect(onlyIf({ state: 'opened' })).toBe(true);
        expect(onlyIf({ state: 'settled' })).toBe(false);
    });

    it('closes only one of two creations with the one pure both could claim', async () => {
        const era = { version: 1, firstValidBlock: 1_000, lastValidBlock: 1_063 };
        const first = intent('opened', 9, {
            id: 'int_first',
            shareNeeded: true,
            signedValidity: era,
        });
        const second = intent('opened', 5, {
            id: 'int_second',
            shareNeeded: true,
            signedValidity: era,
        });
        mockIntents = [first, second];
        mockPures = {
            pure: {
                address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
                spawner: SPAWNER,
                proxyType: 'Any',
                index: 0,
                height: 1_500,
                extIndex: 1,
                status: 'verified',
            },
        };
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        const closed = (mockUpdate.mock.calls as unknown as [unknown, string, { state?: string }][])
            .filter(([, , patch]) => patch.state === 'settled')
            .map(([, id]) => id);
        expect(closed).toEqual(['int_first']);
    });

    it('never lets a settling pass overrule a state the person has changed', async () => {
        const opened = intent('opened', 5, {
            waitsOn: {
                kind: 'multisig',
                multisig: SPAWNER,
                callHash: '0xab',
                when: { height: 1_990, index: 1 },
            },
        });
        mockIntents = [opened];
        mockSettleOpened.mockImplementation(
            async (deps: { update: (patch: object) => Promise<void> }) => {
                await deps.update({ state: 'settled' });
                return 'settled';
            }
        );
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        const onlyIf = (
            mockUpdate.mock.calls[0] as unknown as [
                unknown,
                unknown,
                unknown,
                (kept: { state: string }) => boolean,
            ]
        )[3];
        expect(onlyIf({ state: 'opened' })).toBe(true);
        expect(onlyIf({ state: 'absent' })).toBe(false);
    });

    it('writes nothing once the network it started on is gone', async () => {
        mockIntents = [intent('signing', 61)];
        mockActive = false;
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).not.toHaveBeenCalled();
        expect(mockFind).not.toHaveBeenCalled();
    });

    it('hands an opened creation to its capture, bound to the network it started on', async () => {
        const opened = intent('opened', 5, {
            waitsOn: {
                kind: 'multisig',
                multisig: SPAWNER,
                callHash: '0xab',
                when: { height: 1_990, index: 1 },
            },
            lastSeen: 1_990,
        });
        mockIntents = [opened];
        mockSettleOpened.mockImplementation(
            async (deps: { update: (patch: object) => Promise<void> }) => {
                await deps.update({ lastSeen: 2_000 });
                return 'settled';
            }
        );
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockSettleOpened).toHaveBeenCalledTimes(1);
        const [deps, passed] = mockSettleOpened.mock.calls[0] as [
            {
                chain: {
                    finalizedHeight: () => Promise<number>;
                    proxyTypeIndexOf: (name: string) => number | null;
                };
                keep: (created: never) => unknown;
                update: (patch: object) => Promise<void>;
            },
            { id: string },
        ];
        expect(passed.id).toBe(opened.id);
        // Its writes land under the genesis it was read on; a settled one reloads the rows.
        expect(mockUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ genesisHash: '0xg' }),
            opened.id,
            { lastSeen: 2_000 },
            expect.any(Function)
        );
        expect(await deps.chain.finalizedHeight()).toBe(2_000);
        expect(deps.chain.proxyTypeIndexOf('Any')).toBe(0);
        expect(mockReload).toHaveBeenCalledTimes(1);
        // Another network now: nothing it finds is kept or written.
        mockActive = false;
        expect(() => deps.keep({} as never)).toThrow('The network changed.');
        expect(() => deps.update({ lastSeen: 1 })).toThrow('The network changed.');
    });

    it('a capture that fails settles nothing and reloads nothing', async () => {
        mockIntents = [
            intent('opened', 5, {
                waitsOn: {
                    kind: 'multisig',
                    multisig: SPAWNER,
                    callHash: '0xab',
                    when: { height: 1_990, index: 1 },
                },
                lastSeen: 1_990,
            }),
        ];
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockSettleOpened.mockRejectedValue(new Error('node gone'));
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockSettleOpened).toHaveBeenCalledTimes(1);
        expect(mockReload).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('[usePureIntents] could not capture:', expect.any(Error));
        warn.mockRestore();
    });

    it('asks again while a creation stays open, and not once none is', async () => {
        mockIntents = [
            intent('submitted', 1, {
                extrinsicHash: '0xab',
                signedValidity: { version: 1, firstValidBlock: 1_990, lastValidBlock: 2_053 },
            }),
        ];
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockFind).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(15_000);
        await mockHarness.flush();
        expect(mockFind).toHaveBeenCalledTimes(2);
        // Nothing open any more: no further asking.
        mockIntents = [];
        await jest.advanceTimersByTimeAsync(15_000);
        await mockHarness.flush();
        const asked = mockFind.mock.calls.length;
        await jest.advanceTimersByTimeAsync(60_000);
        await mockHarness.flush();
        expect(mockFind.mock.calls.length).toBe(asked);
    });

    it('settles every spawner’s creations on the network, not one page’s', async () => {
        const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        mockIntents = [
            intent('signing', 61),
            intent('signing', 62, { spawner: OTHER, id: `int_${'b'.repeat(24)}` }),
        ];
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).toHaveBeenCalledTimes(2);
    });

    it('reads nothing while the app is locked or behind another, and starts once it is not', async () => {
        mockIntents = [intent('signing', 61)];
        mockLock = { status: 'enabled', session: 'locked' };
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).not.toHaveBeenCalled();
        mockHarness.unmount();

        mockHarness = new ReactHookHarness();
        mockLock = { status: 'enabled', session: 'unlocked' };
        mockAppState = 'background';
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).not.toHaveBeenCalled();
        mockHarness.unmount();

        mockHarness = new ReactHookHarness();
        mockAppState = 'active';
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
    });

    it('finishes a run its own move signals, then reads again', async () => {
        // The store tells every listener of a move, this poller's own among them, and React
        // renders before the run goes on.
        mockUpdate.mockImplementationOnce(async () => {
            mockIntents = [];
            mockIntentsKept?.();
            await mockHarness.flush();
        });
        mockIntents = [intent('signing', 61)];
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        await mockHarness.flush();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
        // Not cut short: what it settled is listed.
        expect(mockReload).toHaveBeenCalledTimes(1);
        // Its two reads, then one more for the move it was told of.
        expect(mockReads).toBe(3);
    });

    it('reads again as soon as a creation is kept, with nothing open before', async () => {
        mockHarness.render(() => usePureIntents());
        await mockHarness.flush();
        expect(mockUpdate).not.toHaveBeenCalled();
        mockIntents = [intent('signing', 61)];
        mockIntentsKept?.();
        await mockHarness.flush();
        expect(mockUpdate).toHaveBeenCalledTimes(1);
    });
});
