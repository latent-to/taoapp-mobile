/**
 * The wallet side's queue and answers, against a fake WalletConnect client: what is refused
 * without a screen, what is answered once and never shown twice, and what sites are told when
 * an account leaves the device.
 */
const TESTNET = 'polkadot:8f9cf856bf558a14440e75569c9e5859';
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

type Handler = (event: any) => void;

function fakeClient() {
    const handlers: Record<string, Handler> = {};
    const relayerHandlers: Record<string, () => void> = {};
    const sessions = new Map<string, any>();
    return {
        handlers,
        relayerHandlers,
        sessions,
        on: jest.fn((name: string, handler: Handler) => {
            handlers[name] = handler;
        }),
        session: {
            getAll: () => [...sessions.values()],
            get: (topic: string) => {
                const session = sessions.get(topic);
                if (!session) throw new Error('No matching key');
                return session;
            },
        },
        getPendingSessionRequests: jest.fn(() => [] as any[]),
        respond: jest.fn(async (_params: any) => undefined),
        update: jest.fn(async (_params: any) => ({ acknowledged: async () => undefined })),
        emit: jest.fn(async (_params: any) => undefined),
        approve: jest.fn(async (_params: any) => ({
            topic: 't',
            acknowledged: async () => undefined,
        })),
        disconnect: jest.fn(async ({ topic }: { topic: string }) => {
            sessions.delete(topic);
        }),
        core: {
            relayer: {
                connected: true,
                on: jest.fn((name: string, handler: () => void) => {
                    relayerHandlers[name] = handler;
                }),
            },
        },
    };
}

let mockClient = fakeClient();
let mockCapability = true;
let mockCaip2 = TESTNET;

jest.mock('../sign-client', () => {
    const actual = jest.requireActual('../sign-client');
    return { ...actual, getSignClient: async () => mockClient };
});
jest.mock('@/src/lib/network-boundaries', () => ({
    assertActiveNetworkCapability: () => {
        if (!mockCapability) throw new Error('unavailable');
    },
    getActiveNetworkScope: () => ({ caip2: mockCaip2 }),
}));
const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage.set(key, value);
        }),
        removeItem: jest.fn(async (key: string) => {
            mockStorage.delete(key);
        }),
    },
}));

const VERIFY_KEY = '@taoapp:dapp-session-verify-v1';
const storedVerify = () => JSON.parse(mockStorage.get(VERIFY_KEY) ?? '{}');
const flush = () => new Promise(resolve => setImmediate(resolve));

/** A session where this app is the wallet (it controls it) or the dApp. */
function session(topic: string, role: 'wallet' | 'dapp', accounts: string[] = [ALICE]) {
    return {
        topic,
        controller: role === 'wallet' ? 'self-key' : 'peer-key',
        expiry: 9_999_999_999,
        self: { publicKey: 'self-key' },
        peer: { publicKey: 'peer-key', metadata: { name: 'Site', url: 'https://example.org' } },
        namespaces: {
            polkadot: {
                chains: [TESTNET],
                methods: ['polkadot_signTransaction', 'polkadot_signMessage'],
                events: ['accountsChanged'],
                accounts: accounts.map(address => `${TESTNET}:${address}`),
            },
        },
    };
}

function request(id: number, topic: string, method = 'polkadot_signMessage', chainId = TESTNET) {
    return {
        id,
        topic,
        params: { request: { method, params: { address: ALICE, message: 'hi' } }, chainId },
        verifyContext: { verified: { validation: 'UNKNOWN', origin: 'https://example.org' } },
    };
}

async function freshService(prepare?: (client: ReturnType<typeof fakeClient>) => void) {
    jest.resetModules();
    mockClient = fakeClient();
    mockCapability = true;
    mockCaip2 = TESTNET;
    mockStorage.clear();
    prepare?.(mockClient);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const service: typeof import('../dapp-wallet-service') = require('../dapp-wallet-service');
    await service.startDappWallet();
    return service;
}

