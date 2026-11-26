import { encodeAddress } from '@polkadot/util-crypto';
import {
    countedEntries,
    keptRecordFacts,
    keptSheetLines,
    offersUnreadableSwitch,
    removeKeptRecord,
    sweepHasTarget,
    sweepLine,
    sweepUnowned,
    type KeptRecordFacts,
} from '../removal-facts';
import { standingLine } from '../route-face';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';

const FINNEY = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const TESTNET = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
import { canonicalAddress, emptyRecoveryPackage, type RecoveryPackage } from '../wallet-recovery';

describe('removing a kept record', () => {
    const stores = (had: boolean | Error, relations?: Error) => {
        const calls: string[] = [];
        return {
            calls,
            stores: {
                forgetRecord: async (address: string) => {
                    calls.push(`record ${address}`);
                    if (had instanceof Error) throw had;
                    return had;
                },
                forgetRelations: async (address: string) => {
                    calls.push(`relations ${address}`);
                    if (relations) throw relations;
                },
            },
        };
    };

    it('removes its definition, then its relations, and says nothing', async () => {
        const run = stores(true);
        await expect(removeKeptRecord('A', run.stores, jest.fn())).resolves.toBeNull();
        expect(run.calls).toEqual(['record A', 'relations A']);
    });

    it('leaves its relations when it had no definition, and says so', async () => {
        const run = stores(false);
        await expect(removeKeptRecord('A', run.stores, jest.fn())).resolves.toBe(
            'The record could not be removed.'
        );
        expect(run.calls).toEqual(['record A']);
    });

    it('leaves its relations when the definition could not go, and reports it', async () => {
        const run = stores(new Error('full'));
        const report = jest.fn();
        await expect(removeKeptRecord('A', run.stores, report)).resolves.toBe(
            'The record could not be removed. Nothing was changed.'
        );
        expect(run.calls).toEqual(['record A']);
        expect(report).toHaveBeenCalledWith(expect.any(Error), 'kept_records_forget');
    });

    it('says apart that the record went and its relations did not', async () => {
        const run = stores(true, new Error('full'));
        const report = jest.fn();
        await expect(removeKeptRecord('A', run.stores, report)).resolves.toBe(
            'The record was removed, but its proxy records could not be.'
        );
        expect(report).toHaveBeenCalledWith(expect.any(Error), 'kept_records_forget_relations');
    });
});

describe('sweeping unowned data', () => {
    const stores = (pkg?: Error, relations?: Error) => {
        const calls: string[] = [];
        return {
            calls,
            stores: {
                dropPackage: async (include: boolean) => {
                    calls.push(`package ${include}`);
                    if (pkg) throw pkg;
                },
                dropRelations: async (include: boolean) => {
                    calls.push(`relations ${include}`);
                    if (relations) throw relations;
                },
            },
        };
    };

    it.each([false, true])('hands both writes the switch as it stands: %s', async include => {
        const run = stores();
        await expect(
            sweepUnowned(
                { includeUnreadable: include, relationsReadable: true },
                run.stores,
                jest.fn()
            )
        ).resolves.toBeNull();
        expect(run.calls).toEqual([`package ${include}`, `relations ${include}`]);
    });

    it('leaves the relations alone where their store does not read', async () => {
        const run = stores();
        await sweepUnowned(
            { includeUnreadable: false, relationsReadable: false },
            run.stores,
            jest.fn()
        );
        expect(run.calls).toEqual(['package false']);
    });

    it('stops at a package that could not be written', async () => {
        const run = stores(new Error('full'));
        await expect(
            sweepUnowned(
                { includeUnreadable: false, relationsReadable: true },
                run.stores,
                jest.fn()
            )
        ).resolves.toBe('The data could not be removed. Nothing was changed.');
        expect(run.calls).toEqual(['package false']);
    });

    it('says when only the relations failed', async () => {
        const run = stores(undefined, new Error('full'));
        await expect(
            sweepUnowned(
                { includeUnreadable: false, relationsReadable: true },
                run.stores,
                jest.fn()
            )
        ).resolves.toBe('Some proxy records could not be removed.');
    });

    it('confirms only what would remove something', () => {
        expect(sweepHasTarget({ orphaned: 0, unreadable: 3 }, false)).toBe(false);
        expect(sweepHasTarget({ orphaned: 0, unreadable: 3 }, true)).toBe(true);
        expect(sweepHasTarget({ orphaned: 1, unreadable: 0 }, false)).toBe(true);
        expect(sweepHasTarget({ orphaned: 0, unreadable: 0 }, true)).toBe(false);
    });

    it('offers the switch only with something behind it', () => {
        expect(offersUnreadableSwitch({ orphaned: 2, unreadable: 0 })).toBe(false);
        expect(offersUnreadableSwitch({ orphaned: 0, unreadable: 1 })).toBe(true);
    });

    it('says what goes, or that only the unusable are left', () => {
        expect(sweepLine({ orphaned: 1, unreadable: 0 })).toContain('Removes 1 entry left over');
        expect(sweepLine({ orphaned: 0, unreadable: 2 })).toContain(
            'Only entries this app cannot use are left.'
        );
        expect(countedEntries(1234)).toBe('1,234 entries');
    });
});

