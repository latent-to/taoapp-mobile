import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    accountKeyOf,
    applyRelationsRead,
    chainRelationshipId,
    consentKeyOf,
    normalizeProxyTypeName,
    proxyMarkIn,
    proxyMarksOf,
    relationshipKey,
    tupleKey,
    type ProxyRelationshipRow,
    type RelationsRead,
} from '../proxy-relationships';

const bytes = (byte: number) => new Uint8Array(32).fill(byte);
const ss58 = (byte: number) => encodeAddress(bytes(byte), 42);
const hex = (byte: number) => u8aToHex(bytes(byte));
const REAL = ss58(1);
const BOB = ss58(2);
const CAROL = ss58(3);
const NOW = 1_800_000_000_000;

const row = (over: Partial<ProxyRelationshipRow> = {}): ProxyRelationshipRow => ({
    id: 'proxy_1',
    kind: 'proxy',
    realAddress: REAL,
    delegateAddress: BOB,
    proxyType: 'Staking',
    delay: 0,
    createdAt: '2026-10-01T00:00:00.000Z',
    verified: true,
    verifiedAt: 1,
    realPaysFee: false,
    ...over,
});

/** A read as the chain gives it: hex keys. */
const read = (
    relations: { delegate: number; proxyType?: string; delay?: number }[],
    over: Partial<RelationsRead> = {}
): RelationsRead => ({
    real: hex(1),
    block: 100,
    relations: relations.map(relation => ({
        delegate: hex(relation.delegate),
        proxyType: relation.proxyType ?? 'Staking',
        delay: relation.delay ?? 0,
    })),
    consenting: new Set(),
    ...over,
});

describe('one key for an account, whichever way it is spelled', () => {
    it('reads an address and a public key as the same account', () => {
        expect(accountKeyOf(hex(1))).toBe(REAL);
        expect(accountKeyOf(encodeAddress(bytes(1), 0))).toBe(REAL);
        expect(accountKeyOf('nonsense')).toBeNull();
        expect(accountKeyOf('0x1234')).toBeNull();
        expect(accountKeyOf(7)).toBeNull();
    });

    it('keys a relation by real, proxy, type and delay, and none that does not read', () => {
        expect(tupleKey(hex(1), BOB, 'Unknown(0)', 3)).toBe(`${REAL}:${BOB}:Any:3`);
        expect(tupleKey(REAL, BOB, 'Any', -1)).toBeNull();
        expect(tupleKey(REAL, 'x', 'Any', 0)).toBeNull();
        expect(relationshipKey(row())).toBe(`proxy:${REAL}:${BOB}:Staking:0`);
        expect(relationshipKey(row({ realAddress: 'broken' }))).toBeNull();
        expect(normalizeProxyTypeName('Unknown(0)')).toBe('Any');
        expect(consentKeyOf(hex(1), hex(2))).toBe(`${REAL}:${BOB}`);
    });
});

describe('a read applied to the rows', () => {
    it('adds a relation as the extension writes it, from a hex read', () => {
        const out = applyRelationsRead([], [read([{ delegate: 2 }])], {}, NOW);
        expect(out.changed).toBe(true);
        expect(out.rows).toEqual([
            {
                id: chainRelationshipId(`${REAL}:${BOB}:Staking:0`),
                kind: 'proxy',
                realAddress: REAL,
                delegateAddress: BOB,
                proxyType: 'Staking',
                delay: 0,
                createdAt: new Date(NOW).toISOString(),
                verified: true,
                verifiedAt: NOW,
                realPaysFee: false,
            },
        ]);
        expect(out.appliedAt).toEqual({ [REAL]: 100 });
    });

    it('matches a hex read to its stored row: no duplicate, nothing changed', () => {
        const stored = [row()];
        const out = applyRelationsRead(stored, [read([{ delegate: 2 }])], {}, NOW);
        expect(out.changed).toBe(false);
        expect(out.rows).toEqual(stored);
    });

    it('keeps a relation the chain no longer holds, as Not found', () => {
        const out = applyRelationsRead([row()], [read([])], {}, NOW);
        expect(out.changed).toBe(true);
        expect(out.rows).toEqual([row({ verified: false })]);
        // Read again without it: nothing more to write.
        expect(applyRelationsRead(out.rows, [read([])], out.appliedAt, NOW).changed).toBe(false);
    });

    it('finds a relation again, its time set only then', () => {
        const out = applyRelationsRead(
            [row({ verified: false })],
            [read([{ delegate: 2 }])],
            {},
            NOW
        );
        expect(out.rows).toEqual([row({ verified: true, verifiedAt: NOW })]);
        expect(out.changed).toBe(true);
    });

    it('takes an imported row that never said whether it was found, once', () => {
        const imported = row({ verified: undefined, verifiedAt: undefined });
        const out = applyRelationsRead([imported], [read([{ delegate: 2 }])], {}, NOW);
        expect(out.changed).toBe(true);
        expect(out.rows[0]).toMatchObject({ verified: true, verifiedAt: NOW });
    });

    it('reads a type changed on chain as one relation gone and another added', () => {
        const out = applyRelationsRead(
            [row()],
            [read([{ delegate: 2, proxyType: 'Transfer' }])],
            {},
            NOW
        );
        expect(
            (out.rows as ProxyRelationshipRow[]).map(entry => [entry.proxyType, entry.verified])
        ).toEqual([
            ['Staking', false],
            ['Transfer', true],
        ]);
    });

    it('leaves an account’s proxy of itself out of the read and its stored row as it is', () => {
        const self = row({ id: 'self', delegateAddress: REAL });
        const out = applyRelationsRead([self], [read([{ delegate: 1 }])], {}, NOW);
        expect(out.rows).toEqual([self]);
        expect(out.changed).toBe(false);
    });

    it('keeps the extension’s own row of the relation, its id and all', () => {
        const extension = row({ id: 'proxy_8f2c', verified: false });
        const out = applyRelationsRead([extension], [read([{ delegate: 2 }])], {}, NOW);
        expect(out.rows).toEqual([{ ...extension, verified: true, verifiedAt: NOW }]);
    });

    it('leaves a pure proxy’s row of the same relation and a row that does not read alone', () => {
        const pure = row({ id: 'chain-pure', kind: 'pure_proxy' });
        const broken = row({ id: 'broken', delegateAddress: 'not an address' });
        const out = applyRelationsRead([pure, broken], [read([])], {}, NOW);
        expect(out.rows).toEqual([pure, broken]);
        expect(out.changed).toBe(false);
    });

    it('touches only the real account read', () => {
        const other = row({ id: 'other', realAddress: CAROL });
        const out = applyRelationsRead([other], [read([])], {}, NOW);
        expect(out.rows).toEqual([other]);
    });

    it('skips a read older than the one applied for that real', () => {
        const out = applyRelationsRead([row()], [read([], { block: 99 })], { [REAL]: 100 }, NOW);
        expect(out.rows).toEqual([row()]);
        expect(out.changed).toBe(false);
    });

    it('sets who pays from the consents read, and leaves it when they were not', () => {
        const paying = applyRelationsRead(
            [row()],
            [read([{ delegate: 2 }], { consenting: new Set([`${REAL}:${BOB}`]) })],
            {},
            NOW
        );
        expect((paying.rows as ProxyRelationshipRow[])[0].realPaysFee).toBe(true);
        expect(paying.changed).toBe(true);
        const unread = applyRelationsRead(
            [row({ realPaysFee: true })],
            [read([{ delegate: 2 }], { consenting: null })],
            {},
            NOW
        );
        expect((unread.rows as ProxyRelationshipRow[])[0].realPaysFee).toBe(true);
        expect(unread.changed).toBe(false);
        const fresh = applyRelationsRead(
            [],
            [read([{ delegate: 2 }], { consenting: null })],
            {},
            NOW
        ).rows as ProxyRelationshipRow[];
        expect(fresh[0].realPaysFee).toBe(false);
    });
});

