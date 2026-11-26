import {
    accountDetails,
    accountItems,
    accountPageLeaves,
    type AccountDetailsInput,
    type ProxyRead,
} from '../account-details';
import { creationPointOf } from '../pure-creation-point';
import type { AccountRow } from '../accounts-overview';
import { USD_META } from '../fiat-currencies';
import { ratioOfNumber } from '../swap/rational';
import type { PendingItem } from '../pending-center';
import type { ProxyFilterTable } from '../proxy-filters';
import { publicKeyOf } from '../proxy-relations';
import { canStopFollowing, pureIntentNote } from '../pure-creation';
import { spawnedBy } from '../removal-facts';
import type { PureMetaRecord, RecoveryPackage } from '../wallet-recovery';
import type { StoredWallet } from '../../types/wallet';
import { key, relation, ss58 } from './fixtures/proxy-test-kit';

const MAIN = key('details main');
const NANO = key('details nano');
const TREASURY = key('details treasury');
const BOTS = key('details bots');
const VAULT = key('details vault');
const PURE = key('details pure');
const BOB = key('details bob');
const GUARDIAN = key('details guardian');
const OPS = key('details ops');
const ALICE = key('details alice');

const row = (id: string, publicKey: string, over: Partial<StoredWallet> = {}): StoredWallet => ({
    id,
    label: id,
    source: 'created',
    address: ss58(publicKey),
    createdAt: '2026-10-12T10:00:00.000Z',
    ...over,
});

const main = row('Main', MAIN);
const nano = row('Cold Nano', NANO, {
    source: 'ledger',
    ledger: {
        version: 1,
        protocol: 'generic',
        app: 'Polkadot',
        cryptoType: 'ed25519',
        ss58Prefix: 42,
        publicKey: NANO,
        derivationPath: "m/44'/354'/0'/0'/0'",
        accountIndex: 0,
        addressOffset: 0,
        deviceId: 'device-1',
        deviceModelName: 'Ledger Nano X',
    },
});
const treasury = row('Treasury', TREASURY, { source: 'viewonly' });
const bots = row('Bots Proxy', BOTS, { source: 'viewonly', signer: { v: 1, kind: 'delegated' } });
const pure = row('Ops pure', PURE, { source: 'viewonly', signer: { v: 1, kind: 'pure_proxy' } });
const alice = row('Alice', ALICE, { source: 'dev' });

/** A multisig row whose address is its signatories' own derivation. */
function multisigRow(id: string, signatories: string[], threshold: number): StoredWallet {
    // The descriptor proves itself against the address: derive it as the app does.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { deriveMultisigAddress } = require('../wallet-recovery');
    return {
        ...row(id, VAULT),
        source: 'viewonly',
        address: deriveMultisigAddress(signatories, threshold),
        signer: { v: 1, kind: 'multisig', signatories, threshold },
    };
}

/** Any; Staking, which reaches no proxy call; Governance, which may switch the fee off. */
const TABLE = {
    genesisHash: '0x00',
    specVersion: 486,
    blockHash: '0x00',
    types: [
        { index: 0, name: 'Any', deprecated: false, mode: { kind: 'allow-all' } },
        {
            index: 1,
            name: 'Staking',
            deprecated: false,
            mode: { kind: 'allow', calls: [{ pallet: 'SubtensorModule', call: 'add_stake' }] },
        },
        {
            index: 2,
            name: 'Governance',
            deprecated: false,
            mode: { kind: 'allow', calls: [{ pallet: 'Proxy', call: 'set_real_pays_fee' }] },
        },
    ],
} as unknown as ProxyFilterTable;

const proxies = (relations: ReturnType<typeof relation>[], over: Partial<ProxyRead> = {}) =>
    ({
        state: 'ready',
        relations,
        consents: new Set(),
        table: TABLE,
        reservedRao: 0n,
        frozenRao: 0n,
        depositRao: 0n,
        openAnnouncementsBy: new Map(),
        announcementsOpen: [],
        ...over,
    }) as ProxyRead;

const NONE_PROXIES = proxies([]);

