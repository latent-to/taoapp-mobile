import { TAO_NETWORK_PROFILES, type TaoNetworkProfile } from '@/src/config/tao-network';
import {
    getActiveSubtensorClient,
    getActiveSubtensorClientBoundaryState,
    getActiveSubtensorClientState,
    initializeActiveSubtensorClient,
    isActiveSubtensorClientGeneration,
    NetworkSwitchBlockedError,
    NetworkSwitchConsistencyError,
    SubtensorClientCoordinator,
} from '../subtensor-client-owner';
import type { SubtensorWSClient } from '../subtensor-ws-client';

const fakeClient = (genesisHash: string, connectError?: Error) =>
    ({
        connect: jest.fn(async () => {
            if (connectError) throw connectError;
        }),
        disconnect: jest.fn(),
        retire: jest.fn(),
        getVerifiedGenesisHash: jest.fn(() => genesisHash),
        getSessionGenesisHash: jest.fn(() => genesisHash),
        probeCustomRuntimeCapabilities: jest.fn(async () => ({
            account: true,
            receive: true,
            send: true,
            stake: true,
            trade: true,
        })),
    }) as unknown as SubtensorWSClient;

describe('Subtensor active-client coordinator', () => {
    const finney = TAO_NETWORK_PROFILES.finney;
    const testnet = TAO_NETWORK_PROFILES.testnet;
    let foreground = true;
    let unlocked = true;
    let idle = true;

    beforeAll(() => {
        initializeActiveSubtensorClient(finney);
    });

    beforeEach(() => {
        foreground = true;
        unlocked = true;
        idle = true;
    });

    const coordinator = (
        candidate: SubtensorWSClient,
        persist: (profile: TaoNetworkProfile) => Promise<void> = async () => undefined,
        customCandidate: SubtensorWSClient = candidate,
        onRetireProfile: (profile: TaoNetworkProfile) => void = () => undefined
    ) =>
        new SubtensorClientCoordinator(
            {
                isForeground: () => foreground,
                isUnlocked: () => unlocked,
                isTransactionIdle: () => idle,
            },
            persist,
            () => candidate,
            () => customCandidate,
            onRetireProfile
        );

    it('cleans a failed candidate and preserves the old active client', async () => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(testnet.expectedGenesisHash, new Error('offline'));
        await expect(coordinator(candidate).switchNetwork(testnet)).rejects.toThrow('offline');
        expect(candidate.disconnect as jest.Mock).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClient()).toBe(old);
    });

    it('preserves the old client when persistence fails after verification', async () => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(testnet.expectedGenesisHash);
        await expect(
            coordinator(candidate, async () => {
                throw new Error('storage failed');
            }).switchNetwork(testnet)
        ).rejects.toThrow('storage failed');
        expect(candidate.disconnect as jest.Mock).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClient()).toBe(old);
    });

    it('rechecks guards after verification and rejects a wrong verified identity', async () => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(testnet.expectedGenesisHash);
        (candidate.connect as jest.Mock).mockImplementation(async () => {
            unlocked = false;
        });
        const persist = jest.fn(async () => undefined);
        await expect(coordinator(candidate, persist).switchNetwork(testnet)).rejects.toBeInstanceOf(
            NetworkSwitchBlockedError
        );
        expect(persist).not.toHaveBeenCalled();
        expect(candidate.disconnect).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClient()).toBe(old);

        unlocked = true;
        const wrong = fakeClient(finney.expectedGenesisHash);
        await expect(coordinator(wrong, persist).switchNetwork(testnet)).rejects.toThrow(
            'does not match selected network'
        );
        expect(wrong.disconnect).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClient()).toBe(old);
    });

    it.each([
        ['background', () => (foreground = false)],
        ['locked', () => (unlocked = false)],
        ['transaction-active', () => (idle = false)],
    ])('rejects %s switching before candidate construction/persistence', async (_name, block) => {
        block();
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(testnet.expectedGenesisHash);
        const persist = jest.fn(async () => undefined);
        await expect(coordinator(candidate, persist).switchNetwork(testnet)).rejects.toBeInstanceOf(
            NetworkSwitchBlockedError
        );
        expect(candidate.connect).not.toHaveBeenCalled();
        expect(persist).not.toHaveBeenCalled();
        expect(getActiveSubtensorClient()).toBe(old);
    });

    it.each([
        ['background', () => (foreground = false)],
        ['locked', () => (unlocked = false)],
        ['transaction-active', () => (idle = false)],
    ])('rolls persistence back when %s changes at the promotion boundary', async (_name, block) => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(testnet.expectedGenesisHash);
        let releasePersistence!: () => void;
        const persistenceStarted = new Promise<void>(resolve => {
            releasePersistence = resolve;
        });
        let releaseTarget!: () => void;
        const targetPersistence = new Promise<void>(resolve => {
            releaseTarget = resolve;
        });
        const persist = jest.fn(async (_profile: TaoNetworkProfile) => {
            if (persist.mock.calls.length === 1) {
                releasePersistence();
                await targetPersistence;
            }
        });
        const switching = coordinator(candidate, persist).switchNetwork(testnet);
        await persistenceStarted;
        block();
        releaseTarget();

        await expect(switching).rejects.toBeInstanceOf(NetworkSwitchBlockedError);
        expect(persist.mock.calls.map(([profile]) => profile.id)).toEqual(['testnet', 'finney']);
        expect(candidate.disconnect).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClient()).toBe(old);
    });

    it('keeps the old runtime and reports a typed consistency error when rollback fails', async () => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(testnet.expectedGenesisHash);
        const persist = jest.fn(async (_profile: TaoNetworkProfile) => {
            if (persist.mock.calls.length === 1) {
                unlocked = false;
                return;
            }
            throw new Error('rollback failed');
        });

        await expect(coordinator(candidate, persist).switchNetwork(testnet)).rejects.toBeInstanceOf(
            NetworkSwitchConsistencyError
        );
        expect(persist.mock.calls.map(([profile]) => profile.id)).toEqual(['testnet', 'finney']);
        expect(candidate.disconnect).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClient()).toBe(old);
    });

    it('serializes an opposing target and re-evaluates it after the first promotion', async () => {
        const testnetCandidate = fakeClient(testnet.expectedGenesisHash);
        const finneyCandidate = fakeClient(finney.expectedGenesisHash);
        let releaseConnect!: () => void;
        const connectStarted = new Promise<void>(resolve => {
            (testnetCandidate.connect as jest.Mock).mockImplementation(
                () =>
                    new Promise<void>(release => {
                        releaseConnect = release;
                        resolve();
                    })
            );
        });
        const persist = jest.fn(async (_profile: TaoNetworkProfile) => undefined);
        const instance = new SubtensorClientCoordinator(
            {
                isForeground: () => foreground,
                isUnlocked: () => unlocked,
                isTransactionIdle: () => idle,
            },
            persist,
            profile => (profile.id === 'testnet' ? testnetCandidate : finneyCandidate)
        );

        const toTestnet = instance.switchNetwork(testnet);
        await connectStarted;
        const backToFinney = instance.switchNetwork(finney);
        releaseConnect();
        await toTestnet;
        expect(isActiveSubtensorClientGeneration(testnetCandidate, 2)).toBe(true);
        await backToFinney;

        expect(isActiveSubtensorClientGeneration(testnetCandidate, 2)).toBe(false);
        expect(isActiveSubtensorClientGeneration(finneyCandidate, 3)).toBe(true);
        expect(testnetCandidate.connect).toHaveBeenCalledTimes(1);
        expect(finneyCandidate.connect).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClientState().networkId).toBe('finney');
        expect(persist.mock.calls.map(([profile]) => profile.id)).toEqual(['testnet', 'finney']);
    });

    it('promotes the same verified candidate, increments generation, and closes old once', async () => {
        const old = getActiveSubtensorClient();
        const oldGeneration = getActiveSubtensorClientState().generation;
        const oldRetire = jest.spyOn(old, 'retire');
        const candidate = fakeClient(testnet.expectedGenesisHash);
        const persist = jest.fn(async () => undefined);
        await coordinator(candidate, persist).switchNetwork(testnet);
        expect(persist).toHaveBeenCalledWith(testnet);
        expect(getActiveSubtensorClient()).toBe(candidate);
        expect(getActiveSubtensorClientState()).toEqual({
            networkId: 'testnet',
            generation: oldGeneration + 1,
        });
        expect(oldRetire).toHaveBeenCalledTimes(1);
        expect(candidate.disconnect).not.toHaveBeenCalled();
    });

    it('restores exactly Finney when a known switch guard fails from Custom entered via Testnet', async () => {
        expect(getActiveSubtensorClientState().networkId).toBe('testnet');
        const customCandidate = fakeClient(`0x${'44'.repeat(32)}`);
        const finneyCandidate = fakeClient(finney.expectedGenesisHash);
        const persist = jest.fn(async (_profile: TaoNetworkProfile) => {
            if (persist.mock.calls.length === 2) unlocked = false;
        });
        const instance = new SubtensorClientCoordinator(
            {
                isForeground: () => foreground,
                isUnlocked: () => unlocked,
                isTransactionIdle: () => idle,
            },
            persist,
            () => finneyCandidate,
            () => customCandidate
        );

        await instance.switchCustomRpc({
            endpoint: 'ws://127.0.0.1:9944',
            sessionId: 'testnet-custom-rollback',
        });
        const activeCustom = getActiveSubtensorClient();

        await expect(instance.switchNetwork(finney)).rejects.toBeInstanceOf(
            NetworkSwitchBlockedError
        );
        expect(getActiveSubtensorClient()).toBe(activeCustom);
        expect(getActiveSubtensorClientState().networkId).toBe('custom');
        expect(persist.mock.calls.map(([profile]) => profile.id)).toEqual([
            'finney',
            'finney',
            'finney',
        ]);

        unlocked = true;
        await coordinator(fakeClient(finney.expectedGenesisHash)).switchNetwork(finney);
    });

    it('rejects a Custom candidate whose strict read probe fails before persistence', async () => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(`0x${'55'.repeat(32)}`);
        (candidate.probeCustomRuntimeCapabilities as jest.Mock).mockRejectedValue(
            new Error('Custom RPC is not a compatible Bittensor/Subtensor runtime.')
        );
        const persist = jest.fn(async () => undefined);

        await expect(
            coordinator(candidate, persist, candidate).switchCustomRpc({
                endpoint: 'wss://incompatible.example',
                sessionId: 'strict-read-failure',
            })
        ).rejects.toThrow('not a compatible Bittensor/Subtensor runtime');

        expect(persist).not.toHaveBeenCalled();
        expect(getActiveSubtensorClient()).toBe(old);
        expect(candidate.disconnect).toHaveBeenCalledTimes(1);
    });

    it('promotes a probed custom session while persisting only the Finney restart fallback', async () => {
        const old = getActiveSubtensorClient();
        const oldRetire = jest.spyOn(old, 'retire');
        const genesisHash = `0x${'11'.repeat(32)}`;
        const candidate = fakeClient(genesisHash);
        const persist = jest.fn(async () => undefined);
        const instance = coordinator(candidate, persist, candidate);

        await instance.switchCustomRpc({
            endpoint: 'ws://127.0.0.1:9944',
            sessionId: 'session-custom',
        });

        expect(persist).toHaveBeenCalledTimes(1);
        expect(persist).toHaveBeenCalledWith(finney);
        expect(persist).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'custom' }));
        expect(candidate.connect).toHaveBeenCalledTimes(1);
        expect(candidate.probeCustomRuntimeCapabilities).toHaveBeenCalledTimes(1);
        expect(oldRetire).toHaveBeenCalledTimes(1);
        expect(getActiveSubtensorClientBoundaryState()).toMatchObject({
            networkId: 'custom',
            verifiedGenesisHash: genesisHash,
            profile: {
                persistence: 'memory-only',
                customSession: {
                    sessionId: 'session-custom',
                    endpoint: 'ws://127.0.0.1:9944',
                    verifiedGenesisHash: genesisHash,
                },
            },
        });
    });

    it('disposes the retired custom session store when returning to a known network', async () => {
        const customProfile = getActiveSubtensorClientBoundaryState().profile!;
        const candidate = fakeClient(finney.expectedGenesisHash);
        const onRetireProfile = jest.fn();

        await coordinator(
            candidate,
            async () => undefined,
            candidate,
            onRetireProfile
        ).switchNetwork(finney);

        expect(customProfile.id).toBe('custom');
        expect(onRetireProfile).toHaveBeenCalledWith(customProfile);
    });

    it('keeps the known runtime when the Finney restart fallback write fails', async () => {
        const old = getActiveSubtensorClient();
        const candidate = fakeClient(`0x${'22'.repeat(32)}`);

        await expect(
            coordinator(
                candidate,
                async () => {
                    throw new Error('fallback write failed');
                },
                candidate
            ).switchCustomRpc({
                endpoint: 'wss://custom.example',
                sessionId: 'fallback-failure',
            })
        ).rejects.toThrow('fallback write failed');

        expect(getActiveSubtensorClient()).toBe(old);
        expect(candidate.disconnect).toHaveBeenCalledTimes(1);
    });
});

