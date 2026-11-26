import {
    fetchHotkeyAlphaByNetuid,
    hotkeyAlphaPrefix,
    blocksSince,
    decodeU64Le,
    decodeVecAccountId32,
    decodeVecBool,
    decodeVecU16,
    decodeVecU64,
    fetchMyValidatorsSnapshot,
    formatAlphaNearest,
    formatVTrust,
    hexToBytes,
    isMyValidatorsSnapshot,
    myValidatorsKeys,
    netuidFromNetworksAddedKey,
    readCompactLength,
    type MyValidatorsChainReader,
} from '@/src/lib/my-validators';
import { decodeAddress } from '@polkadot/util-crypto';

/**
 * Key oracles: hex pinned from @polkadot/util-crypto on a known input, and the
 * `Uids` layout verified against live finney (the manually built key matched the
 * key the node itself enumerated, 2026-10-01).
 */
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const aliceBytes = decodeAddress(ALICE);

describe('my-validators storage keys', () => {
    it('builds OwnedHotkeys(coldkey) exactly', () => {
        expect(myValidatorsKeys.ownedHotkeys(aliceBytes)).toBe(
            '0x658faa385070e074c85bf6b568cf0555882f0d11afa27a40918e90f095800125de1e86a9a8c739864cf3cc5ec2bea59fd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'
        );
    });

    it('builds Uids(netuid, hotkey) exactly, netuid as Identity u16 LE', () => {
        expect(myValidatorsKeys.uids(7, aliceBytes)).toBe(
            '0x658faa385070e074c85bf6b568cf0555aab1b4e78e1ea8305462ee53b3686dc80700de1e86a9a8c739864cf3cc5ec2bea59fd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'
        );
    });

    it('builds TotalHotkeyAlpha(hotkey, netuid) exactly', () => {
        expect(myValidatorsKeys.totalHotkeyAlpha(aliceBytes, 7)).toBe(
            '0x658faa385070e074c85bf6b568cf0555ee25c3b5b1886863480497907f1829e6de1e86a9a8c739864cf3cc5ec2bea59fd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d0700'
        );
    });

    it('builds the per-subnet vector keys exactly', () => {
        expect(myValidatorsKeys.emission(7)).toBe(
            '0x658faa385070e074c85bf6b568cf055593916af563e2313a574d6cd48caec1a50700'
        );
        expect(myValidatorsKeys.networksAddedPrefix()).toBe(
            '0x658faa385070e074c85bf6b568cf05550e30450fc4d507a846032a7fa65d9a43'
        );
    });

    it('reads the netuid back off an enumerated NetworksAdded key', () => {
        const key = myValidatorsKeys.networksAddedPrefix() + '0b2a' + ''; // not a real hasher tail
        // Identity hasher: the tail IS the value, last two bytes LE.
        expect(netuidFromNetworksAddedKey(key)).toBe(0x2a0b);
    });
});

describe('my-validators SCALE decoding', () => {
    it('reads compact lengths in all three small modes', () => {
        expect(readCompactLength(new Uint8Array([0x04]), 0)).toEqual([1, 1]);
        expect(readCompactLength(new Uint8Array([0x15, 0x01]), 0)).toEqual([69, 2]);
        expect(readCompactLength(new Uint8Array([0x02, 0x00, 0x01, 0x00]), 0)).toEqual([16384, 4]);
        expect(() => readCompactLength(new Uint8Array([0x03]), 0)).toThrow();
    });

    it('decodes u64 against a BigInt oracle, beyond 2^53', () => {
        // 0xDEADBEEFCAFEBABE little-endian.
        const bytes = new Uint8Array([0xbe, 0xba, 0xfe, 0xca, 0xef, 0xbe, 0xad, 0xde]);
        expect(decodeU64Le(bytes)).toBe(0xdeadbeefcafebaben);
        expect(decodeU64Le(new Uint8Array(8).fill(0xff))).toBe(2n ** 64n - 1n);
    });

    it('decodes Vec<u64>, Vec<u16>, Vec<bool> with their compact prefix', () => {
        expect(
            decodeVecU64(
                new Uint8Array([
                    0x08, 1, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
                ])
            )
        ).toEqual([1n, 2n ** 64n - 1n]);
        expect(decodeVecU16(new Uint8Array([0x0c, 0x01, 0x00, 0xff, 0xff, 0x39, 0x30]))).toEqual([
            1, 65535, 12345,
        ]);
        expect(decodeVecBool(new Uint8Array([0x0c, 1, 0, 1]))).toEqual([true, false, true]);
    });

    it('decodes Vec<AccountId32>', () => {
        const two = new Uint8Array(1 + 64);
        two[0] = 0x08;
        two.set(aliceBytes, 1);
        two.set(aliceBytes, 33);
        const decoded = decodeVecAccountId32(two);
        expect(decoded).toHaveLength(2);
        expect(Array.from(decoded[1])).toEqual(Array.from(aliceBytes));
    });
});