function input(wallet: StoredWallet, over: Partial<AccountDetailsInput> = {}): AccountDetailsInput {
    const wallets = [main, nano, treasury, bots, pure, alice, wallet].filter(
        (entry, at, all) => all.findIndex(other => other.id === entry.id) === at
    );
    return {
        wallet,
        wallets,
        routedSigning: true,
        networkName: null,
        holdings: null,
        money: { taoUsdRate: null, isUsd: false, fiat: USD_META },
        proxies: NONE_PROXIES,
        storedRelations: [],
        intents: [],
        intentsChecked: new Set(),
        coldkey: 'none',
        delegateReach: () => null,
        signsAtOnce: () => false,
        preference: null,
        removed: null,
        relationsOf: new Map(wallets.map(entry => [entry.id, []])),
        expectedViews: new Set(wallets.map(entry => entry.id)),
        pendingFailed: false,
        creationPoint: null,
        sites: null,
        labelOf: address =>
            [main, nano, treasury, bots, pure, alice].find(entry => entry.address === address)
                ?.label ?? `${address.slice(0, 6)}…`,
        ...over,
    };
}

const fact = (model: ReturnType<typeof accountDetails>, role: string) =>
    model.facts.find(entry => entry.role === role);
const section = (model: ReturnType<typeof accountDetails>, id: string) =>
    model.sections.find(entry => entry.id === id);

