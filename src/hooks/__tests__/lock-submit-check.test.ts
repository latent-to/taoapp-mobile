/**
 * The pre-sign check of a lock (`useLockSubmit`): everything the person reviewed is read again
 * from the chain right before the signature, and a change asks for a new look.
 */
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import type { SubmitLockInput } from '../useLockSubmit';
import { LockConditionsChangedError, type StakeLockSnapshot } from '@/src/lib/stake-locks';
import { SignatureCheckFailedError } from '@/src/lib/pending-transactions';

const HOT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ACCOUNT = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
const NETUID = 7;

let mockSnapshot: StakeLockSnapshot;
let mockFeeRao: bigint;
/** Owner by hotkey; a hotkey missing from it fails the read. */
let mockOwners: Record<string, string | null>;
const mockOwnerReads: string[][] = [];
let mockCheck: (() => Promise<void>) | null = null;
let mockStory: { to: string; lockStep?: string } | null = null;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useCallback: (fn: unknown) => fn,
    useContext: (context: string) => (context === 'subtensor' ? mockSubtensor : mockWallet),
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: 'subtensor' }));
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: 'wallet' }));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({
        signDirect: async (input: {
            check: () => Promise<void>;
            story: { to: string; lockStep?: string };
        }) => {
            mockCheck = input.check;
            mockStory = input.story;
            return { status: 'success' };
        },
    }),
}));
jest.mock('@/src/hooks/useSwapFee', () => ({
    combineMethods: (methods: unknown[]) => methods[0] ?? null,
}));
jest.mock('@/src/lib/routed-signing', () => ({ assertAccountFree: async () => undefined }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ generation: 1 }),
    isNetworkCacheScopeActive: () => true,
    isNetworkCacheScopeVerified: () => true,
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        getHeadBlockHash: async () => '0xhead',
        pinnedStateReader: async () => ({}),
    }),
    getActiveSubtensorClientBoundaryState: () => ({ generation: 1 }),
}));
jest.mock('@/src/lib/proxy-relations', () => ({
    readHotkeyOwners: async (_reader: unknown, hotkeys: string[]) => {
        mockOwnerReads.push(hotkeys);
        const { decodeAddress: decode } = jest.requireActual('@polkadot/util-crypto');
        const { u8aToHex: toHex } = jest.requireActual('@polkadot/util');
        return new Map(
            hotkeys.map(hotkey => {
                if (!(hotkey in mockOwners)) throw new Error('owner not read');
                return [toHex(decode(hotkey)), mockOwners[hotkey]];
            })
        );
    },
}));
jest.mock('@/src/lib/send-transfer', () => ({ spendableRao: () => 1_000_000_000n }));
jest.mock('@/src/lib/wallet-trade-capability', () => ({
    getTransactionSigningProfile: () => 'standard',
}));

const mockSubtensor = {
    getStakeLockSnapshot: async () => mockSnapshot,
    getAccountBalancesRaoStrict: async () => ({}),
    getExistentialDepositRao: async () => 500n,
    estimateFeeRao: async () => mockFeeRao,
    getAccountNonce: async () => 0,
    getBlockNumber: async () => 0,
    buildBatchAllMethod: (methods: unknown[]) => methods[0],
};
const mockWallet = {
    activeWallet: { id: 'w', address: ACCOUNT, source: 'mnemonic' },
    isAccountActive: () => true,
};

const { useLockSubmit } = require('../useLockSubmit');

function snapshot(lockHotkey: string | null): StakeLockSnapshot {
    return {
        kind: 'data',
        locks:
            lockHotkey === null
                ? []
                : [
                      {
                          netuid: NETUID,
                          hotkey: lockHotkey,
                          lockedMassRao: 5_000_000_000n,
                          convictionRao: 0n,
                          lastUpdateBlock: 0,
                      } as never,
                  ],
        perpetualFlags: new Map([[NETUID, false]]),
        availability: new Map([
            [
                NETUID,
                {
                    totalRao: 20_000_000_000n,
                    lockedRao: 5_000_000_000n,
                    availableRao: 15_000_000_000n,
                },
            ],
        ]),
        collateral: [],
        unlockRateBlocks: 934_866n,
        nominatorMinFactor: 0n,
        rootHold: null,
    } as StakeLockSnapshot;
}

