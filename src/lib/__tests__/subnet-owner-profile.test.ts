import { sha256 } from '@noble/hashes/sha256';
import { stringToHex, stringToU8a, u8aToHex } from '@polkadot/util';
import { DICTIONARY_V1, DICTIONARY_V1_SHA256 } from '@/src/lib/subnet-owner-profile-dictionary.v1';
import {
    additionalText,
    base64UrlDecode,
    decodeOwnerProfile,
    detectPayloadVersion,
    ownerProfileAsAbout,
    readOwnerAbout,
    sanitizeOwnerProfile,
} from '@/src/lib/subnet-owner-profile';
import fixtures from './fixtures/taoapp-v1-payloads.json';

// The web's fixtures (frontend/lib/subnet-identity/__fixtures__), encoded there by both
// its TypeScript and its Python encoder: what the web publishes, this side must read.
type Payload = { tagline?: unknown; about?: unknown };
const cases = fixtures.cases as {
    name: string;
    payload: Payload;
    encoded_ts: string;
    encoded_py: string;
}[];

/** The part of a fixture this side reads: the tagline and the About block. */
function readable(payload: Payload) {
    return sanitizeOwnerProfile({ tagline: payload.tagline, about: payload.about });
}

describe('the frozen dictionary', () => {
    it('is the one the web compresses against, byte for byte', () => {
        const digest = u8aToHex(sha256(stringToU8a(DICTIONARY_V1)), -1, false);
        expect(digest).toBe(fixtures.dictionary_sha256);
        expect(DICTIONARY_V1_SHA256).toBe(fixtures.dictionary_sha256);
    });
});

describe('decodeOwnerProfile', () => {
    it.each(cases.map(c => [c.name, c] as const))('reads the web fixture "%s"', (_name, c) => {
        expect(decodeOwnerProfile(c.encoded_ts)).toEqual(readable(c.payload));
        expect(decodeOwnerProfile(c.encoded_py)).toEqual(readable(c.payload));
    });

    it('reads the plain JSON form owners write by hand', () => {
        const plain = JSON.stringify({ apiVersion: 'TAOAppv1', tagline: 'Hello' });
        expect(decodeOwnerProfile(plain)).toEqual({ tagline: 'Hello' });
    });

    it('reads a profile out of the identity bytes', () => {
        const full = cases.find(c => c.name === 'full about page')!;
        expect(decodeOwnerProfile(additionalText(stringToHex(full.encoded_ts)))).toEqual(
            readable(full.payload)
        );
    });

    it('reads anything else as no profile, without throwing', () => {
        for (const value of [
            null,
            '',
            'https://example.com',
            'TAOAppv2:abc',
            'TAOAppv1:',
            'TAOAppv1:!!!!',
            'TAOAppv1:AAAA',
            '{"apiVersion":"TAOAppv1"',
            '{"apiVersion":"TAOAppv2","tagline":"x"}',
        ]) {
            expect(decodeOwnerProfile(value)).toBeNull();
        }
    });

    it('detects the version either form declares', () => {
        expect(detectPayloadVersion('TAOAppv1:abc')).toBe(1);
        expect(detectPayloadVersion(' {"apiVersion": "TAOAppv3"}')).toBe(3);
        expect(detectPayloadVersion('plain text')).toBeNull();
    });
});

describe('base64UrlDecode', () => {
    it('decodes unpadded base64url and refuses foreign characters', () => {
        expect(Array.from(base64UrlDecode('-_8')!)).toEqual([0xfb, 0xff]);
        expect(Array.from(base64UrlDecode('aGk')!)).toEqual([0x68, 0x69]);
        expect(base64UrlDecode('a b')).toBeNull();
        expect(base64UrlDecode('a')).toBeNull();
    });
});

describe('sanitizeOwnerProfile', () => {
    it('drops what breaks a rule and keeps the rest', () => {
        const profile = sanitizeOwnerProfile({
            tagline: 'x'.repeat(141),
            about: {
                title: '  Spaced  ',
                problem: '',
                solution: 42,
                future: ['ok', '', 'y'.repeat(301)],
                benchmark: { benchmark_description: 'Fast', benchmark_url: 'http://insecure.io' },
                team: [
                    { name: 'Ana', twitter: 'https://x.com/ana' },
                    { name: 'Bo', linkedin: 'javascript:alert(1)' },
                    { description: 'no name' },
                ],
                read_more: [
                    { title: 'Docs', url: 'https://docs.io' },
                    { title: 'Bad', url: 'ftp://files.io' },
                ],
            },
        });
        expect(profile).toEqual({
            about: {
                title: 'Spaced',
                future: ['ok'],
                benchmark: { benchmark_description: 'Fast' },
                team: [{ name: 'Ana', description: '', twitter: 'https://x.com/ana' }],
                read_more: [{ title: 'Docs', subtitle: '', url: 'https://docs.io' }],
            },
        });
    });

    it('caps the lists at the web limits', () => {
        const profile = sanitizeOwnerProfile({
            about: { future: Array.from({ length: 20 }, (_, i) => `step ${i}`) },
        });
        expect(profile?.about?.future).toHaveLength(12);
    });

    it('reads nothing usable as no profile', () => {
        expect(sanitizeOwnerProfile({ about: { title: '' } })).toBeNull();
        expect(sanitizeOwnerProfile([])).toBeNull();
    });
});

describe('ownerProfileAsAbout', () => {
    it('falls back to the subnet name and the tagline, as the web does', () => {
        const about = ownerProfileAsAbout(
            { tagline: 'Fast inference', about: { solution: 'We serve models.' } },
            64,
            'Chutes'
        );
        expect(about).toMatchObject({
            netuid: 64,
            title: 'Chutes',
            subtitle: 'Fast inference',
            solution: 'We serve models.',
            future: [],
            team: [],
        });
    });

    it('shows no sheet for a tagline alone', () => {
        expect(ownerProfileAsAbout({ tagline: 'Only a tagline' }, 1, 'Apex')).toBeNull();
    });
});

describe('readOwnerAbout', () => {
    const full = cases.find(c => c.name === 'full about page')!;
    const identity = { additionalHex: stringToHex(full.encoded_py) };

    it('reads the profile the owner published', async () => {
        const result = await readOwnerAbout(async () => identity, 7, 'Name');
        expect(result.read && result.about?.netuid).toBe(7);
        expect(result.read && result.about?.solution).toBeTruthy();
    });

    it('tells "no profile" apart from a read that learned nothing', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(await readOwnerAbout(async () => null, 1, 'A')).toEqual({ read: true, about: null });
        expect(await readOwnerAbout(async () => ({ additionalHex: '0x' }), 1, 'A')).toEqual({
            read: true,
            about: null,
        });
        expect(await readOwnerAbout(() => Promise.reject(new Error('down')), 1, 'A')).toEqual({
            read: false,
        });
        expect(await readOwnerAbout(() => new Promise(() => undefined), 1, 'A', 10)).toEqual({
            read: false,
        });
    });
});
