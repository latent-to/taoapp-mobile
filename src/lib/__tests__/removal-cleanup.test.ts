import { operationMethod } from '../account-operation';
import { removedRelations } from '../call-dispatch';
import {
    afterRemovalWait,
    announcedRemovals,
    announcedRevoke,
    awaitRemovalVerdict,
    executedKills,
    FINALITY_POLL_MS,
    FINALITY_WAIT_MS,
    removalExpectedOf,
    removalSettled,
    settledRemoval,
    settledRemovedTriples,
    settlingWords,
    type RemovalChain,
} from '../removal-cleanup';
import { key, read, relation, ss58 } from './fixtures/proxy-test-kit';

const REAL = key('cleanup real');
const PURE = key('cleanup pure');
const SPAWNER = key('cleanup spawner');
const A = key('cleanup a');
const B = key('cleanup b');

const giveUp = operationMethod({
    op: 'give-up-proxy',
    relations: [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)],
});
const removedEvent = (real: string, delegate: string, type: string, delay: number) => ({
    section: 'proxy',
    method: 'ProxyRemoved',
    data: [ss58(real), ss58(delegate), type, String(delay)],
});
const killedEvent = (pure: string) => ({
    section: 'proxy',
    method: 'PureKilled',
    data: [ss58(pure), ss58(SPAWNER), 'Any', '0'],
});
const lists = (relations: ReturnType<typeof relation>[]) => ({ relations, depositRao: 0n });

describe('the relations a call ends', () => {
    it('are found as the real they run as, through a proxy and an announced run', () => {
        const expected = [
            { real: REAL, delegate: A, proxyType: 'Staking', delay: 0 },
            { real: REAL, delegate: B, proxyType: 'Any', delay: 7_200 },
        ];
        expect(
            removedRelations(
                read({
                    moduleName: 'Proxy',
                    callName: 'proxy',
                    args: { real: REAL, force_proxy_type: null, call: giveUp },
                }),
                A
            )
        ).toEqual(expected);
        expect(
            removedRelations(
                read({
                    moduleName: 'Proxy',
                    callName: 'proxy_announced',
                    args: { delegate: A, real: REAL, force_proxy_type: null, call: giveUp },
                }),
                key('cleanup executor')
            )
        ).toEqual(expected);
        expect(removedRelations(read(giveUp), REAL)).toEqual(expected);
        expect(
            removedRelations(
                read({ moduleName: 'System', callName: 'remark', args: { remark: '0x00' } }),
                REAL
            )
        ).toEqual([]);
    });
});

describe('whether a removal lets the row go', () => {
    const expected = {
        kind: 'give-up' as const,
        real: REAL,
        relations: [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)],
    };
    const both = [removedEvent(REAL, A, 'Staking', 0), removedEvent(REAL, B, 'Any', 7_200)];

    it('a give-up: every relation removed by its event, and none of them left on the finalized block', () => {
        expect(removalSettled({ expected, events: both, finalized: lists([]) })).toBe(true);
        // Another relation of the real, not ended here, may stay.
        expect(
            removalSettled({
                expected,
                events: both,
                finalized: lists([relation(key('cleanup multisig'), 'Any', 0)]),
            })
        ).toBe(true);
    });

    it('keeps the row on anything less', () => {
        expect(removalSettled({ expected, events: [both[0]], finalized: lists([]) })).toBe(false);
        expect(
            removalSettled({
                expected,
                events: both,
                finalized: lists([relation(B, 'Any', 7_200)]),
            })
        ).toBe(false);
        expect(removalSettled({ expected, events: both, finalized: undefined })).toBe(false);
        // The same relation of another real, or with another delay, is not this one.
        expect(
            removalSettled({
                expected,
                events: [removedEvent(key('cleanup elsewhere'), A, 'Staking', 0), both[1]],
                finalized: lists([]),
            })
        ).toBe(false);
        expect(
            removalSettled({
                expected,
                events: [removedEvent(REAL, A, 'Staking', 1), both[1]],
                finalized: lists([]),
            })
        ).toBe(false);
        const unreadable = { ...both[0], data: ['garbled', ss58(A), 'Staking', '0'] };
        expect(
            removalSettled({ expected, events: [...both, unreadable], finalized: lists([]) })
        ).toBe(false);
        expect(
            removalSettled({
                expected: { ...expected, relations: [] },
                events: both,
                finalized: lists([]),
            })
        ).toBe(false);
    });

    it('a kill: its event for this pure, and its proxy list gone', () => {
        const kill = { kind: 'kill' as const, pure: PURE };
        expect(
            removalSettled({ expected: kill, events: [killedEvent(PURE)], finalized: lists([]) })
        ).toBe(true);
        expect(
            removalSettled({
                expected: kill,
                events: [killedEvent(key('cleanup other pure'))],
                finalized: lists([]),
            })
        ).toBe(false);
        expect(
            removalSettled({
                expected: kill,
                events: [killedEvent(PURE)],
                finalized: lists([relation(SPAWNER, 'Any', 0)]),
            })
        ).toBe(false);
    });
});