describe('Account details, one model for every kind', () => {
    it('a key held here: its multisig, the pure proxies and accounts it acts for, its delegates', () => {
        const vault = multisigRow('Team vault', [ss58(MAIN), ss58(NANO), ss58(BOB)], 2);
        const model = accountDetails(
            input(main, {
                wallets: [main, nano, bots, vault, pure],
                proxies: proxies([relation(GUARDIAN, 'Any', 7200)]),
                relationsOf: new Map([
                    ['Bots Proxy', [relation(MAIN, 'Staking')]],
                    ['Main', []],
                    ['Cold Nano', []],
                    ['Team vault', []],
                    ['Ops pure', [relation(MAIN, 'Any')]],
                ]),
                expectedViews: new Set([
                    'Bots Proxy',
                    'Main',
                    'Cold Nano',
                    'Team vault',
                    'Ops pure',
                ]),
            })
        );
        expect(model.head).toMatchObject({ caption: 'Key on this phone' });
        expect(model.sheet.technical.find(entry => entry.label === 'Key type')?.value).toBe(
            'sr25519'
        );
        // In the extension's order, each headed by this account's role in it.
        expect(model.sections.map(entry => [entry.id, entry.role])).toEqual([
            ['pure-proxies', 'Delegate'],
            ['proxies', 'Delegate'],
            ['proxy-delegates', 'Real account'],
            ['signatory-of', undefined],
        ]);
        // "Signatory of" says of what: its count is in multisigs.
        expect(section(model, 'signatory-of')?.count).toBe('1 multisig');
        // Each row two lines; what it is to this account is its badge on the right.
        expect(section(model, 'signatory-of')?.rows[0].tag).toBe('2 of 3');
        expect(section(model, 'pure-proxies')?.rows.map(entry => [entry.label, entry.tag])).toEqual(
            [['Ops pure', 'Any']]
        );
        expect(section(model, 'proxies')?.rows.map(entry => [entry.label, entry.tag])).toEqual([
            ['Bots Proxy', 'Staking'],
        ]);
        // The two lists it acts for share one idea and one (?), on the first of them.
        expect(section(model, 'pure-proxies')?.help).toBe('account-acts-for');
        expect(section(model, 'proxies')?.help).toBeUndefined();
        expect(section(model, 'proxy-delegates')?.rows.map(entry => entry.tag)).toEqual([
            'Any · 7,200 blk',
        ]);
        // A key that pays for none of its delegates says nothing of it (2026-10-27).
        expect(model.realPaysFees).toEqual([]);
    });

    it('a key held here lists only the delegates it pays for, and changes it itself', () => {
        const model = accountDetails(
            input(main, {
                proxies: proxies(
                    [
                        relation(GUARDIAN, 'Staking'),
                        relation(OPS, 'Staking'),
                        relation(BOB, 'Any', 7200),
                    ],
                    { consents: new Set([GUARDIAN, BOB]) }
                ),
            })
        );
        // It signs the change itself, no proxy between: no Any rule; a delayed one still says why.
        expect(
            model.realPaysFees?.map(entry => [entry.delegate, entry.changeable, entry.reason])
        ).toEqual([
            [GUARDIAN, true, null],
            [BOB, false, 'Doesn’t apply to delayed calls'],
        ]);
        // A watched row is not a key here: nothing is said of it.
        expect(
            accountDetails(
                input(treasury, {
                    proxies: proxies([relation(GUARDIAN, 'Any')], {
                        consents: new Set([GUARDIAN]),
                    }),
                })
            ).realPaysFees
        ).toBeNull();
    });

    it('a key alone: an empty section is not shown', () => {
        const model = accountDetails(input({ ...main, cryptoType: 'ed25519' }));
        expect(model.sheet.technical.find(entry => entry.label === 'Key type')?.value).toBe(
            'ed25519'
        );
        expect(model.sections).toEqual([]);
    });

    it('a coldkey swap: its state, or that it could not be checked; nothing when none', () => {
        const model = accountDetails(input(main, { coldkey: 'announced' }));
        expect(fact(model, 'Coldkey swap')?.value).toBe('Announced');
        expect(
            fact(accountDetails(input(main, { coldkey: 'failed' })), 'Coldkey swap')?.value
        ).toBe('Could not check');
        expect(
            fact(accountDetails(input(main, { coldkey: 'none' })), 'Coldkey swap')
        ).toBeUndefined();
    });

    it('a Ledger not linked asks to connect it; a linked one does not', () => {
        expect(accountDetails(input(nano)).notice).toBeNull();
        const unlinked = { ...nano, ledger: { ...nano.ledger!, deviceId: undefined } };
        const model = accountDetails(input(unlinked));
        expect(model.notice).toEqual({
            text: 'Connect it once to link it',
            action: 'connect-ledger',
        });
        expect(model.head.caption).toBeNull();
    });

    it('a failed read of its delegates never reads as none', () => {
        const model = accountDetails(input(treasury, { proxies: { state: 'failed' } }));
        expect(section(model, 'proxy-delegates')).toMatchObject({
            state: 'failed',
            words: 'Could not read its delegates',
        });
        expect(model.realPaysFees).toBeNull();
    });

    it('a row reached through a kept route: the route in the sheet and as its default', () => {
        const model = accountDetails(
            input(bots, {
                proxies: proxies([relation(MAIN, 'Staking')]),
                preference: {
                    v: 2,
                    prefix: [
                        {
                            kind: 'proxy',
                            real: ss58(BOTS),
                            delegate: ss58(MAIN),
                            proxyType: 'Staking',
                            delay: 0,
                        },
                    ],
                    updatedAt: 1,
                },
            })
        );
        expect(model.sheet.route?.accounts).toEqual([BOTS, MAIN]);
        expect(model.defaultRoute).toMatchObject({ kind: 'kept' });
    });

    it('a default route a read removed says so', () => {
        const removed = accountDetails(input(bots, { removed: { reason: 'gone', at: 1 } }));
        expect(removed.defaultRoute).toMatchObject({ kind: 'removed' });
    });

    it('a multisig: its threshold, its signatories as two-line rows, its setup to share', () => {
        const unlinked = { ...nano, ledger: { ...nano.ledger!, deviceId: undefined } };
        const vault = multisigRow('Team vault', [ss58(MAIN), ss58(NANO), ss58(BOB)], 2);
        const model = accountDetails(
            input(vault, {
                wallets: [main, unlinked, vault],
                proxies: proxies([relation(OPS, 'Staking')]),
            })
        );
        expect(fact(model, 'Threshold')?.value).toBe('2 of 3 signatories');
        expect(fact(model, 'Signs')).toBeUndefined();
        // The person knows their own accounts: no line says which are theirs.
        expect(section(model, 'signatories')?.rows.map(entry => entry.tag)).toEqual([
            undefined,
            undefined,
            undefined,
        ]);
        // Its own on this phone first, then the rest, each in the setup's order.
        const mixed = multisigRow('Mixed', [ss58(BOB), ss58(MAIN), ss58(OPS), ss58(NANO)], 2);
        expect(
            section(
                accountDetails(input(mixed, { wallets: [main, nano, mixed] })),
                'signatories'
            )?.rows.map(entry => entry.address)
        ).toEqual([ss58(MAIN), ss58(NANO), ss58(BOB), ss58(OPS)]);
        // Its setup is shared from its menu alone: no row of the sheet opens it.
        expect(model.sheet.technical.map(entry => entry.label)).not.toContain('Share setup');
    });

    it('a pure proxy: its creation point here, elsewhere or missing', () => {
        const meta: PureMetaRecord = {
            address: ss58(PURE),
            spawner: ss58(MAIN),
            proxyType: 'Any',
            index: 0,
            height: 4_812_330,
            extIndex: 2,
            status: 'verified',
        };
        const here = accountDetails(
            input(pure, {
                creationPoint: { kind: 'here', meta },
                proxies: proxies([relation(MAIN, 'Any')]),
            })
        );
        expect(fact(here, 'Created at')?.value).toBe('Block 4,812,330 · 2');
        expect(fact(here, 'Spawned by')).toMatchObject({ value: 'Main', heldId: main.id });
        expect(section(here, 'proxy-delegates')?.rows[0].tag).toBe('Any');
        // The creation point is given away from its menu alone: no technical row repeats it.
        expect(here.sheet.technical.map(entry => entry.label)).not.toEqual(
            expect.arrayContaining(['Creation point', 'Created as'])
        );
        const none = accountDetails(input(pure, { creationPoint: { kind: 'none' } }));
        expect(fact(none, 'Created at')?.value).toBe('Not on this phone');
    });

    it('off routed signing: proxies and proxy delegates are unavailable, no default route', () => {
        const model = accountDetails(
            input(main, {
                routedSigning: false,
                proxies: { state: 'off', off: 'Unavailable on Custom Network' },
                networkName: 'Custom Network',
            })
        );
        expect(section(model, 'proxy-delegates')).toMatchObject({
            state: 'off',
            words: 'Unavailable on Custom Network',
        });
        expect(section(model, 'proxies')).toMatchObject({
            state: 'off',
            words: 'Unavailable on Custom Network',
        });
        expect(model.defaultRoute).toBeNull();
        expect(model.sheet.technical.find(entry => entry.label === 'Network')?.value).toBe(
            'Custom Network'
        );
    });

    it('the accounts it acts for wait for every read it needs, and fails only when the read did', () => {
        const waiting = accountDetails(input(main, { relationsOf: new Map() }));
        expect(section(waiting, 'proxies')?.state).toBe('loading');
        const failed = accountDetails(input(main, { relationsOf: new Map(), pendingFailed: true }));
        expect(section(failed, 'proxies')?.state).toBe('failed');
    });

    it('real account pays fees: on a proxy or a pure only, every delegate, greyed where it cannot apply', () => {
        const vault = multisigRow('Team vault', [ss58(MAIN), ss58(NANO), ss58(BOB)], 2);
        const model = accountDetails(
            input(pure, {
                wallets: [main, nano, vault, pure],
                proxies: proxies(
                    [
                        relation(MAIN, 'Any'),
                        relation(NANO, 'Staking', 7200),
                        relation(publicKeyOf(vault.address), 'Any'),
                        relation(GUARDIAN, 'Staking'),
                    ],
                    { consents: new Set([GUARDIAN]) }
                ),
            })
        );
        // Every delegate is listed. A delayed one's calls are announced, a multisig's signed by its
        // signatory: the chain moves neither fee, so both are greyed and say why.
        expect(
            model.realPaysFees?.map(entry => [entry.label, entry.changeable, entry.reason])
        ).toEqual([
            ['Main', true, null],
            ['Cold Nano', false, 'Doesn’t apply to delayed calls'],
            [`${vault.address.slice(0, 6)}…`, false, 'Doesn’t apply to a multisig'],
            [`${ss58(GUARDIAN).slice(0, 6)}…`, true, null],
        ]);
        expect(model.realPaysFees?.find(entry => entry.delegate === GUARDIAN)?.on).toBe(true);
    });

    it('real account pays fees: only an Any proxy here turns it on; a narrower one at most off', () => {
        const through = (type: string, on: boolean) =>
            accountDetails(
                input(bots, {
                    proxies: proxies([relation(MAIN, type)], {
                        consents: new Set(on ? [MAIN] : []),
                    }),
                })
            ).realPaysFees?.[0];
        // Why this phone cannot change it is the caption's (?), not the row's.
        expect(through('Staking', false)).toMatchObject({ changeable: false, reason: null });
        expect(through('Staking', true)).toMatchObject({ changeable: false, reason: null });
        expect(through('Governance', true)).toMatchObject({ changeable: true, reason: null });
        expect(through('Governance', false)?.changeable).toBe(false);
        // No proxy of it on this phone: nothing here can sign for it.
        expect(
            accountDetails(input(bots, { proxies: proxies([relation(GUARDIAN, 'Any')]) }))
                .realPaysFees?.[0]
        ).toMatchObject({ changeable: false, reason: null });
    });

    it('its balance and stake are facts that open its wallet; the rest of its holdings in the sheet', () => {
        const RAO = 1_000_000_000n;
        const held = (basketRao: bigint) =>
            ({
                kind: 'ready',
                snapshot: { unstakedRao: 2n * RAO, basket: { redeemableRao: basketRao } },
                valuation: { positions: [], knownRao: 2n * RAO + basketRao },
            }) as unknown as AccountRow;
        const labels = (model: ReturnType<typeof accountDetails>) =>
            model.sheet.holdings.map(entry => entry.label);
        const bare = accountDetails(input(main, { holdings: held(0n) }));
        // The free balance and the stake, as the extension's page says them; no figure in the head.
        expect(bare.facts.map(entry => [entry.role, entry.opensWallet === true])).toEqual([
            ['Address', false],
            ['Balance', true],
            ['Staked', true],
        ]);
        expect(fact(bare, 'Balance')?.value).toBe('2.0000 τ');
        expect(bare.head).toEqual({ caption: 'Key on this phone', warnings: [] });
        expect(labels(bare)).toEqual([]);
        const full = accountDetails(
            input(main, {
                holdings: held(RAO),
                proxies: proxies([], { reservedRao: 186_000_000n, frozenRao: RAO }),
            })
        );
        expect(labels(full)).toEqual(['Reserved', 'Frozen', 'Root dividends']);
        expect(full.sheet.holdings.find(entry => entry.label === 'Reserved')?.value).toBe(
            '0.1860 τ'
        );
        // In the page's money, the sheet's figures as the facts: from rao, rounded down.
        const dollars = accountDetails(
            input(main, {
                holdings: held(RAO),
                proxies: proxies([], { reservedRao: 186_000_000n }),
                money: { taoUsdRate: ratioOfNumber(2)!, isUsd: true, fiat: USD_META },
            })
        );
        expect(fact(dollars, 'Balance')?.value).toBe('$4.00');
        expect(dollars.sheet.holdings.map(entry => entry.value)).toEqual(['$0.37', '$2.00']);
        // Not read: it says so, and opens nothing.
        const failed = accountDetails(input(main, { holdings: { kind: 'failed' } }));
        expect(fact(failed, 'Balance')).toMatchObject({ value: 'Not read', opensWallet: false });
        expect(accountDetails(input(main)).sheet.holdings).toEqual([]);
    });

    it('a hundred signatories: all in the model, each named once', () => {
        const signatories = Array.from({ length: 100 }, (_, at) => ss58(key(`signatory ${at}`)));
        const vault = multisigRow('Team vault', signatories, 51);
        const labelOf = jest.fn((address: string) => address.slice(0, 6));
        const model = accountDetails(input(vault, { wallets: [vault], labelOf }));
        expect(section(model, 'signatories')?.rows).toHaveLength(100);
        expect(fact(model, 'Threshold')?.value).toBe('51 of 100 signatories');
        const named = labelOf.mock.calls.map(([address]) => address);
        for (const signatory of signatories)
            expect(named.filter(address => address === signatory)).toHaveLength(1);
    });

    it('names no real account while a read is missing, even with a row found', () => {
        const relationsOf = new Map([[treasury.id, [relation(MAIN, 'Staking')]]]);
        const partial = accountDetails(
            input(main, { relationsOf, expectedViews: new Set([treasury.id, bots.id]) })
        );
        expect(section(partial, 'proxies')?.state).toBe('loading');
        expect(section(partial, 'proxies')?.rows).toEqual([]);
        const failed = accountDetails(
            input(main, {
                relationsOf,
                expectedViews: new Set([treasury.id, bots.id]),
                pendingFailed: true,
            })
        );
        expect(section(failed, 'proxies')?.state).toBe('failed');
        const whole = accountDetails(
            input(main, { relationsOf, expectedViews: new Set([treasury.id]) })
        );
        expect(section(whole, 'proxies')?.rows.map(entry => entry.label)).toEqual(['Treasury']);
    });

    it('a pure proxy whose package is not read yet claims no creation point', () => {
        const model = accountDetails(input(pure, { creationPoint: null }));
        expect(fact(model, 'Created at')).toBeUndefined();
    });

    it('finds a pure proxy’s creation point here, kept for another chain, or nowhere', () => {
        const meta = (status: PureMetaRecord['status']): PureMetaRecord => ({
            address: ss58(PURE),
            spawner: ss58(MAIN),
            proxyType: 'Any',
            index: 0,
            height: 7,
            extIndex: 1,
            status,
        });
        const pkg = (slices: Record<string, PureMetaRecord[]>) =>
            ({
                networks: Object.fromEntries(
                    Object.entries(slices).map(([genesis, metas]) => [
                        genesis,
                        {
                            pureMetas: Object.fromEntries(
                                metas.map(entry => [entry.address, entry])
                            ),
                        },
                    ])
                ),
            }) as unknown as RecoveryPackage;
        expect(creationPointOf(pkg({ g1: [meta('verified')] }), ss58(PURE), 'g1').kind).toBe(
            'here'
        );
        expect(creationPointOf(pkg({ g1: [meta('unverified')] }), ss58(PURE), 'g1').kind).toBe(
            'none'
        );
        // Another network's point is not this one's: such a pure is not shown here at all.
        expect(creationPointOf(pkg({ g2: [meta('verified')] }), ss58(PURE), 'g1').kind).toBe(
            'none'
        );
        expect(creationPointOf(null, ss58(PURE), 'g1').kind).toBe('none');
        expect(spawnedBy(pkg({ g1: [meta('verified')] }), ss58(MAIN), 'g1')).toHaveLength(1);
        expect(spawnedBy(pkg({ g1: [meta('verified')] }), ss58(MAIN), 'g2')).toEqual([]);
    });
});

