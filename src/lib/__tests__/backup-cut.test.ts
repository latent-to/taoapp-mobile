/**
 * The cut a backup file takes to the ticked addresses: definitions of the ticked only, each
 * network's data only where an account in the file can act on it, and what names nobody —
 * unreadable rows, call data tied to no announcement — always travelling.
 */

import { encodeAddress } from '@polkadot/util-crypto';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { recoveryFromBackup } from '@/src/lib/wallet-backup';
import {
    callHashOf,
    deriveMultisigAddress,
    recoveryForExport,
    relationsForAccounts,
} from '@/src/lib/wallet-recovery';
import { routePreferencesForAccounts, type RoutePreference } from '@/src/lib/route-preferences';
import { publicKeyOf } from '@/src/lib/proxy-relations';

const FINNEY = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const signatories = [addr(1), addr(2), addr(3)];
const multisig = deriveMultisigAddress(signatories, 2);
const pureAddress = '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm';

const callA = '0x05030004';
const callB = '0x05030008';
const callU = '0x0503000c';
const hashA = callHashOf(callA);
const hashB = callHashOf(callB);
const hashU = callHashOf(callU);

const intent = (tail: string, spawner?: string) => ({
    id: `int_${tail.repeat(24)}`,
    kind: 'create_pure',
    state: 'submitted',
    createdAt: '2026-10-01T00:00:00.000Z',
    ...(spawner ? { spawner } : {}),
});

const vault = {
    version: 1 as const,
    updatedAt: '2026-10-01T00:00:00.000Z',
    accounts: [
        {
            id: 'm',
            label: 'Vault',
            address: multisig,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: 'multisig' as const, signatories, threshold: 2 },
        },
        {
            id: 'p',
            label: 'Pure',
            address: pureAddress,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: 'pure_proxy' as const },
        },
    ],
    networkData: {
        [FINNEY]: {
            proxyRelationships: [],
            pendingAnnouncements: [
                {
                    id: 'a1',
                    callHash: hashA,
                    delegateAddress: addr(1),
                    realAddress: addr(9),
                    status: 'pending',
                },
                {
                    id: 'a2',
                    callHash: hashB,
                    delegateAddress: addr(2),
                    multisigAddress: multisig,
                    status: 'pending',
                },
                { id: 'a3', multisigAddress: 'not an address', status: 'pending' },
                'unreadable row',
            ],
            pendingOperations: [
                { id: 'op1', kind: 'pure_proxy_setup', data: { multisigAddress: multisig } },
                { id: 'op2', kind: 'pure_proxy_setup', data: { multisigAddress: addr(3) } },
                {
                    id: 'op3',
                    kind: 'pure_proxy_setup',
                    data: { multisigAddress: 'not an address' },
                },
            ],
            pureProxyMetas: [
                {
                    address: pureAddress,
                    spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
                    proxyType: 'Any',
                    spawnerIndex: 0,
                    creationHeight: 6759482,
                    creationExtrinsicIndex: 6,
                },
            ],
            multisigCallDataCache: {
                [`${multisig}:${hashA}`]: callA,
                [`${addr(3)}:${hashB}`]: callB,
            },
            announcementCallDataCache: {
                [hashA]: callA,
                [hashB]: callB,
                [hashU]: callU,
            },
            regularProxySyncCheckedAt: {
                [addr(1)]: 111,
                [addr(5)]: 222,
                'not an address': 333,
            },
            delegateProxyDiscoveryCheckedAt: 1760000000000,
            delegateProxyDiscoveryDelegateSetHash: '0xabc',
            taoappIntents: [
                intent('0', addr(1)),
                intent('1', addr(5)),
                intent('2'),
                intent('3', 'not an address'),
            ],
            extensionField: { notes: 'always travels' },
        },
    },
};

const pkg = () => recoveryFromBackup(vault);