describe('waiting for a removal to be final', () => {
    const receipt = { blockHash: `0x${'aa'.repeat(32)}`, extrinsicIndex: 2 };
    const expected = { kind: 'kill' as const, pure: PURE };
    const chain = (overrides: Partial<RemovalChain> = {}): RemovalChain & { waits: number } => {
        let finalized = 99;
        const out = {
            waits: 0,
            finalizedHeight: async () => finalized,
            blockNumber: async () => 100,
            blockHashAt: async () => receipt.blockHash,
            events: async () => [killedEvent(PURE)],
            proxiesAt: async () => ({ relations: [], depositRao: 0n }),
            wait: async () => {
                out.waits += 1;
                finalized += 1;
            },
            ...overrides,
        };
        return out;
    };

    it('reads the verdict once the block is final on the canonical chain', async () => {
        const c = chain();
        await expect(
            awaitRemovalVerdict(c, { expected, receipt, current: () => true })
        ).resolves.toEqual({
            settled: true,
            events: [killedEvent(PURE)],
            finalized: { relations: [], depositRao: 0n },
            // What a relation forgotten here is settled at.
            height: 100,
        });
        expect(c.waits).toBe(1);
    });

    it('keeps the row on anything short of it', async () => {
        const retracted = chain({ blockHashAt: async () => `0x${'bb'.repeat(32)}` });
        await expect(
            awaitRemovalVerdict(retracted, { expected, receipt, current: () => true })
        ).resolves.toBeNull();
        const left = chain();
        await expect(
            awaitRemovalVerdict(left, { expected, receipt, current: () => false })
        ).resolves.toBeNull();
        const never = chain({ finalizedHeight: async () => 0 });
        await expect(
            awaitRemovalVerdict(never, { expected, receipt, current: () => true })
        ).resolves.toBeNull();
        expect(never.waits).toBe(FINALITY_WAIT_MS / FINALITY_POLL_MS);
        const unknown = chain({ blockNumber: async () => null });
        await expect(
            awaitRemovalVerdict(unknown, { expected, receipt, current: () => true })
        ).resolves.toBeNull();
        const stillListed = chain({
            proxiesAt: async () => ({ relations: [relation(A, 'Any', 0)], depositRao: 1n }),
        });
        // Read, and not settled: the row stays.
        await expect(
            awaitRemovalVerdict(stillListed, { expected, receipt, current: () => true })
        ).resolves.toMatchObject({ settled: false });
    });
});

describe('what a signature that ran is expected to remove', () => {
    it('names the pure destroyed, or the exact relations ended of the real', () => {
        const relations = [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)];
        expect(
            removalExpectedOf(
                { op: 'kill-pure', spawner: SPAWNER, index: 0, height: 9, extIndex: 1 },
                ss58(PURE)
            )
        ).toEqual({ kind: 'kill', pure: PURE });
        expect(removalExpectedOf({ op: 'give-up-proxy', relations }, ss58(REAL))).toEqual({
            kind: 'give-up',
            real: REAL,
            relations,
        });
    });

    it('names the relation a revoke from Account details ends, the account staying', () => {
        expect(
            removalExpectedOf(
                { op: 'remove-proxy', delegate: A, proxyType: 'Staking', delay: 0 },
                ss58(REAL)
            )
        ).toEqual({ kind: 'revoke', real: REAL, relations: [relation(A, 'Staking', 0)] });
    });

    it('expects nothing of a step that removes nothing', () => {
        expect(removalExpectedOf({ op: 'create-pure', label: 'Vault' }, ss58(REAL))).toBeNull();
    });
});

