import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import liveSubnet70 from './fixtures/testnet-subnet-70-mechagraph.json';
import {
    backendlessKeys,
    chainSubnetValidatorChoices,
    decodeSubnetValidatorHotkeys,
    encodeSelectiveMechagraphArgs,
    readSubnetValidators,
    SELECTIVE_MECHAGRAPH_METHOD,
    hotkeySetOwner,
    hotkeysOfSetOwner,
    readRootMetagraph,
    readValidatorIdentities,
    sanitizeIdentityImage,
    type BackendlessChainReader,
} from '@/src/backendless/validators';
import { basketBuyKeys } from '@/src/lib/basket-buy';
import { myValidatorsKeys } from '@/src/lib/my-validators';
import { subnetAdminKeys } from '@/src/lib/subnet-admin';

const account = (fill: number) => encodeAddress(new Uint8Array(32).fill(fill), 42);
const HOT_A = account(1);
const HOT_B = account(2);
const COLD_A = account(11);

/** SCALE Vec<u8> of a short UTF-8 string. */
const vec = (text: string) => {
    const bytes = new TextEncoder().encode(text);
    return [bytes.length << 2, ...bytes];
};
const identityHex = (name: string, image: string) =>
    u8aToHex(
        new Uint8Array([
            ...vec(name),
            ...vec('https://site'),
            ...vec(''),
            ...vec(image),
            ...vec(''),
            ...vec('about'),
            ...vec(''),
        ])
    );
const u64Le = (value: bigint) => {
    const out = new Uint8Array(8);
    for (let i = 0; i < 8; i++) out[i] = Number((value >> BigInt(8 * i)) & 0xffn);
    return u8aToHex(out);
};
/** A `Uids(0, hotkey)` key as the chain lists it: the prefix, Blake2_128 and the account. */
const uidKey = (hotkey: string) => myValidatorsKeys.uids(0, decodeAddress(hotkey));

function reader(storage: Record<string, string>, keys: string[] = []): BackendlessChainReader {
    return {
        getStorageKeysPaged: async prefix => keys.filter(key => key.startsWith(prefix)),
        getStorageBatch: async list => new Map(list.map(key => [key, storage[key] ?? null])),
        getBlockNumber: async () => 1234,
        callRuntime: async () => '0x00',
    };
}

describe('backendless Root metagraph', () => {
    it('lists Root by Uids(0, *) with each hotkey’s TotalHotkeyAlpha(hotkey, 0) in TAO', async () => {
        const keyA = uidKey(HOT_A);
        const keyB = uidKey(HOT_B);
        expect(keyA.startsWith(basketBuyKeys.rootUidsPrefix())).toBe(true);
        const rows = await readRootMetagraph(
            reader(
                {
                    [keyA]: '0x0500',
                    [keyB]: '0x0001',
                    [myValidatorsKeys.totalHotkeyAlpha(decodeAddress(HOT_A), 0)]:
                        u64Le(1_234_500_000_000n),
                },
                [keyA, keyB]
            )
        );
        expect(rows).toEqual([
            { block_number: 1234, netuid: 0, uid: 5, hotkey: HOT_A, alpha_stake: 1234.5 },
            { block_number: 1234, netuid: 0, uid: 256, hotkey: HOT_B, alpha_stake: 0 },
        ]);
    });

    it('reads nothing more on a chain with nobody on Root', async () => {
        const batch = jest.fn();
        const rows = await readRootMetagraph({ ...reader({}), getStorageBatch: batch });
        expect(rows).toEqual([]);
        expect(batch).not.toHaveBeenCalled();
    });
});

