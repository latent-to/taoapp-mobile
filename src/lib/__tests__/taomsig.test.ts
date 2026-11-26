/**
 * The config share against WebCrypto as the extension uses it — PBKDF2-SHA-256 600 000 and
 * AES-GCM-256 over "<address>:<passphrase>" — as an independent oracle in both directions.
 */
import { webcrypto } from 'node:crypto';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';
import { stringToU8a, u8aConcat, u8aToString } from '@polkadot/util';
import { callHashOf } from '../call-hash';
import {
    decodeTaomsig,
    encodeTaomsig,
    taomsigAddress,
    multisigSetupFromQrMessage,
    shareCarriesNew,
    taomsigImport,
    TaomsigError,
    type TaomsigConfig,
    shareConfigOf,
} from '../taomsig';
import vectors from './fixtures/taomsig-vectors.json';
import { deriveMultisigAddress } from '../wallet-recovery';

const subtle = webcrypto.subtle;
/** A copy WebCrypto takes: its own ArrayBuffer. */
const own = (bytes: Uint8Array) => Uint8Array.from(bytes);
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const CHARLIE = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
const GENESIS = `0x${'2f'.repeat(32)}`;
const ADDRESS = deriveMultisigAddress([ALICE, BOB, CHARLIE], 2);
const REMARK = '0x0000041234';
const config: TaomsigConfig = {
    version: 1,
    genesisHash: GENESIS,
    signatories: [ALICE, BOB, CHARLIE],
    threshold: 2,
    label: 'Treasury',
    pendingCallData: { [callHashOf(REMARK)]: REMARK },
};

async function webKey(address: string, passphrase: string, salt: Uint8Array) {
    const material = await subtle.importKey(
        'raw',
        own(stringToU8a(`${address}:${passphrase}`)),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    return subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: own(salt), iterations: 600_000 },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
}

/** A share as WebCrypto writes it, salt and iv fixed. */
async function webShare(address: string, passphrase: string, plaintext: object) {
    const salt = new Uint8Array(16).fill(7);
    const iv = new Uint8Array(12).fill(9);
    const key = await webKey(address, passphrase, salt);
    const ciphertext = new Uint8Array(
        await subtle.encrypt(
            { name: 'AES-GCM', iv },
            key,
            own(stringToU8a(JSON.stringify(plaintext)))
        )
    );
    return `taomsig:v1:${address}:${base64Encode(u8aConcat(salt, iv, ciphertext))}`;
}