describe('my-validators presentation', () => {
    it('shows vTrust as a four-decimal share of one', () => {
        expect(formatVTrust(65535)).toBe('1.0000');
        expect(formatVTrust(0)).toBe('0.0000');
        expect(formatVTrust(59777)).toBe((59777 / 65535).toFixed(4));
    });

    it('rounds emission to nearest against a BigInt oracle', () => {
        expect(formatAlphaNearest('1500000000', 2)).toBe('1.50');
        expect(formatAlphaNearest('1234999', 4)).toBe('0.0012'); // 0.001234999 → nearest
        expect(formatAlphaNearest('1235000', 4)).toBe('0.0012'); // ties handled by integer half-up: 0.00123500 → 0.0012? no: 1235000 + 50000 = 1285000 / 100000 = 12 → 0.0012
        expect(formatAlphaNearest('1250000', 4)).toBe('0.0013'); // exact half rounds up
        expect(formatAlphaNearest('18446744073709551615', 4)).toBe('18446744073.7096');
    });

    it('counts blocks since the last update and never goes negative', () => {
        expect(blocksSince(100, '40')).toBe(60);
        expect(blocksSince(100, '100')).toBe(0);
        expect(blocksSince(100, '200')).toBe(0);
        expect(blocksSince(null, '40')).toBeNull();
    });
});

describe('fetchMyValidatorsSnapshot', () => {
    const HOTKEY = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty'; // Bob
    const hotkeyBytes = decodeAddress(HOTKEY);

    function makeReader(): MyValidatorsChainReader {
        const vecU64 = (values: bigint[]) => {
            const out = new Uint8Array(1 + values.length * 8);
            out[0] = values.length << 2;
            values.forEach((v, i) => {
                let value = v;
                for (let j = 0; j < 8; j++) {
                    out[1 + i * 8 + j] = Number(value & 0xffn);
                    value >>= 8n;
                }
            });
            return '0x' + Buffer.from(out).toString('hex');
        };
        const vecU16 = (values: number[]) => {
            const out = new Uint8Array(1 + values.length * 2);
            out[0] = values.length << 2;
            values.forEach((v, i) => {
                out[1 + i * 2] = v & 0xff;
                out[2 + i * 2] = v >> 8;
            });
            return '0x' + Buffer.from(out).toString('hex');
        };
        const vecBool = (values: boolean[]) =>
            '0x' +
            Buffer.from(
                new Uint8Array([values.length << 2, ...values.map(v => (v ? 1 : 0))])
            ).toString('hex');
        const owned = new Uint8Array(1 + 32);
        owned[0] = 0x04;
        owned.set(hotkeyBytes, 1);

        const storage = new Map<string, string>([
            [myValidatorsKeys.ownedHotkeys(aliceBytes), '0x' + Buffer.from(owned).toString('hex')],
            // Registered on netuid 3 with uid 1; not registered anywhere else.
            [myValidatorsKeys.uids(3, hotkeyBytes), '0x0100'],
            [myValidatorsKeys.validatorTrust(3), vecU16([0, 59777])],
            [myValidatorsKeys.emission(3), vecU64([0n, 12_345_678_901n])],
            [myValidatorsKeys.lastUpdate(3), vecU64([0n, 9_007_199_254_740_999n])],
            [myValidatorsKeys.validatorPermit(3), vecBool([false, true])],
            [myValidatorsKeys.totalHotkeyAlpha(hotkeyBytes, 3), '0x0088526a74000000'], // 500_000_000_000
        ]);
        return {
            getStorageKeysPaged: async prefix => {
                expect(prefix).toBe(myValidatorsKeys.networksAddedPrefix());
                // Identity hasher tails: netuids 0 (root, must be skipped), 3 and 5.
                return [prefix + '0000', prefix + '0300', prefix + '0500'];
            },
            getStorageRaw: async key => storage.get(key) ?? null,
            getStorageBatch: async keys =>
                new Map(keys.map(key => [key, storage.get(key) ?? null])),
            getBlockNumber: async () => 9_007_199_254_741_009,
        };
    }

    it('assembles registrations with exact rao strings and skips root', async () => {
        const snapshot = await fetchMyValidatorsSnapshot(makeReader(), ALICE);
        expect(snapshot.coldkey).toBe(ALICE);
        expect(snapshot.hotkeys).toHaveLength(1);
        expect(snapshot.hotkeys[0].hotkey).toBe(HOTKEY);
        expect(snapshot.hotkeys[0].registrations).toEqual([
            {
                netuid: 3,
                uid: 1,
                vTrustU16: 59777,
                emissionRaoPerEpoch: '12345678901',
                lastUpdateBlock: '9007199254740999',
                validatorPermit: true,
                stakeAlphaRao: '500000000000',
            },
        ]);
        expect(isMyValidatorsSnapshot(snapshot)).toBe(true);
        expect(isMyValidatorsSnapshot({ coldkey: 1 })).toBe(false);
        // The whole snapshot survives JSON — the cache stores exactly this shape.
        expect(isMyValidatorsSnapshot(JSON.parse(JSON.stringify(snapshot)))).toBe(true);
    });

    it('returns an empty snapshot for a coldkey with no hotkeys', async () => {
        const reader = makeReader();
        const snapshot = await fetchMyValidatorsSnapshot(
            { ...reader, getStorageRaw: async () => null },
            ALICE
        );
        expect(snapshot.hotkeys).toEqual([]);
    });
});

