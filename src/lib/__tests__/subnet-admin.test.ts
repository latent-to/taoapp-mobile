import {
    buildSetIdentityMethod,
    buildSetSubnetIdentityMethod,
    COLDKEY_IDENTITY_LIMITS,
    decodeChainIdentityV2,
    decodeSubnetIdentityV3,
    EMPTY_SUBNET_IDENTITY,
    fetchOwnedSubnets,
    firstOversizedField,
    identityTextsEqual,
    payloadEraBirth,
    rebaseIdentityEdits,
    SUBNET_IDENTITY_LIMITS,
    subnetAdminKeys,
    utf8ByteLength,
    utf8ToHex,
} from '@/src/lib/subnet-admin';
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

/** SCALE Vec<u8> of a UTF-8 string: compact length + bytes (lengths stay below 64 here). */
const vec = (text: string) => {
    const bytes = new TextEncoder().encode(text);
    return [bytes.length << 2, ...bytes];
};

describe('subnet-admin storage keys', () => {
    // Hex pinned from @polkadot/util-crypto; hashers mirror the pallet declarations.
    it('builds SubnetOwner(netuid) with an Identity u16 tail', () => {
        expect(subnetAdminKeys.subnetOwner(7)).toBe(
            '0x658faa385070e074c85bf6b568cf055536e3e82152c8758267395fe524fbbd160700'
        );
    });

    it('builds SubnetIdentitiesV3(netuid) hashing the two netuid bytes', () => {
        expect(subnetAdminKeys.subnetIdentitiesV3(7)).toBe(
            '0x658faa385070e074c85bf6b568cf0555c7cb9786b286b680ca204a6c0920ee52dd2aac9a881ef4baa27e2f39e1d467070700'
        );
    });

    it('builds IdentitiesV2(coldkey)', () => {
        expect(subnetAdminKeys.identitiesV2(decodeAddress(ALICE))).toBe(
            '0x658faa385070e074c85bf6b568cf0555c1e90942f06ae00a136f1058b909efc9de1e86a9a8c739864cf3cc5ec2bea59fd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'
        );
    });
});

describe('identity decoding', () => {
    it('decodes SubnetIdentityV3 and keeps additional byte-for-byte', () => {
        const additional = [0xde, 0xad, 0xbe, 0xef];
        const value = new Uint8Array([
            ...vec('TAO App'),
            ...vec('https://github.com/tao'),
            ...vec('mail@tao.app'),
            ...vec('https://tao.app'),
            ...vec('discord.gg/tao'),
            ...vec('A subnet.'),
            ...vec('https://tao.app/logo.png'),
            additional.length << 2,
            ...additional,
        ]);
        const decoded = decodeSubnetIdentityV3(u8aToHex(value));
        expect(decoded).toEqual({
            subnetName: 'TAO App',
            githubRepo: 'https://github.com/tao',
            subnetContact: 'mail@tao.app',
            subnetUrl: 'https://tao.app',
            discord: 'discord.gg/tao',
            description: 'A subnet.',
            logoUrl: 'https://tao.app/logo.png',
            additionalHex: '0xdeadbeef',
        });
    });

    it('decodes ChainIdentityV2 with empty fields', () => {
        const value = new Uint8Array([
            ...vec('Robin'),
            ...vec(''),
            ...vec(''),
            ...vec(''),
            ...vec(''),
            ...vec(''),
            0,
        ]);
        const decoded = decodeChainIdentityV2(u8aToHex(value));
        expect(decoded.name).toBe('Robin');
        expect(decoded.url).toBe('');
        expect(decoded.additionalHex).toBe('0x');
    });
});