describe('the taomsig:v1 config share (§7.7)', () => {
    jest.setTimeout(60_000);

    it('opens a share WebCrypto wrote, and WebCrypto opens one this app wrote', async () => {
        const fromWeb = await webShare(ADDRESS, 'correct horse', config);
        await expect(decodeTaomsig(fromWeb, 'correct horse')).resolves.toEqual({
            address: ADDRESS,
            config,
        });

        const ours = await encodeTaomsig({
            address: ADDRESS,
            passphrase: 'correct horse',
            config,
            random: length => new Uint8Array(length).fill(length),
        });
        expect(ours.startsWith(`taomsig:v1:${ADDRESS}:`)).toBe(true);
        const bytes = base64Decode(ours.slice(`taomsig:v1:${ADDRESS}:`.length));
        const salt = bytes.subarray(0, 16);
        const iv = bytes.subarray(16, 28);
        const key = await webKey(ADDRESS, 'correct horse', salt);
        const plaintext = new Uint8Array(
            await subtle.decrypt({ name: 'AES-GCM', iv: own(iv) }, key, own(bytes.subarray(28)))
        );
        expect(JSON.parse(u8aToString(plaintext))).toEqual(config);
    });

    it('a wrong passphrase and an edited address both fail the tag: the address is bound', async () => {
        const share = await webShare(ADDRESS, 'correct horse', config);
        await expect(decodeTaomsig(share, 'wrong horse')).rejects.toMatchObject({
            reason: 'passphrase',
        });
        const edited = share.replace(ADDRESS, ALICE);
        expect(taomsigAddress(edited)).toBe(ALICE);
        await expect(decodeTaomsig(edited, 'correct horse')).rejects.toMatchObject({
            reason: 'passphrase',
        });
    });

    it('anything else is said as not a share, damaged, or unreadable', async () => {
        await expect(decodeTaomsig('hello', 'correct horse')).rejects.toMatchObject({
            reason: 'format',
        });
        await expect(
            decodeTaomsig(`taomsig:v1:${ADDRESS}:AAAA`, 'correct horse')
        ).rejects.toMatchObject({ reason: 'format' });
        const notConfig = await webShare(ADDRESS, 'correct horse', { version: 2 });
        await expect(decodeTaomsig(notConfig, 'correct horse')).rejects.toMatchObject({
            reason: 'content',
        });
        await expect(
            encodeTaomsig({ address: ADDRESS, passphrase: 'short', config })
        ).rejects.toBeInstanceOf(TaomsigError);
    });

    it('is taken by the address it derives, on its own network, for the multisig it was opened for', () => {
        const opened = { address: ADDRESS, config };
        expect(taomsigImport(opened, { genesisHash: GENESIS })).toEqual({
            status: 'ok',
            address: ADDRESS,
            signatories: [ALICE, BOB, CHARLIE],
            threshold: 2,
            label: 'Treasury',
            callData: { [callHashOf(REMARK)]: REMARK },
            linkedPures: [],
            announcementCallData: {},
        });
        expect(
            taomsigImport(
                { address: ADDRESS, config: { ...config, threshold: 3 } },
                { genesisHash: GENESIS }
            )
        ).toMatchObject({ status: 'mismatch' });
        expect(taomsigImport(opened, { genesisHash: `0x${'3e'.repeat(32)}` })).toEqual({
            status: 'other-network',
        });
    });

    it('opened for one multisig, refuses a setup of another, and takes its own', () => {
        const opened = { address: ADDRESS, config };
        expect(
            taomsigImport(opened, {
                genesisHash: GENESIS,
                expected: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
            })
        ).toEqual({ status: 'other-multisig' });
        expect(taomsigImport(opened, { genesisHash: GENESIS, expected: ADDRESS })).toMatchObject({
            status: 'ok',
            address: ADDRESS,
        });
    });

    it('keeps only call data filed under its own hash', () => {
        const opened = {
            address: ADDRESS,
            config: {
                ...config,
                pendingCallData: {
                    [callHashOf(REMARK)]: REMARK,
                    [`0x${'00'.repeat(32)}`]: REMARK,
                    [`0x${'11'.repeat(32)}`]: 'not hex',
                },
            },
        };
        const taken = taomsigImport(opened, { genesisHash: GENESIS });
        expect(taken).toMatchObject({ callData: { [callHashOf(REMARK)]: REMARK } });
        expect(Object.keys((taken as { callData: object }).callData)).toHaveLength(1);
    });

    it('reads a hash and its data written without 0x or in capitals as the same', () => {
        const hash = callHashOf(REMARK);
        const opened = {
            address: ADDRESS,
            config: {
                ...config,
                pendingCallData: { [hash.slice(2).toUpperCase()]: REMARK.slice(2) },
            },
        };
        expect(taomsigImport(opened, { genesisHash: GENESIS })).toMatchObject({
            status: 'ok',
            callData: { [hash]: REMARK },
        });
    });

    it('takes the extension’s linked pure proxies, renamed, and its announcements’ call data, gated', () => {
        const shared = {
            address: ADDRESS,
            config: {
                ...config,
                linkedPureProxies: [
                    {
                        address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
                        label: 'Vault',
                        meta: {
                            spawner: ADDRESS,
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 8_224_697,
                            creationExtrinsicIndex: 6,
                        },
                        proxyType: 'Any',
                        delay: 0,
                    },
                    // Not a creation point: dropped.
                    {
                        address: 'x',
                        meta: { spawner: ADDRESS, proxyType: 'Any', spawnerIndex: -1 },
                    },
                    // Another spawner's: a share names only what this multisig created.
                    {
                        address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
                        meta: {
                            spawner: BOB,
                            proxyType: 'Any',
                            spawnerIndex: 0,
                            creationHeight: 1,
                            creationExtrinsicIndex: 1,
                        },
                    },
                ],
                pendingAnnouncements: {
                    [BOB]: [
                        { callHash: callHashOf(REMARK).slice(2), callDataHex: REMARK.slice(2) },
                        { callHash: `0x${'00'.repeat(32)}`, callDataHex: REMARK },
                    ],
                },
            },
        };
        expect(taomsigImport(shared, { genesisHash: GENESIS })).toMatchObject({
            status: 'ok',
            linkedPures: [
                {
                    address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
                    label: 'Vault',
                    meta: {
                        spawner: ADDRESS,
                        proxyType: 'Any',
                        index: 0,
                        height: 8_224_697,
                        extIndex: 6,
                    },
                },
            ],
            announcementCallData: { [callHashOf(REMARK)]: REMARK },
        });
    });
});