describe('recoveryForExport', () => {
    it('keeps the ticked definitions and the data their accounts act on', () => {
        const cut = recoveryForExport(pkg(), [multisig, pureAddress]);
        expect(Object.values(cut.accounts).map(def => def.id)).toEqual(['m', 'p']);
        const slice = cut.networks[FINNEY];
        // The pure is ticked: its creation point travels.
        expect(Object.keys(slice.pureMetas)).toHaveLength(1);
        // Call data of the ticked multisig only.
        expect(Object.keys(slice.multisigPreimages)).toEqual([`${multisig}:${hashA}`]);
        // The delegate's announcement is cut; the multisig's stays; an unreadable row stays.
        expect(
            (slice.blob.pendingAnnouncements as unknown[]).map(row =>
                typeof row === 'string' ? row : (row as { id: string }).id
            )
        ).toEqual(['a2', 'a3', 'unreadable row']);
        // Call data follows its announcement; one tied to no announcement stays.
        expect(Object.keys(slice.announcementPreimages).sort()).toEqual([hashB, hashU].sort());
        // An operation runs by its multisig.
        expect((slice.blob.pendingOperations as { id: string }[]).map(row => row.id)).toEqual([
            'op1',
            'op3',
        ]);
        // A creation step goes with its spawner; one naming none, or a name that does not
        // read as an address, stays.
        expect((slice.blob.taoappIntents as { id: string }[]).map(row => row.id)).toEqual([
            intent('2').id,
            intent('3').id,
        ]);
        // Sync stamps are keyed by the address they were read for; a key that does not read
        // names nobody and travels.
        expect(slice.blob.regularProxySyncCheckedAt).toEqual({ 'not an address': 333 });
        // The discovery stamps are per-network scalars, not keyed by address: they pass whole.
        expect(slice.blob.delegateProxyDiscoveryCheckedAt).toBe(1760000000000);
        expect(slice.blob.delegateProxyDiscoveryDelegateSetHash).toBe('0xabc');
        // The extension's unknown fields always travel.
        expect(slice.blob.extensionField).toEqual({ notes: 'always travels' });
    });

    it('keeps a delegate’s announcement, call data, step and stamp when it is ticked', () => {
        const cut = recoveryForExport(pkg(), [addr(1), multisig, pureAddress]);
        const slice = cut.networks[FINNEY];
        expect(
            (slice.blob.pendingAnnouncements as unknown[]).flatMap(row =>
                typeof row === 'string' ? [] : [(row as { id: string }).id]
            )
        ).toEqual(['a1', 'a2', 'a3']);
        expect(Object.keys(slice.announcementPreimages).sort()).toEqual(
            [hashA, hashB, hashU].sort()
        );
        expect((slice.blob.taoappIntents as { id: string }[]).map(row => row.id)).toEqual([
            intent('0', addr(1)).id,
            intent('2').id,
            intent('3').id,
        ]);
        expect(slice.blob.regularProxySyncCheckedAt).toEqual({
            [addr(1)]: 111,
            'not an address': 333,
        });
    });

    it('with nothing ticked keeps only what names nobody', () => {
        const cut = recoveryForExport(pkg(), []);
        expect(cut.accounts).toEqual({});
        const slice = cut.networks[FINNEY];
        expect(Object.keys(slice.pureMetas)).toHaveLength(0);
        expect(Object.keys(slice.multisigPreimages)).toHaveLength(0);
        expect(
            (slice.blob.pendingAnnouncements as unknown[]).map(row =>
                typeof row === 'string' ? row : (row as { id: string }).id
            )
        ).toEqual(['a3', 'unreadable row']);
        expect(Object.keys(slice.announcementPreimages)).toEqual([hashU]);
        expect((slice.blob.pendingOperations as { id: string }[]).map(row => row.id)).toEqual([
            'op3',
        ]);
        expect((slice.blob.taoappIntents as { id: string }[]).map(row => row.id)).toEqual([
            intent('2').id,
            intent('3').id,
        ]);
        expect(slice.blob.extensionField).toEqual({ notes: 'always travels' });
    });
});

describe('relationsForAccounts', () => {
    it('keeps a record naming a ticked account on either end, and one naming nobody', () => {
        const rows = [
            { id: 'r1', realAddress: addr(1), delegateAddress: addr(2) },
            { id: 'r2', realAddress: addr(3), delegateAddress: addr(4) },
            { id: 'r3' },
        ];
        const kept = relationsForAccounts({ [FINNEY]: rows }, [addr(2)]);
        expect((kept[FINNEY] as { id: string }[]).map(row => row.id)).toEqual(['r1', 'r3']);
    });
});

describe('routePreferencesForAccounts', () => {
    const preference: RoutePreference = { v: 2, prefix: [], updatedAt: 1 };

    it('keeps a default with the account it signs for, compared by public key', () => {
        const carried = {
            [FINNEY]: {
                [publicKeyOf(addr(1))]: preference,
                [publicKeyOf(addr(2))]: preference,
            },
        };
        expect(routePreferencesForAccounts(carried, [addr(1)])).toEqual({
            [FINNEY]: { [publicKeyOf(addr(1))]: preference },
        });
        // A genesis left with no defaults is not written at all.
        expect(routePreferencesForAccounts(carried, [addr(9)])).toEqual({});
    });
});