describe('what an announcement run here removes', () => {
    const kill = operationMethod({
        op: 'kill-pure',
        spawner: SPAWNER,
        index: 0,
        height: 9,
        extIndex: 1,
    });

    it('names a pure row it kills, and a proxy row whose relations it ends', () => {
        expect(
            announcedRemovals({
                structure: read(kill),
                real: PURE,
                pures: [PURE],
                proxies: [],
                keysHere: [A],
            })
        ).toEqual([{ kind: 'kill', pure: PURE }]);
        expect(
            announcedRemovals({
                structure: read(giveUp),
                real: REAL,
                pures: [PURE],
                proxies: [REAL],
                keysHere: [A, B],
            })
        ).toEqual([
            {
                kind: 'give-up',
                real: REAL,
                relations: [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)],
                keysHere: [A, B],
            },
        ]);
    });

    it('names nothing for a row it does not touch', () => {
        expect(
            announcedRemovals({
                structure: read(giveUp),
                real: REAL,
                pures: [PURE],
                proxies: [],
                keysHere: [A],
            })
        ).toEqual([]);
        expect(
            announcedRemovals({
                structure: read({
                    moduleName: 'System',
                    callName: 'remark',
                    args: { remark: '0x00' },
                }),
                real: PURE,
                pures: [PURE],
                proxies: [PURE],
                keysHere: [A],
            })
        ).toEqual([]);
    });

    it('lets a proxy row go only once no key here is left its proxy', () => {
        const expected = {
            kind: 'give-up' as const,
            real: REAL,
            relations: [relation(A, 'Staking', 0)],
            keysHere: [A, B],
        };
        const events = [removedEvent(REAL, A, 'Staking', 0)];
        expect(removalSettled({ expected, events, finalized: lists([]) })).toBe(true);
        expect(
            removalSettled({ expected, events, finalized: lists([relation(B, 'Any', 0)]) })
        ).toBe(false);
        expect(
            removalSettled({
                expected,
                events,
                finalized: lists([relation(key('cleanup multisig'), 'Any', 0)]),
            })
        ).toBe(true);
    });
});

describe('after a removal’s verdict wait', () => {
    const kind = 'give-up' as const;

    it('does nothing once the page is left', () => {
        expect(afterRemovalWait({ open: false, sameNetwork: true, settled: true, kind })).toBe(
            'nothing'
        );
    });

    it('ends the wait and keeps the account when another network came into view', () => {
        // Whatever the wait answered: on another network the verdict cannot be read.
        expect(afterRemovalWait({ open: true, sameNetwork: false, settled: false, kind })).toBe(
            'stay'
        );
        expect(afterRemovalWait({ open: true, sameNetwork: false, settled: true, kind })).toBe(
            'stay'
        );
    });

    it('removes the row only on a verdict read on its own network', () => {
        expect(afterRemovalWait({ open: true, sameNetwork: true, settled: true, kind })).toBe(
            'remove'
        );
        expect(
            afterRemovalWait({ open: true, sameNetwork: true, settled: true, kind: 'kill' })
        ).toBe('remove');
        expect(afterRemovalWait({ open: true, sameNetwork: true, settled: false, kind })).toBe(
            'finish'
        );
    });

    it('keeps the account after a revoke, settled or not: it ended a delegate’s relation', () => {
        for (const settled of [true, false]) {
            expect(
                afterRemovalWait({ open: true, sameNetwork: true, settled, kind: 'revoke' })
            ).toBe('finish');
        }
    });
});

describe('the relations a removal settled', () => {
    const triples = [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)];

    it('are those with their event and gone at the final block, one of two included', () => {
        expect(
            settledRemovedTriples({
                events: [removedEvent(REAL, A, 'Staking', 0)],
                finalized: lists([relation(B, 'Any', 7_200)]),
                real: REAL,
                triples,
            })
        ).toEqual([relation(A, 'Staking', 0)]);
    });

    it('are none on an unreadable event, an unread list, or another real’s event', () => {
        const unreadable = { section: 'proxy', method: 'ProxyRemoved', data: ['x'] };
        expect(
            settledRemovedTriples({
                events: [unreadable],
                finalized: lists([]),
                real: REAL,
                triples,
            })
        ).toEqual([]);
        expect(
            settledRemovedTriples({
                events: [removedEvent(REAL, A, 'Staking', 0)],
                finalized: undefined,
                real: REAL,
                triples,
            })
        ).toEqual([]);
        expect(
            settledRemovedTriples({
                events: [removedEvent(PURE, A, 'Staking', 0)],
                finalized: lists([]),
                real: REAL,
                triples,
            })
        ).toEqual([]);
    });

    it('keeps one listed again at the final block: it is still there', () => {
        expect(
            settledRemovedTriples({
                events: [removedEvent(REAL, A, 'Staking', 0)],
                finalized: lists([relation(A, 'Staking', 0)]),
                real: REAL,
                triples,
            })
        ).toEqual([]);
    });
});

