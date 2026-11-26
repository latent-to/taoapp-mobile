/**
 * The unowned sweep's one judgement: every ownable entry is owned,
 * orphaned or unreadable; what is outside the owner notion is never swept; the counts and the
 * swept package come from one walk.
 */

import { encodeAddress } from '@polkadot/util-crypto';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { unownedData, unownedRelations, type RecoveryPackage } from '@/src/lib/wallet-recovery';

const FINNEY = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const stored = addr(1);
const kept = addr(2);
const gone = addr(3);
const hash = (byte: number) => `0x${byte.toString(16).padStart(2, '0').repeat(32)}`;

const pkg = (): RecoveryPackage => ({
    schema: 1,
    accounts: {
        [kept]: {
            address: kept,
            id: 'kept',
            label: 'Kept',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: 'pure_proxy' },
        },
    },
    quarantine: [
        { source: 'backup', genesis: null, path: 'x', issue: 'malformed', raw: 1 },
        { source: 'backup', genesis: FINNEY, path: 'y', issue: 'bad-ss58', raw: 2 },
    ],
    networks: {
        [FINNEY]: {
            pureMetas: {
                [kept]: {
                    address: kept,
                    spawner: stored,
                    proxyType: 'Any',
                    index: 0,
                    height: 1,
                    extIndex: 1,
                    status: 'verified',
                },
                [gone]: {
                    address: gone,
                    spawner: stored,
                    proxyType: 'Any',
                    index: 0,
                    height: 2,
                    extIndex: 1,
                    status: 'verified',
                },
            },
            multisigPreimages: {
                [`${stored}:${hash(1)}`]: '0x01',
                [`${gone}:${hash(2)}`]: '0x02',
                [`${gone}:${hash(3)}`]: '0x03',
                [`${gone}:${hash(4)}`]: '0x04',
                'not-a-key': '0x05',
            },
            announcementPreimages: { [hash(9)]: '0x09' },
            blob: {
                taoappOwnPreimages: [`m:${gone}:${hash(3)}`, `m:${gone}:${hash(4)}`],
                pendingAnnouncements: [
                    { id: 'kept-row', delegateAddress: stored, callHash: hash(9) },
                    { id: 'orphan-row', delegateAddress: gone },
                    'garbage',
                ],
                pendingOperations: [
                    {
                        id: 'alive',
                        kind: 'pure_proxy_setup',
                        data: { multisigAddress: stored, pureAddress: gone },
                    },
                    {
                        id: 'orphan',
                        kind: 'pure_proxy_setup',
                        data: { multisigAddress: gone, pureAddress: gone },
                    },
                    { id: 'unknown-owned', kind: 'later_kind', data: { multisigAddress: kept } },
                    { id: 'unknown-garbage', kind: 'later_kind', data: {} },
                ],
                taoappIntents: [
                    { id: 'int_a', spawner: stored, state: 'settled' },
                    { id: 'int_b', spawner: gone, state: 'settled' },
                    { id: 'int_c', state: 'settled' },
                ],
                regularProxySyncCheckedAt: { [stored]: 1, [gone]: 2, garbage: 3 },
                delegateProxyDiscoveryCheckedAt: 1760000000000,
                extensionField: { keep: true },
            },
        },
    },
    settings: { keep: 'me' },
    permissions: { 'https://site': { accountIds: ['x'] } },
    permissionAccounts: { x: gone },
});

const never = () => false;