describe('dapp wallet service', () => {
    it('queues a request in a session this app is the wallet of', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(1, 'w'));
        expect(service.getDappWalletState().queue).toMatchObject([
            { kind: 'request', id: 1, topic: 'w', chainId: TESTNET },
        ]);
    });

    it('counts an approval as done even when the site never acknowledges it', async () => {
        const service = await freshService();
        mockClient.approve.mockImplementationOnce(async () => {
            mockClient.sessions.set('s', session('s', 'wallet'));
            return {
                topic: 's',
                acknowledged: () => Promise.reject(new Error('Session settlement timed out')),
            };
        });
        await expect(
            service.approveDappProposal(
                {
                    kind: 'proposal',
                    id: 60,
                    peer: {},
                    verify: { validation: 'UNKNOWN', isScam: false, origin: null },
                    pairingTopic: null,
                    requiredNamespaces: {},
                    optionalNamespaces: { polkadot: { chains: [TESTNET], methods: [] } },
                },
                [{ address: ALICE, name: 'Main' }]
            )
        ).resolves.toBeUndefined();
        await flush();
        expect(service.getDappWalletState().sessions.map(entry => entry.topic)).toEqual(['s']);
    });

    it("reads a request's accounts from the session as it is now, not as it was", async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet', [ALICE, BOB]));
        mockClient.handlers.session_update({});
        mockClient.handlers.session_request(request(1, 'w'));
        const [item] = service.getDappWalletState().queue as any[];
        expect(service.liveSessionAddresses(item)).toEqual([ALICE, BOB]);

        // Alice is taken off the site before the request is shown.
        mockClient.sessions.set('w', session('w', 'wallet', [BOB]));
        mockClient.handlers.session_update({});
        expect(service.liveSessionAddresses(item)).toEqual([BOB]);
        expect(service.liveSessionAddresses({ ...item, chainId: 'polkadot:other' })).toEqual([]);
        mockClient.sessions.delete('w');
        mockClient.handlers.session_delete({});
        expect(service.liveSessionAddresses(item)).toEqual([]);
    });

    it('takes the waiting requests of a session that ended off the queue', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.sessions.set('v', session('v', 'wallet'));
        mockClient.handlers.session_request(request(1, 'w'));
        mockClient.handlers.session_request(request(2, 'v'));
        mockClient.sessions.delete('w');
        mockClient.handlers.session_delete({});
        expect(service.getDappWalletState().queue).toMatchObject([{ id: 2, topic: 'v' }]);
    });

    it('sends back to the browser only a site opened from a browser on this phone', async () => {
        const service = await freshService();
        const topic = 'c'.repeat(64);
        const uri = `wc:${topic}@2?relay-protocol=irn&symKey=${'d'.repeat(64)}`;
        (mockClient as any).pair = jest.fn(async () => undefined);
        await service.pairWithSite(uri, true);
        mockClient.handlers.session_proposal({
            id: 50,
            params: { pairingTopic: topic, proposer: { metadata: {} }, optionalNamespaces: {} },
        });
        mockClient.handlers.session_proposal({
            id: 51,
            params: { pairingTopic: 'e'.repeat(64), proposer: { metadata: {} } },
        });
        const [fromPhone, fromComputer] = service.getDappWalletState().queue as any[];
        expect(service.fromBrowserOnThisPhone(fromPhone)).toBe(true);
        expect(service.fromBrowserOnThisPhone(fromComputer)).toBe(false);

        // The session approved from it carries the mark to its requests.
        mockClient.approve.mockImplementationOnce(async () => {
            mockClient.sessions.set('s', session('s', 'wallet'));
            return { topic: 's', acknowledged: async () => undefined };
        });
        await service.approveDappProposal(
            { ...fromPhone, optionalNamespaces: { polkadot: { chains: [TESTNET], methods: [] } } },
            [{ address: ALICE, name: 'Main' }]
        );
        mockClient.handlers.session_request(request(52, 's'));
        const requestItem = service.getDappWalletState().queue.find(entry => entry.id === 52)!;
        expect(service.fromBrowserOnThisPhone(requestItem)).toBe(true);
    });

    it('lets one sheet at a time sign a request, whichever sheet asks', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(9, 'w'));
        const [item] = service.getDappWalletState().queue as any[];
        const release = service.claimSigning(item);
        expect(release).not.toBeNull();
        // A sheet mounted again under the first one's Face ID neither signs nor refuses.
        expect(service.claimSigning(item)).toBeNull();
        expect(service.isBeingSigned(item)).toBe(true);
        expect(service.isBeingSigned({ ...item, topic: 'other' })).toBe(false);
        release!();
        expect(service.isBeingSigned(item)).toBe(false);
        expect(service.claimSigning(item)).not.toBeNull();
    });

    it('never shows a refused request again while the refusal is on the way', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(8, 'w'));
        const [item] = service.getDappWalletState().queue;
        let send!: () => void;
        mockClient.respond.mockImplementationOnce(
            () => new Promise<undefined>(resolve => (send = () => resolve(undefined)))
        );
        const refusal = service.refuseDappRequest(item as never);
        await flush();
        mockClient.handlers.session_request(request(8, 'w'));
        expect(service.getDappWalletState().queue).toHaveLength(0);
        send();
        await refusal;
        expect(mockClient.respond).toHaveBeenCalledTimes(1);
    });

    it('never shows a request again while its answer is on the way', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(7, 'w'));
        const [item] = service.getDappWalletState().queue;
        let send!: () => void;
        mockClient.respond.mockImplementationOnce(
            () => new Promise<undefined>(resolve => (send = () => resolve(undefined)))
        );
        const delivery = service.respondDappRequest(item as never, { signature: '0xaa' });
        await flush();

        // Face ID's foreground reloads the SDK's pending requests: this one is still there.
        mockClient.handlers.session_request(request(7, 'w'));
        expect(service.getDappWalletState().queue).toHaveLength(0);
        send();
        await expect(delivery).resolves.toBe('delivered');
        expect(mockClient.respond).toHaveBeenCalledTimes(1);
    });

    it('answers a request in a session it is the dApp of, without a screen', async () => {
        const service = await freshService();
        mockClient.sessions.set('d', session('d', 'dapp'));
        mockClient.handlers.session_request(request(2, 'd'));
        await Promise.resolve();
        expect(service.getDappWalletState().queue).toHaveLength(0);
        expect(mockClient.respond).toHaveBeenCalledWith({
            topic: 'd',
            response: expect.objectContaining({ id: 2, error: expect.any(Object) }),
        });
    });

    it('refuses a request for another chain, or with sites off on this network', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockCaip2 = 'polkadot:2f0555cc76fc2840a25a6ea3b9637146';
        mockClient.handlers.session_request(request(3, 'w'));
        mockCaip2 = TESTNET;
        mockCapability = false;
        mockClient.handlers.session_request(request(4, 'w'));
        await Promise.resolve();
        expect(service.getDappWalletState().queue).toHaveLength(0);
        expect(mockClient.respond).toHaveBeenCalledTimes(2);
        expect(mockClient.respond.mock.calls[0][0].response.error.message).toContain(
            'different network'
        );
    });

    it('refuses at once what still waits when the network changes, but what is shown or signed', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        for (const id of [30, 31, 32]) mockClient.handlers.session_request(request(id, 'w'));
        expect(service.getDappWalletState().queue).toHaveLength(3);
        const [shown, signing] = service.getDappWalletState().queue;
        const release = service.claimSigning(signing as never);
        mockClient.getPendingSessionRequests.mockReturnValue([
            request(30, 'w'),
            request(31, 'w'),
            request(32, 'w'),
        ]);
        // The user moved to a network that cannot answer them.
        mockCapability = false;
        service.readmitDappRequests({
            topic: shown.kind === 'request' ? shown.topic : '',
            id: shown.id,
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(service.getDappWalletState().queue.map(entry => entry.id)).toEqual([30, 31]);
        expect(mockClient.respond).toHaveBeenCalledTimes(1);
        expect(mockClient.respond.mock.calls[0][0].response).toMatchObject({
            id: 32,
            error: expect.objectContaining({
                message: expect.stringContaining('different network'),
            }),
        });
        // A return to the app admits what the SDK lists again: the two stay left to their sheet.
        for (const id of [30, 31]) mockClient.handlers.session_request(request(id, 'w'));
        expect(service.getDappWalletState().queue.map(entry => entry.id)).toEqual([30, 31]);
        expect(mockClient.respond).toHaveBeenCalledTimes(1);
        release?.();
    });

    it('leaves to its sheet only the request on screen: unlocked, with no other sheet over it', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(40, 'w'));
        const [head] = service.getDappWalletState().queue;
        const open = { unlocked: true, othersOpen: false };
        expect(service.requestLeftToSheet(head, open)).toBe(head);
        expect(service.requestLeftToSheet(head, { ...open, unlocked: false })).toBeNull();
        expect(service.requestLeftToSheet(head, { ...open, othersOpen: true })).toBeNull();
        expect(service.requestLeftToSheet(undefined, open)).toBeNull();
        expect(service.requestLeftToSheet({ ...head, kind: 'proposal' } as never, open)).toBeNull();
    });

    it('refuses a method it does not have', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(5, 'w', 'polkadot_signAndSend'));
        await Promise.resolve();
        expect(service.getDappWalletState().queue).toHaveLength(0);
        expect(mockClient.respond.mock.calls[0][0].response.error.message).toContain(
            'not supported'
        );
    });

    it('keeps an answer that could not be sent and sends it when the request returns', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(6, 'w'));
        const [item] = service.getDappWalletState().queue;
        mockClient.getPendingSessionRequests.mockReturnValue([request(6, 'w')]);
        mockClient.respond.mockRejectedValueOnce(new Error('offline'));
        await expect(
            service.respondDappRequest(item as never, { signature: '0xaa' })
        ).resolves.toBe('kept');

        // Back online, the SDK hands the still-pending request over again.
        mockClient.handlers.session_request(request(6, 'w'));
        await Promise.resolve();
        expect(service.getDappWalletState().queue).toHaveLength(0);
        expect(mockClient.respond).toHaveBeenLastCalledWith({
            topic: 'w',
            response: { id: 6, jsonrpc: '2.0', result: { signature: '0xaa' } },
        });
    });

    it('takes a removed account out of sessions, and ends a session left without one', async () => {
        const service = await freshService();
        mockClient.sessions.set('both', session('both', 'wallet', [ALICE, BOB]));
        mockClient.sessions.set('bob', session('bob', 'wallet', [BOB]));
        mockClient.sessions.set('legacy', session('legacy', 'dapp', [BOB]));

        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Main' }]);

        expect(mockClient.update).toHaveBeenCalledWith({
            topic: 'both',
            namespaces: {
                polkadot: expect.objectContaining({ accounts: [`${TESTNET}:${ALICE}`] }),
            },
        });
        expect(mockClient.emit).toHaveBeenCalledWith({
            topic: 'both',
            chainId: TESTNET,
            event: { name: 'accountsChanged', data: [ALICE] },
        });
        expect(mockClient.disconnect).toHaveBeenCalledWith(
            expect.objectContaining({ topic: 'bob' })
        );
        // A session the app controls as a dApp, left by an older build: not a site's, not touched.
        expect(mockClient.disconnect).not.toHaveBeenCalledWith(
            expect.objectContaining({ topic: 'legacy' })
        );
    });

    it('leaves sessions alone when every account is still here', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet', [ALICE]));
        await service.syncDappSessionAccounts([
            { address: ALICE, name: 'Main' },
            { address: BOB, name: 'Other' },
        ]);
        expect(mockClient.update).not.toHaveBeenCalled();
        expect(mockClient.disconnect).not.toHaveBeenCalled();
    });

    it('tells the site the names of the accounts it was given', async () => {
        const service = await freshService();
        await service.approveDappProposal(
            {
                kind: 'proposal',
                id: 9,
                peer: {},
                verify: { validation: 'UNKNOWN', isScam: false, origin: null },
                pairingTopic: null,
                requiredNamespaces: {},
                optionalNamespaces: { polkadot: { chains: [TESTNET], methods: [] } },
            },
            [{ address: ALICE, name: 'Main' }]
        );
        const params = mockClient.approve.mock.calls[0][0];
        expect(params.namespaces.polkadot.accounts).toEqual([`${TESTNET}:${ALICE}`]);
        expect(JSON.parse(params.sessionProperties.taoapp_accountNames)).toEqual({
            [ALICE]: 'Main',
        });
    });

    it('keeps the queue and the client events across a reload of the service', async () => {
        const first = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        mockClient.handlers.session_request(request(10, 'w'));

        // Fast Refresh evaluates the service again; the client and the runtime stay.
        const runtime = require('../wallet-role-runtime');
        let second!: typeof import('../dapp-wallet-service');
        jest.isolateModules(() => {
            jest.doMock('../wallet-role-runtime', () => runtime);
            second = require('../dapp-wallet-service');
        });
        // The stand-in must not outlive this test: later ones start from a fresh runtime.
        jest.dontMock('../wallet-role-runtime');
        expect(second).not.toBe(first);
        expect(second.getDappWalletState().queue.map(item => item.id)).toEqual([10]);

        // The one subscription made by the first load now reaches the second.
        mockClient.handlers.session_request(request(11, 'w'));
        expect(second.getDappWalletState().queue.map(item => item.id)).toEqual([10, 11]);
        await second.startDappWallet();
        expect(
            mockClient.on.mock.calls.filter(([name]) => name === 'session_request')
        ).toHaveLength(1);
    });

    it('tells a site the new name of a renamed account, once', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', {
            ...session('w', 'wallet', [ALICE]),
            namespaces: {
                polkadot: {
                    ...session('w', 'wallet', [ALICE]).namespaces.polkadot,
                    events: ['accountsChanged', 'taoapp_accountNamesChanged'],
                },
            },
            sessionProperties: { taoapp_accountNames: JSON.stringify({ [ALICE]: 'Main' }) },
        });

        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Main' }]);
        expect(mockClient.emit).not.toHaveBeenCalled();

        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Savings' }]);
        expect(mockClient.emit).toHaveBeenCalledWith({
            topic: 'w',
            chainId: TESTNET,
            event: {
                name: 'taoapp_accountNamesChanged',
                data: JSON.stringify({ [ALICE]: 'Savings' }),
            },
        });

        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Savings' }]);
        expect(mockClient.emit).toHaveBeenCalledTimes(1);
    });

    it('does not announce names to a session that never listed the event', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet', [ALICE]));
        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Savings' }]);
        expect(mockClient.emit).not.toHaveBeenCalled();
    });

    describe('answers that could not be sent', () => {
        it('sends a kept answer as soon as the relay is back', async () => {
            const service = await freshService();
            mockClient.sessions.set('w', session('w', 'wallet'));
            mockClient.handlers.session_request(request(20, 'w'));
            const [item] = service.getDappWalletState().queue;
            mockClient.getPendingSessionRequests.mockReturnValue([request(20, 'w')]);
            mockClient.respond.mockRejectedValueOnce(new Error('offline'));
            await expect(
                service.respondDappRequest(item as never, { signature: '0xaa' })
            ).resolves.toBe('kept');

            mockClient.relayerHandlers.relayer_connect();
            await flush();
            expect(mockClient.respond).toHaveBeenCalledTimes(2);
            expect(mockClient.respond).toHaveBeenLastCalledWith({
                topic: 'w',
                response: { id: 20, jsonrpc: '2.0', result: { signature: '0xaa' } },
            });

            // Delivered: a later reconnect has nothing left to send.
            mockClient.relayerHandlers.relayer_connect();
            await flush();
            expect(mockClient.respond).toHaveBeenCalledTimes(2);
        });

        it('subscribes to the relay once per client, across reloads', async () => {
            await freshService();
            const runtime = require('../wallet-role-runtime');
            jest.isolateModules(() => {
                jest.doMock('../wallet-role-runtime', () => runtime);
                require('../dapp-wallet-service');
            });
            jest.dontMock('../wallet-role-runtime');
            expect(
                mockClient.core.relayer.on.mock.calls.filter(([name]) => name === 'relayer_connect')
            ).toHaveLength(1);
        });

        it('does not keep an answer to a request the site no longer waits for', async () => {
            const service = await freshService();
            mockClient.sessions.set('w', session('w', 'wallet'));
            mockClient.handlers.session_request(request(21, 'w'));
            const [item] = service.getDappWalletState().queue;
            // Expired at the SDK: no longer pending.
            mockClient.getPendingSessionRequests.mockReturnValue([]);
            mockClient.respond.mockRejectedValueOnce(new Error('expired'));
            await expect(
                service.respondDappRequest(item as never, { signature: '0xaa' })
            ).resolves.toBe('gone');
            mockClient.relayerHandlers.relayer_connect();
            await flush();
            expect(mockClient.respond).toHaveBeenCalledTimes(1);
        });

        it('drops a kept answer whose request expired before the relay came back', async () => {
            const service = await freshService();
            mockClient.sessions.set('w', session('w', 'wallet'));
            mockClient.handlers.session_request(request(22, 'w'));
            const [item] = service.getDappWalletState().queue;
            mockClient.getPendingSessionRequests.mockReturnValue([request(22, 'w')]);
            mockClient.respond.mockRejectedValueOnce(new Error('offline'));
            await service.respondDappRequest(item as never, { signature: '0xaa' });

            mockClient.getPendingSessionRequests.mockReturnValue([]);
            mockClient.relayerHandlers.relayer_connect();
            await flush();
            expect(mockClient.respond).toHaveBeenCalledTimes(1);
        });

        it("keeps two sites' requests that share an id apart, and expires only the gone one", async () => {
            const service = await freshService();
            mockClient.sessions.set('a', session('a', 'wallet'));
            mockClient.sessions.set('b', session('b', 'wallet'));
            mockClient.handlers.session_request(request(24, 'a'));
            mockClient.handlers.session_request(request(24, 'b'));
            expect(service.getDappWalletState().queue.map((entry: any) => entry.topic)).toEqual([
                'a',
                'b',
            ]);

            // The SDK still holds b's request open; a's is gone.
            mockClient.getPendingSessionRequests.mockReturnValue([request(24, 'b')]);
            mockClient.handlers.session_request_expire({ id: 24 });
            expect(service.getDappWalletState().queue.map((entry: any) => entry.topic)).toEqual([
                'b',
            ]);
        });

        it('keys a kept answer by its session, not by its id alone', async () => {
            const service = await freshService();
            mockClient.sessions.set('a', session('a', 'wallet'));
            mockClient.sessions.set('b', session('b', 'wallet'));
            mockClient.handlers.session_request(request(23, 'a'));
            const [item] = service.getDappWalletState().queue;
            mockClient.getPendingSessionRequests.mockReturnValue([request(23, 'a')]);
            mockClient.respond.mockRejectedValueOnce(new Error('offline'));
            await service.respondDappRequest(item as never, { signature: '0xaa' });

            // Another site's request with the same id is its own request, shown.
            mockClient.handlers.session_request(request(23, 'b'));
            await Promise.resolve();
            expect(service.getDappWalletState().queue).toMatchObject([{ id: 23, topic: 'b' }]);
            expect(mockClient.respond).toHaveBeenCalledTimes(1);
        });
    });

    describe("a site's metadata", () => {
        it('reads malformed metadata without failing', async () => {
            const service = await freshService();
            const bad = session('w', 'wallet');
            (bad.peer as any).metadata = { name: {}, icons: 'x', url: 42 };
            mockClient.sessions.set('w', bad);
            mockClient.handlers.session_request(request(30, 'w'));
            mockClient.handlers.session_proposal({
                id: 31,
                params: { proposer: { metadata: { name: ['x'], icons: [1, 'https://a/i.png'] } } },
            });
            mockClient.handlers.session_update({ topic: 'w' });
            const { queue, sessions } = service.getDappWalletState();
            expect(queue.map(entry => entry.peer)).toEqual([
                { icons: [] },
                { icons: ['https://a/i.png'] },
            ]);
            expect(sessions[0].peer).toEqual({ icons: [] });
        });
    });

    describe('where a connected site really is', () => {
        const proposal = (verify: {
            validation: 'VALID' | 'INVALID' | 'UNKNOWN';
            origin: string | null;
        }) => ({
            kind: 'proposal' as const,
            id: 40,
            peer: { url: 'https://tao.app' },
            verify: { ...verify, isScam: false },
            pairingTopic: null,
            requiredNamespaces: {},
            optionalNamespaces: { polkadot: { chains: [TESTNET], methods: [] } },
        });

        it('keeps what Verify said at approval for the session it made', async () => {
            const service = await freshService();
            mockClient.approve.mockImplementationOnce(async () => {
                mockClient.sessions.set('t', session('t', 'wallet'));
                return { topic: 't', acknowledged: async () => undefined };
            });
            await service.approveDappProposal(
                proposal({ validation: 'VALID', origin: 'https://tao.app' }),
                [{ address: ALICE, name: 'Main' }]
            );
            await flush();
            expect(storedVerify()).toEqual({
                t: { validation: 'VALID', origin: 'https://tao.app', isScam: false },
            });
            expect(service.getDappWalletState().sessions[0].verify).toEqual({
                validation: 'VALID',
                origin: 'https://tao.app',
                isScam: false,
            });
        });

        it('reads it back at a cold start, and calls a session without one unconfirmed', async () => {
            const service = await freshService(client => {
                client.sessions.set('known', session('known', 'wallet'));
                client.sessions.set('older', session('older', 'wallet'));
                mockStorage.set(
                    VERIFY_KEY,
                    JSON.stringify({
                        known: { validation: 'INVALID', origin: 'https://evil.example' },
                    })
                );
            });
            const views = service.getDappWalletState().sessions;
            expect(views.find(view => view.topic === 'known')!.verify).toEqual({
                validation: 'INVALID',
                origin: 'https://evil.example',
                isScam: false,
            });
            expect(views.find(view => view.topic === 'older')!.verify).toEqual({
                validation: 'UNKNOWN',
                origin: null,
                isScam: false,
            });
        });

        it('ignores a stored record that is not one', async () => {
            const service = await freshService(client => {
                client.sessions.set('w', session('w', 'wallet'));
                mockStorage.set(
                    VERIFY_KEY,
                    JSON.stringify({ w: { validation: 'VALID', origin: 7 } })
                );
            });
            expect(service.getDappWalletState().sessions[0].verify.validation).toBe('UNKNOWN');
        });

        it('forgets it when the session ends, and all of it on a reset', async () => {
            const service = await freshService(client => {
                client.sessions.set('a', session('a', 'wallet'));
                client.sessions.set('b', session('b', 'wallet'));
                mockStorage.set(
                    VERIFY_KEY,
                    JSON.stringify({
                        a: { validation: 'VALID', origin: 'https://tao.app' },
                        b: { validation: 'VALID', origin: 'https://tao.app' },
                    })
                );
            });
            await service.disconnectDappSession('a');
            await flush();
            expect(Object.keys(storedVerify())).toEqual(['b']);

            // Ended by the site, or by expiry.
            mockClient.sessions.delete('b');
            mockClient.handlers.session_delete({ topic: 'b' });
            await flush();
            expect(mockStorage.has(VERIFY_KEY)).toBe(false);

            mockStorage.set(
                VERIFY_KEY,
                JSON.stringify({ c: { validation: 'VALID', origin: null } })
            );
            service.clearDappWalletState();
            await flush();
            expect(mockStorage.has(VERIFY_KEY)).toBe(false);
        });
    });

    describe('a factory reset', () => {
        const CONNECTED_FLAG_KEY = '@taoapp:dapp-wallet-connected-v1';

        it('ends every session in the store, of either role, on any network', async () => {
            const service = await freshService(client => {
                client.sessions.set('site', session('site', 'wallet'));
                client.sessions.set('legacy', session('legacy', 'dapp'));
                mockStorage.set(CONNECTED_FLAG_KEY, '1');
                mockStorage.set(
                    VERIFY_KEY,
                    JSON.stringify({ site: { validation: 'VALID', origin: 'https://tao.app' } })
                );
            });
            expect(service.getDappWalletState().sessions).toHaveLength(1);
            mockCapability = false;

            await service.disconnectAllSessionsForReset();
            await flush();

            expect(mockClient.disconnect).toHaveBeenCalledWith(
                expect.objectContaining({ topic: 'site' })
            );
            expect(mockClient.disconnect).toHaveBeenCalledWith(
                expect.objectContaining({ topic: 'legacy' })
            );
            expect(mockClient.sessions.size).toBe(0);
            expect(service.getDappWalletState()).toEqual(
                expect.objectContaining({ queue: [], sessions: [] })
            );
            expect(mockStorage.has(CONNECTED_FLAG_KEY)).toBe(false);
            expect(mockStorage.has(VERIFY_KEY)).toBe(false);
        });

        it('ends the rest and forgets them all when one disconnect fails, then says so', async () => {
            const service = await freshService(client => {
                client.sessions.set('a', session('a', 'wallet'));
                client.sessions.set('b', session('b', 'wallet'));
            });
            const failure = new Error('relay down');
            mockClient.disconnect.mockImplementationOnce(async () => {
                throw failure;
            });

            const reset = service.disconnectAllSessionsForReset();

            await expect(reset).rejects.toBeInstanceOf(AggregateError);
            await expect(reset).rejects.toMatchObject({ errors: [failure] });
            expect(mockClient.disconnect).toHaveBeenCalledTimes(2);
            expect(service.getDappWalletState().sessions).toEqual([]);
        });
    });

    it('never ends a session because no account was read', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet', [ALICE]));
        await service.syncDappSessionAccounts([]);
        expect(mockClient.disconnect).not.toHaveBeenCalled();
        expect(mockClient.update).not.toHaveBeenCalled();
    });

    it('ends every session when the last account that signs was removed', async () => {
        // A Ledger, or a watched account no key here reaches, may remain: neither signs for a
        // site. One signed for through a route is kept by `alsoKeep`.
        const service = await freshService();
        mockClient.sessions.set('a', session('a', 'wallet', [ALICE]));
        mockClient.sessions.set('b', session('b', 'wallet', [ALICE, BOB]));
        await service.syncDappSessionAccounts([], { listRead: true });
        expect(mockClient.disconnect).toHaveBeenCalledWith(expect.objectContaining({ topic: 'a' }));
        expect(mockClient.disconnect).toHaveBeenCalledWith(expect.objectContaining({ topic: 'b' }));
    });

    it('trims a session with the list read as usual', async () => {
        const service = await freshService();
        mockClient.sessions.set('b', session('b', 'wallet', [ALICE, BOB]));
        await service.syncDappSessionAccounts([{ address: BOB, name: 'Savings' }], {
            listRead: true,
        });
        expect(mockClient.update).toHaveBeenCalledWith({
            topic: 'b',
            namespaces: { polkadot: expect.objectContaining({ accounts: [`${TESTNET}:${BOB}`] }) },
        });
        expect(mockClient.disconnect).not.toHaveBeenCalled();
    });

    it('keeps an account signed for through a route where its route is not known gone', async () => {
        const service = await freshService();
        mockClient.sessions.set('b', session('b', 'wallet', [ALICE, BOB]));
        const asked: [string, string][] = [];
        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Main' }], {
            listRead: true,
            alsoKeep: (address, chainId) => {
                asked.push([address, chainId]);
                return address === BOB ? { address: BOB, name: 'Treasury' } : undefined;
            },
        });
        // Asked only of an account not among those that sign, on the session's own network.
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.every(([address, chain]) => address === BOB && chain === TESTNET)).toBe(true);
        expect(mockClient.update).not.toHaveBeenCalled();
        expect(mockClient.disconnect).not.toHaveBeenCalled();
        // Known gone on that network: it leaves that session.
        await service.syncDappSessionAccounts([{ address: ALICE, name: 'Main' }], {
            listRead: true,
            alsoKeep: () => undefined,
        });
        expect(mockClient.update).toHaveBeenCalledWith({
            topic: 'b',
            namespaces: {
                polkadot: expect.objectContaining({ accounts: [`${TESTNET}:${ALICE}`] }),
            },
        });
    });

    describe('accounts that sign through another one, given like any other', () => {
        it('keeps a routed account in any session, and sends no routed properties or events', async () => {
            const service = await freshService();
            mockClient.sessions.set('p', session('p', 'wallet', [ALICE, BOB]));
            const alsoKeep = jest.fn(() => ({ address: BOB, name: 'Treasury' }));
            await service.syncDappSessionAccounts([{ address: ALICE, name: 'Main' }], {
                listRead: true,
                alsoKeep,
            });
            // The routed account stays; nothing about routes is ever sent.
            expect(alsoKeep).toHaveBeenCalled();
            expect(mockClient.update).not.toHaveBeenCalled();
            expect(mockClient.disconnect).not.toHaveBeenCalled();
            expect(
                mockClient.emit.mock.calls.some(
                    ([call]: any[]) => call.event.name === 'taoapp_routedAccountsChanged'
                )
            ).toBe(false);
        });

        it('approves every chosen account and carries only the account names', async () => {
            const service = await freshService();
            await service.approveDappProposal(
                {
                    kind: 'proposal' as const,
                    id: 30,
                    peer: {},
                    verify: { validation: 'UNKNOWN' as const, isScam: false, origin: null },
                    pairingTopic: null,
                    requiredNamespaces: {},
                    optionalNamespaces: { polkadot: { chains: [TESTNET], methods: [] } },
                },
                [
                    { address: ALICE, name: 'Main' },
                    { address: BOB, name: 'Treasury' },
                ]
            );
            const params = mockClient.approve.mock.calls[0][0];
            expect(params.namespaces.polkadot.accounts).toEqual([
                `${TESTNET}:${ALICE}`,
                `${TESTNET}:${BOB}`,
            ]);
            expect(Object.keys(params.sessionProperties)).toEqual(['taoapp_accountNames']);
        });
    });

    it('keeps when the site stops waiting for a request, and says whether it still waits', async () => {
        const service = await freshService();
        mockClient.sessions.set('w', session('w', 'wallet'));
        const asked = request(50, 'w');
        (asked.params.request as any).expiryTimestamp = 1_900_000_000;
        mockClient.handlers.session_request(asked);
        mockClient.handlers.session_request(request(51, 'w'));
        const [first, second] = service.getDappWalletState().queue as any[];
        expect(first.expiryTimestamp).toBe(1_900_000_000);
        expect(second.expiryTimestamp).toBeNull();
        mockClient.getPendingSessionRequests.mockReturnValue([{ id: 50, topic: 'w' }]);
        expect(await service.dappRequestStillWaiting(first)).toBe(true);
        expect(await service.dappRequestStillWaiting(second)).toBe(false);
    });

    describe('choosing the accounts a site can see', () => {
        it('gives a connected site one more account', async () => {
            const service = await freshService();
            mockClient.sessions.set('w', session('w', 'wallet', [ALICE]));
            await service.updateDappSessionAccounts('w', [
                { address: ALICE, name: 'Main' },
                { address: BOB, name: 'Savings' },
            ]);
            expect(mockClient.update).toHaveBeenCalledWith({
                topic: 'w',
                namespaces: {
                    polkadot: expect.objectContaining({
                        chains: [TESTNET],
                        accounts: [`${TESTNET}:${ALICE}`, `${TESTNET}:${BOB}`],
                    }),
                },
            });
            expect(mockClient.emit).toHaveBeenCalledWith({
                topic: 'w',
                chainId: TESTNET,
                event: { name: 'accountsChanged', data: [ALICE, BOB] },
            });
            expect(mockClient.disconnect).not.toHaveBeenCalled();
        });

        it('takes some accounts away and keeps the rest', async () => {
            const service = await freshService();
            mockClient.sessions.set('w', session('w', 'wallet', [ALICE, BOB]));
            await service.updateDappSessionAccounts('w', [{ address: BOB, name: 'Savings' }]);
            expect(mockClient.update).toHaveBeenCalledWith({
                topic: 'w',
                namespaces: {
                    polkadot: expect.objectContaining({ accounts: [`${TESTNET}:${BOB}`] }),
                },
            });
        });

        it('disconnects the site when no account is left', async () => {
            const service = await freshService();
            mockClient.sessions.set('w', session('w', 'wallet', [ALICE]));
            await service.updateDappSessionAccounts('w', []);
            expect(mockClient.update).not.toHaveBeenCalled();
            expect(mockClient.disconnect).toHaveBeenCalledWith(
                expect.objectContaining({ topic: 'w' })
            );
        });

        it('tells the site the names of the accounts it now sees', async () => {
            const service = await freshService();
            const named = session('w', 'wallet', [ALICE]);
            named.namespaces.polkadot.events = ['accountsChanged', 'taoapp_accountNamesChanged'];
            mockClient.sessions.set('w', named);
            await service.updateDappSessionAccounts('w', [
                { address: ALICE, name: 'Main' },
                { address: BOB, name: 'Savings' },
            ]);
            expect(mockClient.emit).toHaveBeenCalledWith({
                topic: 'w',
                chainId: TESTNET,
                event: {
                    name: 'taoapp_accountNamesChanged',
                    data: JSON.stringify({ [ALICE]: 'Main', [BOB]: 'Savings' }),
                },
            });
        });

        it("refuses a site that is no longer connected, and never a dApp's own session", async () => {
            const service = await freshService();
            mockClient.sessions.set('legacy', session('legacy', 'dapp', [ALICE]));
            await expect(
                service.updateDappSessionAccounts('gone', [{ address: ALICE, name: 'Main' }])
            ).rejects.toThrow('The site is no longer connected.');
            await expect(
                service.updateDappSessionAccounts('legacy', [{ address: ALICE, name: 'Main' }])
            ).rejects.toThrow('The site is no longer connected.');
            expect(mockClient.update).not.toHaveBeenCalled();
        });
    });
});
