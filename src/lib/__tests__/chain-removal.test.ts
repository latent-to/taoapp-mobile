import { encodeAddress } from '@polkadot/util-crypto';
import type { StoredWallet } from '@/src/types/wallet';
import { NO_CHAIN_REMOVAL } from '@/src/backendless/wording';
import type { RoutedPlanResult } from '../routed-signing';
import { MULTISIG_ROUTE_WORDS } from '../account-operation';
import { key, relation } from './fixtures/proxy-test-kit';

const mockState = jest.fn();
jest.mock('../proxy-account-state', () => ({
    readAccountProxyState: (...args: unknown[]) => mockState(...args),
}));
const mockReader = { genesisHash: '0xGENESIS', blockHash: '0xblock' };
jest.mock('../subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        getFinalizedBlockHash: async () => '0xfinal',
        getHeadBlockHash: async () => '0xhead',
        pinnedStateReader: async () => mockReader,
    }),
}));
let mockPackage: unknown = { networks: {} };
jest.mock('../wallet-recovery-store', () => ({
    loadScopedRecoveryPackage: async () => mockPackage,
}));
jest.mock('../network-cache-scope', () => ({
    ...jest.requireActual('../network-cache-scope'),
    captureNetworkCacheScope: () => ({}),
}));
jest.mock('../pure-holdings', () => ({ readPureHoldings: async () => [] }));
jest.mock('../proxy-relations', () => ({
    ...jest.requireActual('../proxy-relations'),
    readProxies: async () => new Map(),
}));

import {
    chainBlockWords,
    chainWayOut,
    checkKill,
    giveUpCheck,
    removalRouteRefusal,
} from '../chain-removal';
import { announcementItemKey } from '../pending-center';

const REAL = key('chain removal real');
const PHONE_KEY = key('chain removal phone key');
const OTHER = key('chain removal other');
const ss58 = (publicKey: string) => encodeAddress(publicKey, 42);

// An account this phone acts for, its key elsewhere: guarded, as the page guards it.
const relay = {
    id: 'relay',
    label: 'Relay',
    source: 'viewonly',
    address: ss58(REAL),
} as StoredWallet;
const wallets = [
    relay,
    { id: 'k', label: 'K', source: 'imported', address: ss58(PHONE_KEY) } as StoredWallet,
];
// A route as a plan returns it, and the chooser's tree with every branch read.
const routeOf = (block: unknown = null, modes: string[] = ['immediate']) => ({
    block,
    modes,
    stages: [],
    hops: [],
});
const tree = { account: REAL, signsAtOnce: false, signsAlone: false, edges: [] };
// A plan that took a route signing by these modes.
const planned = (modes: string[] = ['immediate']): RoutedPlanResult =>
    ({
        ok: true,
        plan: { route: routeOf(null, modes), routes: [routeOf(null, modes)], fold: tree },
    }) as never;
// Refused, with the routes it found and their blocks.
const refusedWith = (kind: string, blocks: unknown[]): RoutedPlanResult =>
    ({
        ok: false,
        refusal: kind === 'blocked' ? { kind, block: blocks[0] } : { kind },
        routes: blocks.map(block => routeOf(block)),
        fold: tree,
    }) as never;
const deny = (reason: string) => ({
    kind: 'refused',
    stage: 0,
    verdict: { allowed: false, reason, at: '' },
});
const signsAtOnce = () => false;
const stateWith = (relations: ReturnType<typeof relation>[], open = new Map<string, number>()) => ({
    account: REAL,
    proxies: { relations, depositRao: 0n },
    openAnnouncementsBy: open,
    announcementsOpen: [],
});

describe('why "This phone and chain" cannot run, in the page’s own words', () => {
    it('says each block as the page says it; a gone pure is said by its own line', () => {
        expect(chainBlockWords('nothing-to-end', 'Relay')).toEqual({ text: NO_CHAIN_REMOVAL });
        expect(chainBlockWords('gone', 'Relay')).toBeNull();
        expect(chainBlockWords('owner-only', 'Relay')).toEqual({
            text: 'Only Relay’s owner can end this proxy.',
        });
        expect(chainBlockWords('last-controller', 'Relay')).toEqual({
            text: 'It would be left with no full-control proxy.',
            topic: 'remove-last-controller',
        });
        // An open announcement, with what clears it from here.
        expect(chainBlockWords('announcing', 'Relay')).toEqual({
            text: 'An announcement through it is still open.',
        });
        expect(chainBlockWords('announcing', 'Relay', 'reject')).toEqual({
            text: 'An announcement through it is still open. Reject it first.',
        });
        expect(chainBlockWords('balance', 'Relay')).toEqual({
            text: 'It still holds TAO.',
            topic: 'kill-holds-balance',
        });
        expect(chainBlockWords('stake', 'Relay')).toEqual({
            text: 'It still has stake.',
            topic: 'kill-holds-stake',
        });
    });
});