describe('call builders', () => {
    it('builds set_subnet_identity with pallet argument names and hex fields', () => {
        const method = buildSetSubnetIdentityMethod(
            12,
            { ...EMPTY_SUBNET_IDENTITY, subnetName: 'Apex' },
            '0xdeadbeef'
        );
        expect(method.moduleName).toBe('SubtensorModule');
        expect(method.callName).toBe('set_subnet_identity');
        expect(method.args.netuid).toBe(12);
        expect(method.args.subnet_name).toBe(utf8ToHex('Apex'));
        expect(method.args.github_repo).toBe('0x');
        expect(method.args.additional).toBe('0xdeadbeef');
        expect(Object.keys(method.args)).toEqual([
            'netuid',
            'subnet_name',
            'github_repo',
            'subnet_contact',
            'subnet_url',
            'discord',
            'description',
            'logo_url',
            'additional',
        ]);
    });

    it('builds set_identity in the dispatchable field order', () => {
        const method = buildSetIdentityMethod(
            {
                name: 'Robin',
                url: '',
                githubRepo: '',
                image: '',
                discord: '',
                description: '',
            },
            '0x'
        );
        expect(Object.keys(method.args)).toEqual([
            'name',
            'url',
            'github_repo',
            'image',
            'discord',
            'description',
            'additional',
        ]);
        expect(method.args.name).toBe(utf8ToHex('Robin'));
    });
});

describe('byte limits', () => {
    it('counts UTF-8 bytes, not characters', () => {
        expect(utf8ByteLength('τao')).toBe(4);
    });

    it('names the first field over its limit', () => {
        const { additionalHex: _additional, ...fields } = EMPTY_SUBNET_IDENTITY;
        expect(firstOversizedField(fields, SUBNET_IDENTITY_LIMITS)).toBeNull();
        expect(
            firstOversizedField({ ...fields, subnetName: 'x'.repeat(257) }, SUBNET_IDENTITY_LIMITS)
        ).toBe('subnetName');
        expect(COLDKEY_IDENTITY_LIMITS.name).toBe(256);
    });
});

describe('payloadEraBirth', () => {
    it('reads the era birth block from the payload hex', () => {
        expect(payloadEraBirth('0x89cdf0')).toBe(0x89cdf0);
        expect(payloadEraBirth('0x0')).toBe(0);
    });

    it('refuses anything that is not a hex block number', () => {
        expect(payloadEraBirth('')).toBeNull();
        expect(payloadEraBirth('9031152')).toBeNull();
        expect(payloadEraBirth('0xzz')).toBeNull();
        expect(payloadEraBirth('0x' + 'f'.repeat(20))).toBeNull();
    });
});

describe('identity rebase before signing', () => {
    const base = { name: 'Old', url: 'https://a', description: 'd' };

    it('compares snapshots field by field', () => {
        expect(identityTextsEqual(base, { ...base })).toBe(true);
        expect(identityTextsEqual(base, { ...base, url: 'https://b' })).toBe(false);
    });

    it('keeps touched fields and takes fresh values for untouched ones', () => {
        const edited = { ...base, name: 'Mine' };
        const fresh = { ...base, url: 'https://changed-elsewhere' };
        expect(rebaseIdentityEdits(base, edited, fresh)).toEqual({
            name: 'Mine',
            url: 'https://changed-elsewhere',
            description: 'd',
        });
    });

    it('lets the user keep a field they edited even when it also changed on chain', () => {
        const edited = { ...base, url: 'https://mine' };
        const fresh = { ...base, url: 'https://theirs' };
        expect(rebaseIdentityEdits(base, edited, fresh).url).toBe('https://mine');
    });
});

describe('fetchOwnedSubnets', () => {
    it('keeps only the subnets whose owner is the coldkey', async () => {
        const coldkeyHex = u8aToHex(decodeAddress(ALICE));
        const reader = {
            getStorageBatch: async (keys: string[]) =>
                new Map(
                    keys.map(key => [
                        key,
                        key === subnetAdminKeys.subnetOwner(3)
                            ? coldkeyHex
                            : '0x' + '11'.repeat(32),
                    ])
                ),
        };
        await expect(fetchOwnedSubnets(reader, ALICE, [1, 3, 9])).resolves.toEqual([3]);
    });
});