describe('a share this phone gives', () => {
    it('names fields as the extension does, and reads back as given', async () => {
        const linked = {
            address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
            label: 'Vault',
            meta: { spawner: ADDRESS, proxyType: 'Any', index: 0, height: 8_224_697, extIndex: 6 },
        };
        const config = shareConfigOf({
            signatories: [ALICE, BOB, CHARLIE],
            threshold: 2,
            genesisHash: GENESIS,
            label: 'Treasury',
            linkedPures: [linked],
        });
        expect(config.linkedPureProxies).toEqual([
            {
                address: linked.address,
                label: 'Vault',
                meta: {
                    spawner: ADDRESS,
                    proxyType: 'Any',
                    spawnerIndex: 0,
                    creationHeight: 8_224_697,
                    creationExtrinsicIndex: 6,
                },
                proxyType: 'Any',
                delay: 0,
            },
        ]);
        expect(config).not.toHaveProperty('pendingCallData');
        const text = await encodeTaomsig({
            address: ADDRESS,
            passphrase: 'a long passphrase',
            config,
        });
        expect(
            taomsigImport(await decodeTaomsig(text, 'a long passphrase'), {
                genesisHash: GENESIS,
            })
        ).toMatchObject({ status: 'ok', label: 'Treasury', linkedPures: [linked] });
    });
});

describe('the share made by the extension, and the one it opened', () => {
    it('opens the extension’s share and takes what it carries', async () => {
        const { theirs } = vectors;
        const opened = await decodeTaomsig(theirs.share, theirs.passphrase);
        expect(opened.address).toBe(theirs.address);
        expect(opened.config).toMatchObject(theirs.config);
        expect(taomsigImport(opened, { genesisHash: theirs.config.genesisHash })).toMatchObject({
            status: 'ok',
            label: 'From the extension',
            callData: theirs.config.pendingCallData,
            linkedPures: [{ address: theirs.config.linkedPureProxies[0].address }],
        });
        await expect(decodeTaomsig(theirs.share, 'wrong passphrase')).rejects.toBeInstanceOf(
            TaomsigError
        );
    });

    it('made a share the extension opened as it was given', async () => {
        const { ours } = vectors;
        const { multisigAddress, ...config } = ours.openedByExtension;
        expect(multisigAddress).toBe(ours.address);
        expect(config).toEqual(ours.config);
        expect((await decodeTaomsig(ours.share, ours.passphrase)).config).toEqual(ours.config);
    });
});

describe('what a setup brings to a multisig already here (§7.7)', () => {
    const MULTISIG = '5DjYJStmdZ2rcqXbXGX7TW85JsrW6uG4y9MUcLq2BoPMpRA7';
    const PURE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const opened = {
        address: MULTISIG,
        linkedPures: [{ address: PURE } as never],
        callData: { '0xaa': '0x00' },
        announcementCallData: { '0xbb': '0x01' },
    };
    const nothingKept = { isKept: () => false, hasCall: () => false };
    const everythingKept = { isKept: () => true, hasCall: () => true };

    it('is new while any pure proxy or call it carries is missing here', () => {
        expect(shareCarriesNew(opened, nothingKept)).toBe(true);
        expect(shareCarriesNew(opened, { ...everythingKept, isKept: () => false })).toBe(true);
        expect(
            shareCarriesNew(opened, {
                ...everythingKept,
                hasCall: ref => ref.kind === 'announcement',
            })
        ).toBe(true);
    });

    it('brings nothing once all of it is here, or when it carries nothing', () => {
        expect(shareCarriesNew(opened, everythingKept)).toBe(false);
        expect(
            shareCarriesNew(
                { address: MULTISIG, linkedPures: [], callData: {}, announcementCallData: {} },
                nothingKept
            )
        ).toBe(false);
    });
});

describe('a setup read off QR codes (docs/qr-transfer.md)', () => {
    const setup = 'taomsig:v1:5DjYJStmdZ2rcqXbXGX7TW85JsrW6uG4y9MUcLq2BoPMpRA7:AAAA';

    it('takes the string out of the extension’s envelope, byte for byte as it writes it', () => {
        expect(
            multisigSetupFromQrMessage(
                `{"format":"taoapp-multisig-setup","version":1,"setup":"${setup}"}`
            )
        ).toBe(setup);
    });

    it('refuses any other series: a backup, another version, a string that is not a setup', () => {
        expect(multisigSetupFromQrMessage('{"format":"taoapp-wallet-backup","version":1}')).toBe(
            null
        );
        expect(
            multisigSetupFromQrMessage(
                `{"format":"taoapp-multisig-setup","version":2,"setup":"${setup}"}`
            )
        ).toBe(null);
        expect(
            multisigSetupFromQrMessage('{"format":"taoapp-multisig-setup","version":1,"setup":"x"}')
        ).toBe(null);
        expect(multisigSetupFromQrMessage('not json')).toBe(null);
    });
});