describe('what waits on an account', () => {
    const op = (multisig: string, callHash: string) =>
        ({ kind: 'multisig-op', multisig, operation: { callHash } }) as unknown as PendingItem;
    const announcement = (real: string) =>
        ({
            kind: 'announcement',
            real,
            delegate: MAIN,
            callHash: '0x01',
            height: 1,
        }) as unknown as PendingItem;

    it('takes all of its own view, and only the operations of its multisigs, each once', () => {
        const own = [announcement(MAIN), op(VAULT, '0xaa')];
        const vault = [announcement(VAULT), op(VAULT, '0xaa'), op(VAULT, '0xbb')];
        const [mine, theirs] = accountItems(own, [vault]);
        expect(mine).toEqual(own);
        expect(theirs).toEqual([op(VAULT, '0xbb')]);
    });
});

describe('a relation the chain no longer holds', () => {
    /** A relation kept here, as the sync writes it: ss58 keys, found or Not found. */
    const kept = (
        real: string,
        delegate: string,
        proxyType: string,
        verified: boolean,
        delay = 0
    ) => ({
        id: `chain-proxy:${delegate}:${proxyType}`,
        kind: 'proxy',
        realAddress: ss58(real),
        delegateAddress: ss58(delegate),
        proxyType,
        delay,
        createdAt: '2026-10-01T00:00:00.000Z',
        verified,
        realPaysFee: false,
    });
    const delegates = (model: ReturnType<typeof accountDetails>) =>
        section(model, 'proxy-delegates');

    it('is listed after the chain’s own, says Not found, and carries the relation to forget', () => {
        const model = accountDetails(
            input(main, {
                proxies: proxies([relation(BOB, 'Staking')]),
                storedRelations: [
                    kept(MAIN, BOB, 'Staking', true),
                    kept(MAIN, GUARDIAN, 'Any', false, 5),
                ],
            })
        );
        expect(delegates(model)?.rows.map(entry => [entry.tag, entry.notFound?.proxyType])).toEqual(
            [
                ['Staking', undefined],
                ['Any · 5 blk', 'Any'],
            ]
        );
        expect(delegates(model)?.rows[1].notFound).toEqual({
            real: ss58(MAIN),
            delegate: ss58(GUARDIAN),
            proxyType: 'Any',
            delay: 5,
        });
        expect(model.head.warnings).toEqual(['proxy-not-found']);
        // The section's one (?) stays the types'.
        expect(delegates(model)?.help).toBe('proxy-types');
    });

    it('shows the section when every relation it had is Not found', () => {
        const model = accountDetails(
            input(main, { storedRelations: [kept(MAIN, BOB, 'Staking', false)] })
        );
        expect(delegates(model)).toMatchObject({ state: 'rows' });
        expect(delegates(model)?.rows).toHaveLength(1);
    });

    it('is none while its proxies load or failed, and never on a pure', () => {
        const stored = [kept(MAIN, BOB, 'Staking', false)];
        for (const read of [{ state: 'loading' }, { state: 'failed' }] as const) {
            const model = accountDetails(input(main, { proxies: read, storedRelations: stored }));
            expect(delegates(model)?.rows ?? []).toEqual([]);
            expect(model.head.warnings).toEqual([]);
        }
        const asPure = accountDetails(
            input(pure, {
                proxies: proxies([relation(BOB, 'Any')]),
                storedRelations: [kept(PURE, GUARDIAN, 'Any', false)],
            })
        );
        expect(delegates(asPure)?.rows.every(entry => !entry.notFound)).toBe(true);
        expect(asPure.head.warnings).toEqual([]);
    });

    it('is not one the live read holds, nor another account’s, nor one that does not read', () => {
        const model = accountDetails(
            input(main, {
                proxies: proxies([relation(BOB, 'Staking')]),
                storedRelations: [
                    // Read live again before the sync marked it found.
                    kept(MAIN, BOB, 'Staking', false),
                    kept(NANO, GUARDIAN, 'Any', false),
                    { ...kept(MAIN, OPS, 'Any', false), delegateAddress: 'not an address' },
                    // An account's proxy of itself the sync never judges.
                    kept(MAIN, MAIN, 'Any', false),
                ],
            })
        );
        expect(delegates(model)?.rows.map(entry => entry.notFound)).toEqual([undefined]);
        expect(model.head.warnings).toEqual([]);
    });

    it('marks a pure whose own proxies read empty as gone', () => {
        expect(accountDetails(input(pure, { proxies: NONE_PROXIES })).head.warnings).toEqual([
            'pure-gone',
        ]);
        expect(
            accountDetails(input(pure, { proxies: proxies([relation(BOB, 'Any')]) })).head.warnings
        ).toEqual([]);
        expect(
            accountDetails(input(pure, { proxies: { state: 'loading' } })).head.warnings
        ).toEqual([]);
    });
});