describe('unownedData', () => {
    it('judges every ownable field and sweeps exactly the chosen buckets', () => {
        const sweep = unownedData(pkg(), [stored], never);
        // Orphaned: pure meta 1, imported preimage 1, stale own preimages 2, announcement row 1,
        // operation 1, intent 1, stamp 1.
        expect(sweep.orphaned).toBe(8);
        // What this build cannot use: quarantine 2, bad preimage key, garbage announcement,
        // unknown-kind op with no readable owner, intent without a spawner, garbage stamp key.
        expect(sweep.unreadable).toBe(7);

        const swept = sweep.swept(false);
        const slice = swept.networks[FINNEY];
        // Quarantine can hold a newer extension's records: it goes only when asked.
        expect(swept.quarantine).toHaveLength(2);
        expect(sweep.swept(true).quarantine).toEqual([]);
        expect(Object.keys(slice.pureMetas)).toEqual([kept]);
        expect(Object.keys(slice.multisigPreimages).sort()).toEqual(
            [`${stored}:${hash(1)}`, 'not-a-key'].sort()
        );
        // The stale own marks left with their bytes.
        expect(slice.blob.taoappOwnPreimages).toEqual([]);
        expect(
            (slice.blob.pendingAnnouncements as unknown[]).map(row =>
                typeof row === 'string' ? row : (row as { id: string }).id
            )
        ).toEqual(['kept-row', 'garbage']);
        expect((slice.blob.pendingOperations as { id: string }[]).map(row => row.id)).toEqual([
            'alive',
            'unknown-owned',
            'unknown-garbage',
        ]);
        expect((slice.blob.taoappIntents as { id: string }[]).map(row => row.id)).toEqual([
            'int_a',
            'int_c',
        ]);
        expect(slice.blob.regularProxySyncCheckedAt).toEqual({ [stored]: 1, garbage: 3 });
        // Never swept: announcement call data, scalars, unknown fields, the package's own.
        expect(slice.announcementPreimages).toEqual({ [hash(9)]: '0x09' });
        expect(slice.blob.delegateProxyDiscoveryCheckedAt).toBe(1760000000000);
        expect(slice.blob.extensionField).toEqual({ keep: true });
        expect(swept.settings).toEqual({ keep: 'me' });
        expect(swept.permissions).toEqual({ 'https://site': { accountIds: ['x'] } });
        expect(swept.permissionAccounts).toEqual({ x: gone });
    });

    it('leaves every never-swept field exactly as it was, whatever is asked', () => {
        const before = pkg();
        before.networks[FINNEY].blob.taoappForeignPreimages = [hash(9)];
        before.networks[FINNEY].blob.delegateProxyDiscoveryDelegateSetHash = '0xabc';
        before.networks[FINNEY].blob.delegateProxyDiscoveryAttemptedAt = 1760000000001;
        const after = unownedData(before, [stored], never).swept(true);
        const slice = after.networks[FINNEY];
        const was = before.networks[FINNEY];
        expect(slice.announcementPreimages).toEqual(was.announcementPreimages);
        for (const field of [
            'taoappForeignPreimages',
            'delegateProxyDiscoveryCheckedAt',
            'delegateProxyDiscoveryDelegateSetHash',
            'delegateProxyDiscoveryAttemptedAt',
            'extensionField',
        ]) {
            expect(slice.blob[field]).toEqual(was.blob[field]);
        }
        expect(after.settings).toEqual(before.settings);
        expect(after.permissions).toEqual(before.permissions);
        expect(after.permissionAccounts).toEqual(before.permissionAccounts);
    });

    it('takes the unreadable bucket only when asked', () => {
        const sweep = unownedData(pkg(), [stored], never);
        const slice = sweep.swept(true).networks[FINNEY];
        expect(slice.multisigPreimages).toEqual({ [`${stored}:${hash(1)}`]: '0x01' });
        expect((slice.blob.pendingAnnouncements as { id: string }[]).map(row => row.id)).toEqual([
            'kept-row',
        ]);
        expect((slice.blob.pendingOperations as { id: string }[]).map(row => row.id)).toEqual([
            'alive',
            'unknown-owned',
        ]);
        expect((slice.blob.taoappIntents as { id: string }[]).map(row => row.id)).toEqual([
            'int_a',
        ]);
        expect(slice.blob.regularProxySyncCheckedAt).toEqual({ [stored]: 1 });
        // Still never swept, whatever is asked.
        expect(slice.announcementPreimages).toEqual({ [hash(9)]: '0x09' });
        expect(slice.blob.extensionField).toEqual({ keep: true });
    });

    it('a fresh own mark protects its bytes and its mark', () => {
        const fresh = (genesis: string, mark: string) =>
            genesis === FINNEY && mark === `m:${gone}:${hash(3)}`;
        const sweep = unownedData(pkg(), [stored], fresh);
        expect(sweep.orphaned).toBe(7);
        const slice = sweep.swept(true).networks[FINNEY];
        expect(slice.multisigPreimages[`${gone}:${hash(3)}`]).toBe('0x03');
        expect(slice.blob.taoappOwnPreimages).toEqual([`m:${gone}:${hash(3)}`]);
        expect(slice.multisigPreimages[`${gone}:${hash(4)}`]).toBeUndefined();
    });
});

describe('unownedRelations', () => {
    it('keeps a row any side of which is stored or kept; buckets the rest', () => {
        const rows = [
            { id: 'r1', realAddress: stored, delegateAddress: gone },
            { id: 'r2', realAddress: kept, delegateAddress: gone },
            { id: 'r3', realAddress: gone, delegateAddress: addr(4) },
            { id: 'r4', realAddress: 'garbage' },
            'junk',
        ];
        const judged = unownedRelations({ [FINNEY]: rows }, pkg(), [stored]);
        expect(judged.counts).toEqual({ orphaned: 1, unreadable: 2 });
        const keptOnly = judged.swept(false)[FINNEY] as { id?: string }[];
        expect(keptOnly.map(row => (typeof row === 'string' ? row : row.id))).toEqual([
            'r1',
            'r2',
            'r4',
            'junk',
        ]);
        expect(judged.swept(true)[FINNEY].length).toBe(2);
    });
});