describe('backendless validator identities', () => {
    it('names a hotkey by its owner’s IdentitiesV2: name and image only', async () => {
        const storage = {
            [backendlessKeys.owner(decodeAddress(HOT_A))]: u8aToHex(decodeAddress(COLD_A)),
            [backendlessKeys.owner(decodeAddress(HOT_B))]: u8aToHex(decodeAddress(COLD_A)),
            [subnetAdminKeys.identitiesV2(decodeAddress(COLD_A))]: identityHex(
                'Validator A',
                'https://a.io/logo.png'
            ),
        };
        const rows = await readValidatorIdentities(reader(storage), [HOT_B, HOT_A, HOT_A]);
        // Both hotkeys of one owner carry its identity; nothing beyond name and image.
        expect(rows).toEqual([
            { hotkey: HOT_B, name: 'Validator A', image: 'https://a.io/logo.png' },
            { hotkey: HOT_A, name: 'Validator A', image: 'https://a.io/logo.png' },
        ]);
    });

    it('leaves out a hotkey with no owner or an owner without identity', async () => {
        const storage = {
            [backendlessKeys.owner(decodeAddress(HOT_A))]: u8aToHex(decodeAddress(COLD_A)),
        };
        await expect(readValidatorIdentities(reader(storage), [HOT_A, HOT_B])).resolves.toEqual([]);
        await expect(readValidatorIdentities(reader({}), [])).resolves.toEqual([]);
    });
});

describe('sanitizeIdentityImage — the backend’s sanitize_image_url', () => {
    it('keeps a plain http(s) URL and drops everything else', () => {
        expect(sanitizeIdentityImage(' https://a.io/l.png ')).toBe('https://a.io/l.png');
        expect(sanitizeIdentityImage('http://a.io/l.png')).toBe('http://a.io/l.png');
        expect(sanitizeIdentityImage('')).toBe('');
        expect(sanitizeIdentityImage('ipfs://abc')).toBe('');
        expect(sanitizeIdentityImage('https://a.io/my logo.png')).toBe('');
        expect(sanitizeIdentityImage(`https://a.io/${'x'.repeat(500)}`)).toBe('');
    });
});

describe('hotkeySetOwner', () => {
    it('names a set, not an order', () => {
        expect(hotkeySetOwner([HOT_A, HOT_B])).toBe(hotkeySetOwner([HOT_B, HOT_A, HOT_A]));
        expect(hotkeySetOwner([HOT_A])).not.toBe(hotkeySetOwner([HOT_B]));
        // The owner carries the hotkeys back, so a read asks for exactly its own set.
        expect(hotkeysOfSetOwner(hotkeySetOwner([HOT_B, HOT_A]))).toEqual([HOT_A, HOT_B].sort());
        expect(hotkeysOfSetOwner(hotkeySetOwner([]))).toEqual([]);
    });
});

/** `Option<SelectiveMetagraph>` with only hotkeys (index 52) and validators (index 72) set. */
function mechagraphHex(hotkeys: string[], validatorUids: number[], trailingNone = 3): string {
    const bytes: number[] = [1, 3 << 2];
    for (let index = 1; index <= 72; index++) {
        if (index === 52) {
            bytes.push(1, hotkeys.length << 2);
            for (const hotkey of hotkeys) bytes.push(...decodeAddress(hotkey));
        } else if (index === 72) {
            bytes.push(1, validatorUids.length << 2, ...validatorUids.map(uid => uid << 2));
        } else {
            bytes.push(0);
        }
    }
    for (let i = 0; i < trailingNone; i++) bytes.push(0);
    return u8aToHex(new Uint8Array(bytes));
}