describe('what the Proxies page said, on the account’s own page (2026-10-29)', () => {
    const RAO = 1_000_000_000n;
    const ready = {
        kind: 'ready',
        snapshot: { unstakedRao: 2n * RAO, basket: { redeemableRao: 0n } },
        valuation: { positions: [], knownRao: 2n * RAO },
    } as unknown as AccountRow;
    const holdingsOf = (model: ReturnType<typeof accountDetails>) =>
        model.sheet.holdings.map(entry => entry.label);
    const delegates = (model: ReturnType<typeof accountDetails>) =>
        section(model, 'proxy-delegates');

    it('lets its own live relations be removed from here, and says so with an Edit', () => {
        const model = accountDetails(input(main, { proxies: proxies([relation(BOB, 'Staking')]) }));
        expect(delegates(model)?.editable).toBe(true);
        expect(delegates(model)?.rows[0].removes).toEqual({
            delegate: BOB,
            proxyType: 'Staking',
            delay: 0,
        });
    });

    it('says a retired type, and the only full-control proxy of an account no key here holds', () => {
        const retired = {
            ...TABLE,
            types: TABLE.types.map(type =>
                type.name === 'Staking' ? { ...type, deprecated: true } : type
            ),
        } as unknown as ProxyFilterTable;
        const model = accountDetails(
            input(pure, {
                proxies: proxies([relation(BOB, 'Any'), relation(OPS, 'Staking')], {
                    table: retired,
                } as Partial<ProxyRead>),
            })
        );
        expect(delegates(model)?.rows.map(entry => entry.note)).toEqual([
            'Only full-control proxy',
            'Retired, remove only',
        ]);
        // A key here holds its own account: no proxy of it is the last way in.
        const keyed = accountDetails(input(main, { proxies: proxies([relation(BOB, 'Any')]) }));
        expect(delegates(keyed)?.rows[0].note).toBeUndefined();
    });

    it('keeps Remove, inactive, where its operation page would refuse it, in that page’s words', () => {
        // The only full-control proxy of a pure: kept, by the rule the page refuses it by.
        const guarded = accountDetails(
            input(pure, { proxies: proxies([relation(BOB, 'Any'), relation(OPS, 'Staking')]) })
        );
        expect(delegates(guarded)?.rows.map(entry => entry.removeBlock)).toEqual([
            {
                text: 'It would be left with no full-control proxy.',
                topic: 'remove-last-controller',
            },
            undefined,
        ]);
        // A delegate with an announcement still open: named by what clears it from here.
        const announcing = accountDetails(
            input(main, {
                proxies: proxies([relation(BOB, 'Staking')], {
                    openAnnouncementsBy: new Map([[BOB, 1]]),
                    announcementsOpen: [
                        { delegate: BOB, callHash: `0x${'a'.repeat(64)}`, height: 7 },
                    ],
                } as Partial<ProxyRead>),
                signsAtOnce: account => account === publicKeyOf(main.address),
            })
        );
        expect(delegates(announcing)?.rows[0].removeBlock).toEqual({
            text: 'An announcement through it is still open. Reject it first.',
        });
        // An account no key here holds and no route reaches: its page could remove none.
        const unreached = accountDetails(
            input(bots, {
                proxies: proxies([relation(BOB, 'Staking')]),
                delegateReach: address => (address === bots.address ? 'none' : null),
            })
        );
        expect(delegates(unreached)?.rows[0].removeBlock).toEqual({
            text: 'No key on this phone can sign for this account.',
        });
        // Nothing keeps it: no block.
        const free = accountDetails(input(main, { proxies: proxies([relation(BOB, 'Staking')]) }));
        expect(delegates(free)?.rows[0].removeBlock).toBeUndefined();
    });

    it('says the full-control proxy whose removal leaves this phone without the pure', () => {
        const bob = row('Bob', BOB);
        const model = accountDetails(
            input(pure, {
                wallets: [main, bob, pure],
                proxies: proxies([relation(BOB, 'Any'), relation(OPS, 'Any')]),
            })
        );
        expect(delegates(model)?.rows.map(entry => entry.note)).toEqual([
            'Only full-control proxy on this phone',
            undefined,
        ]);
    });

    it('lists the pures it is creating with where each stands', () => {
        const intent = {
            id: 'intent-1',
            kind: 'pure-proxy',
            spawner: main.address,
            label: 'Vault',
            proxyType: 'Any',
            index: 0,
            path: [],
            state: 'submitted',
            createdAt: 0,
        } as never;
        const model = accountDetails(
            input(main, { intents: [intent], intentsChecked: new Set(['intent-1']) })
        );
        // Where its creation stands, as the Proxies page said it, read with what was checked.
        expect(model.pureIntents).toEqual([
            {
                id: 'intent-1',
                label: 'Vault',
                note: pureIntentNote(intent, true),
                shareNeeded: false,
                opens: canStopFollowing(intent),
                addable: (intent as { proxyType?: string }).proxyType === 'Any',
            },
        ]);
        const waiting = accountDetails(
            input(main, { intents: [{ ...(intent as object), shareNeeded: true } as never] })
        );
        expect(waiting.pureIntents[0]).toMatchObject({
            note: 'Import a signatory’s share',
            shareNeeded: true,
        });
        expect(
            accountDetails(input(main, { routedSigning: false, intents: [intent] })).pureIntents
        ).toEqual([]);
    });

    it('says what its proxies hold reserved, in the page’s money, only when they hold some', () => {
        const withDeposit = accountDetails(
            input(main, {
                holdings: ready,
                proxies: proxies([relation(BOB, 'Any')], {
                    reservedRao: RAO,
                    depositRao: RAO / 2n,
                } as Partial<ProxyRead>),
            })
        );
        expect(
            withDeposit.sheet.holdings.find(row => row.label === 'Reserved for proxies')
        ).toEqual({ label: 'Reserved for proxies', value: '0.5000 τ', help: 'proxy-deposit' });
        // Beside Reserved, in the page's money.
        expect(holdingsOf(withDeposit).slice(0, 2)).toEqual(['Reserved', 'Reserved for proxies']);
        const without = accountDetails(
            input(main, {
                holdings: ready,
                proxies: proxies([relation(BOB, 'Any')], {
                    reservedRao: RAO,
                } as Partial<ProxyRead>),
            })
        );
        expect(holdingsOf(without)).not.toContain('Reserved for proxies');
    });
});

describe('the account’s page leaving', () => {
    it('leaves once its account is gone from a whole list, never under a sheet', () => {
        expect(accountPageLeaves({ present: true, listWhole: true, sheetShown: false })).toBe(
            'stay'
        );
        // Before the pures are read, a pure is not in the list: not gone.
        expect(accountPageLeaves({ present: false, listWhole: false, sheetShown: false })).toBe(
            'stay'
        );
        expect(accountPageLeaves({ present: false, listWhole: true, sheetShown: true })).toBe(
            'wait'
        );
        expect(accountPageLeaves({ present: false, listWhole: true, sheetShown: false })).toBe(
            'leave'
        );
    });
});