describe('fetchHotkeyAlphaByNetuid', () => {
    const HOTKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const prefix = hotkeyAlphaPrefix(decodeAddress(HOTKEY));
    const keyFor = (netuid: number) =>
        myValidatorsKeys.totalHotkeyAlpha(decodeAddress(HOTKEY), netuid);
    const u64LeHex = (value: bigint) => {
        let out = '0x';
        for (let i = 0; i < 8; i++)
            out += Number((value >> BigInt(8 * i)) & 0xffn)
                .toString(16)
                .padStart(2, '0');
        return out;
    };

    it('scans the prefix, decodes netuids from key tails and keeps rao exact', async () => {
        // 2^53 + 1 is not representable as a float: the string must carry it exactly.
        const values = new Map<string, string | null>([
            [keyFor(0), u64LeHex(9007199254740993n)],
            [keyFor(8), u64LeHex(5n)],
            [keyFor(300), u64LeHex(1n)], // netuid beyond one byte: both LE bytes read
            [keyFor(3), u64LeHex(0n)], // zero alpha: not a position
        ]);
        const rows = await fetchHotkeyAlphaByNetuid(
            {
                getStorageKeysPaged: async (prefixHex, _count, startKey) => {
                    expect(prefixHex).toBe(prefix);
                    return startKey ? [] : [...values.keys()];
                },
                getStorageBatch: async keys =>
                    new Map(keys.map(key => [key, values.get(key) ?? null])),
            },
            HOTKEY
        );
        expect(rows).toEqual([
            { netuid: 0, stakeAlphaRao: '9007199254740993' },
            { netuid: 8, stakeAlphaRao: '5' },
            { netuid: 300, stakeAlphaRao: '1' },
        ]);
    });

    it('pages the key scan until a short page arrives', async () => {
        const pageOne = Array.from({ length: 256 }, (_, i) => keyFor(i + 1));
        const pageTwo = [keyFor(999)];
        const pages: string[][] = [pageOne, pageTwo];
        const starts: (string | undefined)[] = [];
        const rows = await fetchHotkeyAlphaByNetuid(
            {
                getStorageKeysPaged: async (_prefix, _count, startKey) => {
                    starts.push(startKey);
                    return pages.shift() ?? [];
                },
                getStorageBatch: async keys => new Map(keys.map(key => [key, u64LeHex(2n)])),
            },
            HOTKEY
        );
        expect(starts).toEqual([undefined, pageOne[pageOne.length - 1]]);
        expect(rows).toHaveLength(257);
        expect(rows[rows.length - 1]).toEqual({ netuid: 999, stakeAlphaRao: '2' });
    });

    it('answers [] for a hotkey with no alpha anywhere', async () => {
        const rows = await fetchHotkeyAlphaByNetuid(
            {
                getStorageKeysPaged: async () => [],
                getStorageBatch: async () => new Map(),
            },
            HOTKEY
        );
        expect(rows).toEqual([]);
    });
});