/** Signs a lock as reviewed and hands back its pre-sign check. */
async function checkOf(input: Partial<SubmitLockInput> = {}): Promise<() => Promise<void>> {
    mockCheck = null;
    await useLockSubmit().submitLock({
        netuid: NETUID,
        targetHotkey: HOT,
        existingLockHotkey: HOT,
        amountRao: 1_000_000_000n,
        setPerpetual: undefined,
        reviewedPerpetual: false,
        reviewedOwnership: 'keeps',
        reviewedFeeRao: 100n,
        networkGeneration: 1,
        stakedPairs: [{ netuid: NETUID, hotkey: HOT }],
        labels: { subnet: 'Apex', validator: 'Opentensor', unit: 'α' },
        detachConfirmation: false,
        onStatus: () => undefined,
        ...input,
    });
    return mockCheck!;
}

const key = (hotkey: string) => u8aToHex(decodeAddress(hotkey));

beforeEach(() => {
    mockSnapshot = snapshot(HOT);
    mockFeeRao = 100n;
    mockOwners = { [HOT]: '0xa', [OTHER]: '0xa' };
    mockOwnerReads.length = 0;
});

describe('the check right before a lock is signed', () => {
    it('passes what still stands as reviewed, and asks no owner of a lock that stays put', async () => {
        const check = await checkOf();
        await expect(check()).resolves.toBeUndefined();
        expect(mockOwnerReads).toEqual([]);
    });

    it('reads both owners of a move and passes when the verdict holds', async () => {
        const check = await checkOf({ targetHotkey: OTHER, amountRao: 0n });
        await expect(check()).resolves.toBeUndefined();
        expect(mockOwnerReads.map(read => read.map(key))).toEqual([[key(HOT), key(OTHER)]]);
    });

    it('asks again when a move that kept the conviction would now reset it', async () => {
        mockOwners = { [HOT]: '0xa', [OTHER]: '0xb' };
        const check = await checkOf({ targetHotkey: OTHER, amountRao: 0n });
        await expect(check()).rejects.toThrow(
            new LockConditionsChangedError(
                'The validator changed owner. Check the move and confirm again.'
            )
        );
    });

    it('refuses a validator that lost its registration since the review', async () => {
        mockSnapshot = snapshot(null);
        mockOwners = { [OTHER]: null };
        const check = await checkOf({ targetHotkey: OTHER, existingLockHotkey: null });
        await expect(check()).rejects.toThrow(
            new LockConditionsChangedError('The validator is no longer registered. Choose another.')
        );
    });

    it('fails closed, as not checked, when the owners cannot be read', async () => {
        mockOwners = {};
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const check = await checkOf({ targetHotkey: OTHER, amountRao: 0n });
        await expect(check()).rejects.toBeInstanceOf(SignatureCheckFailedError);
        warn.mockRestore();
    });

    it('names a move that also switches the mode by both', async () => {
        await checkOf({ targetHotkey: OTHER, amountRao: 0n, setPerpetual: true });
        expect(mockStory).toMatchObject({ lockStep: 'move-mode', to: 'Opentensor, perpetual' });
        await checkOf({ targetHotkey: OTHER, amountRao: 0n });
        expect(mockStory).toMatchObject({ lockStep: 'move', to: 'Opentensor' });
        await checkOf({ amountRao: 0n, setPerpetual: true });
        expect(mockStory).toMatchObject({ lockStep: 'mode', to: 'Perpetual' });
    });

    it('asks again when the lock, the mode, the stake or the fee moved', async () => {
        mockSnapshot = snapshot(OTHER);
        await expect((await checkOf())()).rejects.toThrow('The lock changed on chain');
        mockSnapshot = { ...snapshot(HOT), perpetualFlags: new Map([[NETUID, true]]) } as never;
        await expect((await checkOf())()).rejects.toThrow('The lock mode changed on chain');
        mockSnapshot = snapshot(HOT);
        await expect((await checkOf({ amountRao: 16_000_000_000n }))()).rejects.toThrow(
            'The available stake changed'
        );
        mockFeeRao = 101n;
        await expect((await checkOf())()).rejects.toThrow('The network fee changed');
    });
});