describe('backendless subnet validators — as the browser extension reads them', () => {
    it('asks for hotkeys and validators of mechanism 0', () => {
        expect(encodeSelectiveMechagraphArgs(3)).toBe('0x030000083400' + '4800');
        expect(encodeSelectiveMechagraphArgs(300)).toBe('0x2c0100083400' + '4800');
    });

    it('takes the validators’ hotkeys by uid, nothing else', () => {
        const hex = mechagraphHex([HOT_A, HOT_B, account(3)], [2, 0, 9]);
        expect(decodeSubnetValidatorHotkeys(hex, 3)).toEqual([account(3), HOT_A]);
        expect(decodeSubnetValidatorHotkeys('0x00', 3)).toEqual([]);
    });

    it('refuses a layout it does not know rather than read figures out of it', () => {
        const hex = mechagraphHex([HOT_A], [0]);
        // A field the call did not ask for, set.
        const wrong = hex.slice(0, 6) + '01' + hex.slice(8);
        expect(() => decodeSubnetValidatorHotkeys(wrong, 3)).toThrow(/layout/);
        // Bytes after the last field.
        expect(() => decodeSubnetValidatorHotkeys(hex + '07', 3)).toThrow(/layout/);
    });

    it('reads a real Testnet answer: subnet 70, whose number takes the two-byte form', () => {
        expect(decodeSubnetValidatorHotkeys(liveSubnet70.raw, liveSubnet70.netuid)).toEqual(
            liveSubnet70.validators
        );
        // Asked about one subnet, an answer about another is refused.
        expect(() => decodeSubnetValidatorHotkeys(liveSubnet70.raw, 71)).toThrow(/layout/);
    });

    it('reads the long forms: a subnet past 63, uids past 63 and more than 63 hotkeys', () => {
        const hotkeys = Array.from({ length: 70 }, (_, i) => account(i + 1));
        const compact16 = (value: number) => [((value << 2) | 1) & 0xff, (value << 2) >> 8];
        const bytes: number[] = [1, ...compact16(300)];
        for (let index = 1; index <= 72; index++) {
            if (index === 52) {
                bytes.push(1, ...compact16(hotkeys.length));
                for (const hotkey of hotkeys) bytes.push(...decodeAddress(hotkey));
            } else if (index === 72) {
                bytes.push(1, 2 << 2, ...compact16(69), 5 << 2);
            } else {
                bytes.push(0);
            }
        }
        expect(decodeSubnetValidatorHotkeys(u8aToHex(new Uint8Array(bytes)), 300)).toEqual([
            hotkeys[69],
            hotkeys[5],
        ]);
    });

    it('refuses a truncated answer instead of reading zeros past its end', () => {
        const hex = mechagraphHex([HOT_A, HOT_B], [1, 0], 0);
        // Cut inside the validators list: the second uid is missing.
        expect(() => decodeSubnetValidatorHotkeys(hex.slice(0, -2), 3)).toThrow(/layout/);
        expect(() => decodeSubnetValidatorHotkeys(hex.slice(0, 40), 3)).toThrow(/layout/);
    });

    it('keeps the other names when one identity cannot be read', async () => {
        const COLD_B = account(12);
        const storage = {
            [backendlessKeys.owner(decodeAddress(HOT_A))]: u8aToHex(decodeAddress(COLD_A)),
            [backendlessKeys.owner(decodeAddress(HOT_B))]: u8aToHex(decodeAddress(COLD_B)),
            [subnetAdminKeys.identitiesV2(decodeAddress(COLD_A))]: identityHex('Alpha', ''),
            // A length prefix in a mode the decoder refuses.
            [subnetAdminKeys.identitiesV2(decodeAddress(COLD_B))]: '0x03',
        };
        await expect(readValidatorIdentities(reader(storage), [HOT_A, HOT_B])).resolves.toEqual([
            { hotkey: HOT_A, name: 'Alpha', image: '' },
        ]);
    });

    it('reads each validator’s TotalHotkeyAlpha on the subnet', async () => {
        const calls: string[] = [];
        const rows = await readSubnetValidators(
            {
                ...reader({
                    [myValidatorsKeys.totalHotkeyAlpha(decodeAddress(HOT_A), 3)]:
                        u64Le(2_500_000_000n),
                }),
                callRuntime: async (method, args) => {
                    calls.push(`${method}:${args}`);
                    return mechagraphHex([HOT_A, HOT_B], [0, 1]);
                },
            },
            3
        );
        expect(calls).toEqual([
            `${SELECTIVE_MECHAGRAPH_METHOD}:${encodeSelectiveMechagraphArgs(3)}`,
        ]);
        expect(rows).toEqual([
            { hotkey: HOT_A, stakeAlpha: 2.5 },
            { hotkey: HOT_B, stakeAlpha: 0 },
        ]);
    });
});

describe('chainSubnetValidatorChoices', () => {
    const listed = [
        { hotkey: HOT_A, stakeAlpha: 5 },
        { hotkey: HOT_B, stakeAlpha: 50 },
    ];
    const names = new Map([[HOT_B, { name: 'Bee' }]]);

    it('names each validator from the chain and orders them as every list is', () => {
        expect(chainSubnetValidatorChoices(listed, names, null)).toEqual([
            { hotkey: HOT_B, name: 'Bee', totalStake: 50 },
            { hotkey: HOT_A, name: '', totalStake: 5 },
        ]);
        // On Finney's chain the recommendation leads, as in the backend's list.
        expect(chainSubnetValidatorChoices(listed, names, HOT_A).map(c => c.hotkey)).toEqual([
            HOT_A,
            HOT_B,
        ]);
    });
});