describe('proving your own node at connect', () => {
    const finney = TAO_NETWORK_PROFILES.finney;
    let foreground = true;

    beforeAll(() => {
        initializeActiveSubtensorClient(finney);
    });

    beforeEach(() => {
        foreground = true;
    });

    /** A client on a chain whose block at height n hashes to `${prefix}:${n}`. */
    const chainClient = (genesisHash: string, prefix: string, head: number, connectError?: Error) =>
        ({
            ...(fakeClient(genesisHash, connectError) as unknown as Record<string, unknown>),
            getFinalizedBlockHash: jest.fn(async () => `${prefix}:${head}`),
            getBlockNumberForHash: jest.fn(async (hash: string) =>
                hash === `${prefix}:${head}` ? head : null
            ),
            getBlockHashAt: jest.fn(async (height: number) =>
                height <= head ? `${prefix}:${height}` : null
            ),
        }) as unknown as SubtensorWSClient;

    const switchTo = (
        node: SubtensorWSClient,
        official: (endpoint: string) => SubtensorWSClient,
        officialFactory = jest.fn((_profile: TaoNetworkProfile, endpoint: string) =>
            official(endpoint)
        )
    ) => {
        const coordinator = new SubtensorClientCoordinator(
            {
                isForeground: () => foreground,
                isUnlocked: () => true,
                isTransactionIdle: () => true,
            },
            async () => undefined,
            () => node,
            () => node,
            () => undefined,
            officialFactory
        );
        return {
            officialFactory,
            switched: coordinator.switchCustomRpc({
                endpoint: 'ws://127.0.0.1:9944',
                sessionId: 'own-node',
            }),
        };
    };

    const provenAs = () => getActiveSubtensorClientBoundaryState().profile?.customSession?.provenAs;

    it('takes a node on Finney’s chain within the lag bound as Finney, with its services', async () => {
        const officials: SubtensorWSClient[] = [];
        const { switched } = switchTo(chainClient(finney.expectedGenesisHash, 'f', 1_000), () => {
            const client = chainClient(finney.expectedGenesisHash, 'f', 1_050);
            officials.push(client);
            return client;
        });
        await switched;

        expect(provenAs()).toBe('finney');
        const profile = getActiveSubtensorClientBoundaryState().profile!;
        expect(profile.capabilities.api).toBe(true);
        expect(profile.capabilities.dappConnect).toBe(true);
        expect(profile.apiBaseUrl).toBe(finney.apiBaseUrl);
        expect(profile.relay).toEqual(finney.relay);
        expect(profile.rpcEndpoints[0]).toEqual({
            id: 'custom-session',
            url: 'ws://127.0.0.1:9944',
            roles: ['live'],
        });
        expect(profile.rpcEndpoints.at(-1)).toEqual({
            id: 'custom-session-history',
            url: 'ws://127.0.0.1:9944',
            roles: ['historical'],
        });
        expect(
            profile.rpcEndpoints
                .slice(1, -1)
                .every(endpoint => endpoint.roles.join() === 'historical')
        ).toBe(true);
        expect(officials.length).toBeGreaterThan(1);
        for (const official of officials) expect(official.retire).toHaveBeenCalled();
    });

    it('keeps a node on another chain, too far behind, or with no official answer on this phone', async () => {
        const cases: [SubtensorWSClient, (endpoint: string) => SubtensorWSClient][] = [
            [
                chainClient(finney.expectedGenesisHash, 'x', 1_000),
                () => chainClient(finney.expectedGenesisHash, 'f', 1_000),
            ],
            [
                chainClient(finney.expectedGenesisHash, 'f', 800),
                () => chainClient(finney.expectedGenesisHash, 'f', 1_000),
            ],
            [
                chainClient(finney.expectedGenesisHash, 'f', 1_000),
                () => chainClient(finney.expectedGenesisHash, 'f', 1_000, new Error('down')),
            ],
        ];
        for (const [node, official] of cases) {
            await switchTo(node, official).switched;
            expect(provenAs()).toBeNull();
            // An unproven node on Finney's chain is not Finney's for sites to sign through.
            expect(getActiveSubtensorClientBoundaryState().profile?.capabilities.dappConnect).toBe(
                false
            );
        }
    });

    it('asks no official endpoint for a node on an unknown chain', async () => {
        const { switched, officialFactory } = switchTo(
            chainClient(`0x${'33'.repeat(32)}`, 'u', 10),
            () => chainClient(finney.expectedGenesisHash, 'f', 10)
        );
        await switched;
        expect(officialFactory).not.toHaveBeenCalled();
        expect(provenAs()).toBeNull();
    });

    it('promotes nothing when the switch is no longer allowed after the proof', async () => {
        const old = getActiveSubtensorClient();
        const node = chainClient(finney.expectedGenesisHash, 'f', 1_000);
        const officials: SubtensorWSClient[] = [];
        const { switched } = switchTo(node, () => {
            const client = chainClient(finney.expectedGenesisHash, 'f', 1_000);
            (client.getFinalizedBlockHash as jest.Mock).mockImplementation(async () => {
                foreground = false;
                return 'f:1000';
            });
            officials.push(client);
            return client;
        });
        await expect(switched).rejects.toBeInstanceOf(NetworkSwitchBlockedError);
        expect(getActiveSubtensorClient()).toBe(old);
        expect(node.disconnect).toHaveBeenCalled();
        for (const official of officials) expect(official.retire).toHaveBeenCalled();
    });

    it('retires every official client when the probe throws', async () => {
        const node = chainClient(finney.expectedGenesisHash, 'f', 1_000);
        (node.probeCustomRuntimeCapabilities as jest.Mock).mockRejectedValue(new Error('probe'));
        const officials: SubtensorWSClient[] = [];
        const { switched } = switchTo(node, () => {
            const client = chainClient(finney.expectedGenesisHash, 'f', 1_000);
            officials.push(client);
            return client;
        });
        await expect(switched).rejects.toThrow('probe');
        expect(officials.length).toBeGreaterThan(0);
        for (const official of officials) expect(official.retire).toHaveBeenCalled();
    });
});