describe('a block’s way out, one rule for the removal view and its page', () => {
    it('leads each block that has one where its page leads it', () => {
        expect(chainWayOut('balance', null)).toEqual({ label: 'Send its TAO', way: 'send' });
        expect(chainWayOut('stake', null)).toEqual({ label: 'Open its stake', way: 'stake' });
        expect(chainWayOut('proxies-changed', null)).toEqual({
            label: 'Open account details',
            way: 'proxies',
        });
        expect(chainWayOut('creation-unverified', null)).toEqual({
            label: 'Add its creation point',
            way: 'creation',
        });
        expect(chainWayOut('controls', null)).toBeNull();
    });

    it('opens the one announcement its read names, else Pending', () => {
        const item = { kind: 'item', key: 'ann:x' } as const;
        for (const block of ['announcing', 'announcements-open'] as const) {
            expect(chainWayOut(block, item)).toEqual({
                label: 'Open announcement',
                way: 'pending',
                key: 'ann:x',
            });
            expect(chainWayOut(block, { kind: 'list' })).toEqual({
                label: 'Open Pending',
                way: 'pending',
            });
            expect(chainWayOut(block, null)).toEqual({ label: 'Open Pending', way: 'pending' });
        }
    });
});

describe('a removal’s plan that took a multisig route, said on its page', () => {
    const labelOf = () => 'Ops key';
    it('says what holds back a route it may take, or the multisig words where none is', () => {
        const multisig = routeOf(null, ['collect']);
        const waiting = routeOf({ kind: 'too-many-announcements', delegate: OTHER });
        expect(
            removalRouteRefusal(
                { route: multisig, routes: [multisig, waiting] } as never,
                'kill-pure',
                labelOf
            )
        ).toBe('Ops key has too many announcements open.');
        expect(
            removalRouteRefusal(
                { route: multisig, routes: [multisig] } as never,
                'kill-pure',
                labelOf
            )
        ).toBe(MULTISIG_ROUTE_WORDS['kill-pure']);
        // Refused for good, it is no way out: the multisig words.
        const filtered = routeOf(deny('filtered'));
        expect(
            removalRouteRefusal(
                { route: multisig, routes: [multisig, filtered] } as never,
                'give-up-proxy',
                labelOf
            )
        ).toBe(MULTISIG_ROUTE_WORDS['give-up-proxy']);
        // A route it may take: nothing to say.
        const direct = routeOf(null);
        expect(
            removalRouteRefusal({ route: direct, routes: [direct] } as never, 'kill-pure', labelOf)
        ).toBeNull();
    });
});