describe('what an announcement or an operation run here ends', () => {
    it('ends the relations of the account it runs for, whatever its kind', () => {
        expect(announcedRevoke(read(giveUp), REAL)).toEqual({
            kind: 'revoke',
            real: REAL,
            relations: [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)],
        });
        expect(
            announcedRevoke(
                read({ moduleName: 'System', callName: 'remark', args: { remark: '0x00' } }),
                REAL
            )
        ).toBeNull();
    });

    it('takes no act-as row through a revoke of someone else’s delegate', () => {
        // The call ends A's relation, and A is not a key here: the act-as row reached through a
        // multisig or a pure stays.
        expect(
            announcedRemovals({
                structure: read(giveUp),
                real: REAL,
                pures: [],
                proxies: [REAL],
                keysHere: [key('cleanup elsewhere')],
            })
        ).toEqual([]);
    });

    it('kills the pures here a multisig operation executed here kills', () => {
        const kill = operationMethod({
            op: 'kill-pure',
            spawner: SPAWNER,
            index: 0,
            height: 9,
            extIndex: 1,
        });
        const multisig = key('cleanup multisig');
        const asMultisig = read({
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: PURE, force_proxy_type: null, call: kill },
        });
        expect(executedKills(asMultisig, multisig, [PURE, key('cleanup other')])).toEqual([
            { kind: 'kill', pure: PURE },
        ]);
        expect(executedKills(asMultisig, multisig, [])).toEqual([]);
    });
});

describe('what a page says while it waits', () => {
    it('keeps the account when left, unless it waits on a revoke alone', () => {
        expect(settlingWords([{ kind: 'give-up' }])).toBe(
            'Waiting for it to be final. Leaving keeps the account here.'
        );
        expect(settlingWords([{ kind: 'revoke' }, { kind: 'kill' }])).toBe(
            'Waiting for it to be final. Leaving keeps the account here.'
        );
        // A revoke ends a relation: the account stays whatever happens.
        expect(settlingWords([{ kind: 'revoke' }])).toBe('Waiting for it to be final.');
    });
});

describe('what a removal’s verdict leaves to do', () => {
    const verdict = (
        events: ReturnType<typeof removedEvent>[],
        left: ReturnType<typeof relation>[],
        settled: boolean
    ) => ({ settled, events, finalized: lists(left), height: 120 });
    const both = [relation(A, 'Staking', 0), relation(B, 'Any', 7_200)];

    it('forgets the relation a give-up settled and keeps the account while another holds', () => {
        expect(
            settledRemoval(
                { kind: 'give-up', real: REAL, relations: both },
                verdict([removedEvent(REAL, A, 'Staking', 0)], [relation(B, 'Any', 7_200)], false)
            )
        ).toEqual({ forget: [relation(A, 'Staking', 0)], remove: false });
    });

    it('forgets every relation a give-up settled in full, and the account goes', () => {
        expect(
            settledRemoval(
                { kind: 'give-up', real: REAL, relations: both },
                verdict(
                    [removedEvent(REAL, A, 'Staking', 0), removedEvent(REAL, B, 'Any', 7_200)],
                    [],
                    true
                )
            )
        ).toEqual({ forget: both, remove: true });
    });

    it('forgets a settled revoke and keeps the account, an act-as or a Ledger alike', () => {
        // The announcement's own real: whatever its kind, it stays.
        expect(
            settledRemoval(
                { kind: 'revoke', real: REAL, relations: [relation(A, 'Staking', 0)] },
                verdict([removedEvent(REAL, A, 'Staking', 0)], [], true)
            )
        ).toEqual({ forget: [relation(A, 'Staking', 0)], remove: false });
    });

    it('removes a settled kill and forgets nothing: the pure takes its own', () => {
        expect(settledRemoval({ kind: 'kill', pure: PURE }, verdict([], [], true))).toEqual({
            forget: [],
            remove: true,
        });
    });

    it('does nothing without a verdict: the page left, or the block was never final', () => {
        expect(settledRemoval({ kind: 'revoke', real: REAL, relations: both }, null)).toEqual({
            forget: [],
            remove: false,
        });
    });
});