describe('what a kept record’s sheet lists', () => {
    const none: KeptRecordFacts = {
        signsFor: [],
        controlledPures: [],
        creationPoints: 0,
        creationNetworks: [],
        creator: null,
        callDataImported: 0,
        callDataOwn: 0,
        callDataFresh: 0,
        namedRows: 0,
        sitePermissions: 0,
        proxyRecords: 0,
    };

    it('lists nothing with a count of zero', () => {
        expect(keptSheetLines(none)).toEqual({ gone: [], stays: [], related: [] });
    });

    it('keeps what goes apart from what stays', () => {
        const lines = keptSheetLines({
            ...none,
            callDataOwn: 1,
            callDataImported: 2,
            callDataFresh: 3,
        });
        expect(lines.gone).toEqual([{ label: 'Call data this phone wrote', count: 1 }]);
        expect(lines.stays.map(row => row.count)).toEqual([2, 3]);
        expect(lines.stays[0]?.note).toBe('You can remove it under Unowned data.');
    });

    it('says the accounts near it stay, one or several', () => {
        expect(keptSheetLines({ ...none, signsFor: ['A'] }).related).toEqual([
            'Signatory of A. That account stays.',
        ]);
        expect(keptSheetLines({ ...none, controlledPures: ['A', 'B'] }).related).toEqual([
            'Controls A, B. Those accounts stay.',
        ]);
    });
});

describe('what a kept record’s facts count', () => {
    const record = canonicalAddress(encodeAddress(`0x${'11'.repeat(32)}`, 42))!;
    const hash = (n: string) => `0x${n.repeat(64)}`;
    const withSlice = (slice: Partial<RecoveryPackage['networks'][string]>): RecoveryPackage => ({
        ...emptyRecoveryPackage(),
        networks: {
            genesis: {
                pureMetas: {},
                multisigPreimages: {},
                announcementPreimages: {},
                blob: {},
                ...slice,
            },
        },
    });

    it('counts a pure creation only while it is open', () => {
        const pkg = withSlice({
            blob: {
                taoappIntents: [
                    { kind: 'create-pure', spawner: record, state: 'signing' },
                    { kind: 'create-pure', spawner: record, state: 'finished' },
                ],
            },
        });
        expect(keptRecordFacts(record, pkg, [], {}, () => false).namedRows).toBe(1);
    });

    it('names the networks its creation points were kept on, and none for another chain', () => {
        const meta = {
            address: record,
            spawner: record,
            proxyType: 'Any',
            index: 0,
            height: 1,
            extIndex: 0,
            status: 'unverified' as const,
        };
        const slice = (pureMetas: Record<string, typeof meta>) => ({
            pureMetas,
            multisigPreimages: {},
            announcementPreimages: {},
            blob: {},
        });
        const pkg: RecoveryPackage = {
            ...emptyRecoveryPackage(),
            networks: {
                [TESTNET]: slice({ [record]: meta }),
                [FINNEY]: slice({}),
                [`0x${'ab'.repeat(32)}`]: slice({ [record]: meta }),
            },
        };
        const facts = keptRecordFacts(record, pkg, [], {}, () => false);
        expect(facts.creationNetworks).toEqual(['testnet']);
        expect(facts.creationPoints).toBe(2);
        expect(facts.creator).toBe(record);
    });

    it('tells call data this phone wrote, wrote just now, and did not write', () => {
        const [own, fresh, imported] = ['a', 'b', 'c'].map(n => `${record}:${hash(n)}`);
        const pkg = withSlice({
            multisigPreimages: { [own!]: '0x00', [fresh!]: '0x00', [imported!]: '0x00' },
            blob: { taoappOwnPreimages: [`m:${own}`, `m:${fresh}`] },
        });
        const facts = keptRecordFacts(record, pkg, [], {}, (_g, mark) => mark === `m:${fresh}`);
        expect(facts).toMatchObject({ callDataOwn: 1, callDataFresh: 1, callDataImported: 1 });
    });
});

describe('the default signer’s standing', () => {
    it('explains each state by its own topic', () => {
        expect(standingLine('blocked')?.help).toBe('default-signer-blocked');
        expect(standingLine('gone')?.help).toBe('default-signer-gone');
        expect(standingLine('no-key')?.help).toBe('default-signer-no-key');
        expect(standingLine('signs')).toBeNull();
    });
});

// What the screens hand these rules is driven on the screens themselves: removing and sweeping
// kept records in kept-records-screen.test.ts, a default's words and explanation in
// account-default-route.test.ts (components/account-details), the lone-signatory warning in
// multisig-pages-wiring.test.ts, and a refused request to fill in swap-form.test.ts.