describe('ending this phone’s proxies of an account, checked as its page checks it', () => {
    beforeEach(() => mockState.mockReset());

    it('has nothing to end when no relation names a key here, and plans nothing', async () => {
        mockState.mockResolvedValue(stateWith([relation(OTHER, 'Any', 0)]));
        const planRoute = jest.fn();
        expect(await giveUpCheck({ account: relay, wallets, planRoute, signsAtOnce })).toEqual({
            blocks: ['nothing-to-end'],
        });
        expect(planRoute).not.toHaveBeenCalled();
    });

    it('keeps the only full-control proxy of an account guarded here (Relay’s case)', async () => {
        mockState.mockResolvedValue(
            stateWith([relation(PHONE_KEY, 'Any', 0), relation(OTHER, 'Staking', 0)])
        );
        const planRoute = jest.fn();
        expect(await giveUpCheck({ account: relay, wallets, planRoute, signsAtOnce })).toEqual({
            blocks: ['last-controller'],
        });
        expect(planRoute).not.toHaveBeenCalled();
    });

    it('says every block of the end at once: its only full-control proxy and an announcement', async () => {
        mockState.mockResolvedValue(
            stateWith(
                [relation(PHONE_KEY, 'Any', 0), relation(OTHER, 'Staking', 0)],
                new Map([[PHONE_KEY, 1]])
            )
        );
        const planRoute = jest.fn();
        expect(
            (await giveUpCheck({ account: relay, wallets, planRoute, signsAtOnce })).blocks
        ).toEqual(['last-controller', 'announcing']);
        expect(planRoute).not.toHaveBeenCalled();
    });

    it('waits for an open announcement of the delegate it ends', async () => {
        const open = { delegate: PHONE_KEY, callHash: `0x${'a'.repeat(64)}`, height: 7 };
        mockState.mockResolvedValue({
            ...stateWith([relation(PHONE_KEY, 'Staking', 0)], new Map([[PHONE_KEY, 1]])),
            account: REAL,
            announcementsOpen: [open],
        });
        // The key here signs its withdrawal at once; the account it acts for does not.
        const check = await giveUpCheck({
            account: relay,
            wallets,
            planRoute: jest.fn(),
            signsAtOnce: account => account === PHONE_KEY,
        });
        expect(check.blocks).toEqual(['announcing']);
        expect(check.announcement).toEqual({
            link: { kind: 'item', key: announcementItemKey({ real: REAL, ...open }) },
            verb: 'withdraw',
        });
    });

    it('asks the planner the page asks, and only a missing route makes it the owner’s', async () => {
        mockState.mockResolvedValue(
            stateWith([relation(PHONE_KEY, 'Staking', 0), relation(OTHER, 'Any', 0)])
        );
        const ok = jest.fn(async (): Promise<RoutedPlanResult> => planned());
        expect(await giveUpCheck({ account: relay, wallets, signsAtOnce, planRoute: ok })).toEqual({
            blocks: [],
        });
        expect(ok).toHaveBeenCalledWith(
            expect.objectContaining({
                target: relay.address,
                preference: null,
                intentSpendRao: 0n,
                allows: expect.any(Function),
            })
        );
        const noRoute = jest.fn(async () =>
            refusedWith('no-signable-route', [deny('filtered'), deny('superset')])
        );
        expect(
            (await giveUpCheck({ account: relay, wallets, signsAtOnce, planRoute: noRoute })).blocks
        ).toEqual(['owner-only']);
        // A route among them blocked by what was not read: not its owner's, its page decides.
        const unread = jest.fn(async () =>
            refusedWith('no-signable-route', [deny('filtered'), deny('state-unknown')])
        );
        expect(
            (await giveUpCheck({ account: relay, wallets, signsAtOnce, planRoute: unread })).blocks
        ).toEqual([]);
        // What it costs is said by the review, not a reason to close the choice.
        const costs = jest.fn(async (): Promise<RoutedPlanResult> => ({
            ok: false,
            refusal: { kind: 'costs' } as never,
        }));
        expect(
            (await giveUpCheck({ account: relay, wallets, signsAtOnce, planRoute: costs })).blocks
        ).toEqual([]);
    });

    it('is its owner’s only where the pallet refuses the removal, not a guard of the moment', async () => {
        mockState.mockResolvedValue(stateWith([relation(PHONE_KEY, 'Staking', 0)]));
        const refused = (reason: string) =>
            jest.fn(async () => refusedWith('blocked', [deny(reason)]));
        for (const reason of [
            'filtered',
            'superset',
            'any-only',
            'deprecated-type',
            'not-a-proxy',
        ]) {
            expect(
                (
                    await giveUpCheck({
                        account: relay,
                        wallets,
                        signsAtOnce,
                        planRoute: refused(reason),
                    })
                ).blocks
            ).toEqual(['owner-only']);
        }
        for (const reason of ['safe-mode', 'coldkey-swap', 'state-unknown']) {
            expect(
                (
                    await giveUpCheck({
                        account: relay,
                        wallets,
                        signsAtOnce,
                        planRoute: refused(reason),
                    })
                ).blocks
            ).toEqual([]);
        }
    });

    it('is closed where only a multisig waiting for approvals carries it, as its page refuses it', async () => {
        mockState.mockResolvedValue(stateWith([relation(PHONE_KEY, 'Staking', 0)]));
        const throughMultisig = jest.fn(async (): Promise<RoutedPlanResult> =>
            planned(['collect'])
        );
        expect(
            (
                await giveUpCheck({
                    account: relay,
                    wallets,
                    signsAtOnce,
                    planRoute: throughMultisig,
                })
            ).blocks
        ).toEqual(['multisig-route']);
        expect(chainBlockWords('multisig-route', 'Relay')).toEqual({
            text: MULTISIG_ROUTE_WORDS['give-up-proxy'],
            topic: 'give-up-multisig-only',
        });
    });
});

describe('a pure’s kill, planned only from a creation point it can be (2026-10-30)', () => {
    const PURE = key('chain removal pure');
    const SPAWNER = key('chain removal spawner');
    const record = (status: string, proxyType = 'Any') => ({
        networks: {
            '0xgenesis': {
                pureMetas: {
                    [ss58(PURE)]: {
                        address: ss58(PURE),
                        spawner: ss58(SPAWNER),
                        proxyType,
                        index: 0,
                        height: 10,
                        extIndex: 1,
                        status,
                    },
                },
            },
        },
    });
    beforeEach(() => {
        mockState.mockReset();
        mockState.mockResolvedValue({
            ...stateWith([relation(PHONE_KEY, 'Any', 0)]),
            openAnnouncements: 0,
            proxies: { relations: [relation(PHONE_KEY, 'Any', 0)], depositRao: 2n },
            constants: { proxyDepositBase: 1n, proxyDepositFactor: 1n },
        });
    });
    const signs = () => jest.fn(async (): Promise<RoutedPlanResult> => planned());

    it('says a creation point not confirmed, or of another type, without planning a kill', async () => {
        for (const pkg of [record('pending'), record('verified', 'Staking'), { networks: {} }]) {
            mockPackage = pkg;
            const planRoute = signs();
            expect((await checkKill(ss58(PURE), planRoute, wallets)).blocks).toEqual([
                'creation-unverified',
            ]);
            expect(planRoute).not.toHaveBeenCalled();
        }
    });

    it('plans it from a confirmed one, and offers it when nothing else stops it', async () => {
        mockPackage = record('verified');
        const planRoute = signs();
        expect((await checkKill(ss58(PURE), planRoute, wallets)).blocks).toEqual([]);
        expect(planRoute).toHaveBeenCalledTimes(1);
    });
});