describe('the Proxy mark', () => {
    const real = { source: 'created' as const, address: REAL };
    // A real's mark from the rows kept here alone.
    const proxyMarkOf = (rows: unknown[], wallet: Parameters<typeof proxyMarkIn>[1]) =>
        proxyMarkIn(proxyMarksOf(rows, {}), wallet);

    it('names the one type, or counts several', () => {
        expect(proxyMarkOf([row()], real)).toEqual({ type: 'Staking', count: 1 });
        expect(
            proxyMarkOf(
                [row(), row({ id: 'proxy_2', delegateAddress: CAROL, proxyType: 'Any' })],
                real
            )
        ).toEqual({ type: 'Staking', count: 2 });
    });

    it('reads the real from a hex key as from its ss58 spelling', () => {
        expect(proxyMarkOf([row({ realAddress: hex(1) })], real)).toEqual({
            type: 'Staking',
            count: 1,
        });
    });

    it('counts no relation Not found, no row that does not read, no proxy of itself', () => {
        expect(proxyMarkOf([row({ verified: false })], real)).toBeNull();
        expect(proxyMarkOf([row({ delegateAddress: 'not an address' })], real)).toBeNull();
        expect(proxyMarkOf([row({ delegateAddress: REAL })], real)).toBeNull();
        expect(proxyMarkOf([{ ...row(), kind: 'pure_proxy' }], real)).toBeNull();
    });

    it('counts a relation once, however many rows a backup carried of it', () => {
        expect(proxyMarkOf([row(), row({ id: 'proxy_dup' })], real)).toEqual({
            type: 'Staking',
            count: 1,
        });
    });

    it('reads every real’s mark from the rows at once, for a list to ask of each account', () => {
        const marks = proxyMarksOf(
            [
                row(),
                row({ id: 'proxy_2', realAddress: CAROL, delegateAddress: BOB, proxyType: 'Any' }),
            ],
            {}
        );
        expect(proxyMarkIn(marks, real)).toEqual({ type: 'Staking', count: 1 });
        expect(proxyMarkIn(marks, { source: 'created', address: CAROL })).toEqual({
            type: 'Any',
            count: 1,
        });
        expect(proxyMarkIn(marks, { source: 'created', address: BOB })).toBeNull();
    });

    it('marks the real alone, never the delegate', () => {
        expect(proxyMarkOf([row()], { source: 'created', address: BOB })).toBeNull();
    });

    it('counts a pure’s controllers the chain holds, never a kept row naming it (2026-10-30)', () => {
        const pure = {
            source: 'viewonly' as const,
            address: REAL,
            signer: { v: 1, kind: 'pure_proxy' } as const,
        };
        const controllers = {
            [ss58(1)]: [
                { delegate: hex(2), proxyType: 'Any', delay: 0 },
                { delegate: hex(3), proxyType: 'Staking', delay: 0 },
                // The same relation twice, and the pure as its own proxy: counted once, and not.
                { delegate: hex(2), proxyType: 'Any', delay: 0 },
                { delegate: hex(1), proxyType: 'Any', delay: 0 },
            ],
        };
        expect(proxyMarkIn(proxyMarksOf([], controllers), pure)).toEqual({
            type: 'Any',
            count: 2,
        });
        // A kept row naming the pure as its real is not its count, as the extension's badge.
        expect(proxyMarkIn(proxyMarksOf([row()], {}), pure)).toBeNull();
        // Not a pure: its controllers' list is never read for it.
        expect(proxyMarkIn(proxyMarksOf([], controllers), real)).toBeNull();
    });
});
