jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        getItem: jest.fn(),
        setItem: jest.fn(),
    },
    __esModule: true,
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    decodeSubnetMetadataItems,
    decodeSubnetMetadataRuntimeResult,
    deserializeSubnetMetadataSnapshot,
    normalizeSubnetLogoUrl,
    resolveSubnetLogoUrl,
    SubnetLogoSessionFailures,
    SubnetMetadataLaunchClient,
    subnetMetadataPersistence,
    type SubnetMetadataPersistence,
    type SubnetMetadataSnapshot,
} from '../subnet-metadata';
import {
    SUBNET_METADATA_V15_DRIFTED_OUTPUT_HEX,
    SUBNET_METADATA_V15_OPAQUE_HEX,
    SUBNET_METADATA_V15_RESULT_HEX,
} from './fixtures/subnet-metadata-v15';

const asyncStorageGetItem = AsyncStorage.getItem as jest.MockedFunction<
    typeof AsyncStorage.getItem
>;

const snapshot = (
    entries: ReadonlyArray<readonly [number, string | null]>
): SubnetMetadataSnapshot =>
    new Map(entries.map(([netuid, logoUrl]) => [netuid, { netuid, logoUrl }]));

const persistence = (
    overrides: Partial<SubnetMetadataPersistence> = {}
): SubnetMetadataPersistence => ({
    load: jest.fn(async () => null),
    save: jest.fn(async () => undefined),
    ...overrides,
});

describe('subnet metadata decoding', () => {
    it('decodes identity logo fields, skips null items, and keys the snapshot by netuid', () => {
        const encodedLogo = `0x${Buffer.from('  https://example.com/one.png  ').toString('hex')}`;
        const logoBytes = [...Buffer.from('http://example.com/two.svg')];

        const result = decodeSubnetMetadataItems([
            null,
            { netuid: 1, subnetIdentity: { logo: encodedLogo } },
            { netuid: '2', subnet_identity: { logo_url: logoBytes } },
            { netuid: 3, subnetIdentity: null },
            { netuid: '', subnetIdentity: { logo: 'https://example.com/invalid.png' } },
        ]);

        expect([...result.entries()]).toEqual([
            [1, { netuid: 1, logoUrl: 'https://example.com/one.png' }],
            [2, { netuid: 2, logoUrl: 'http://example.com/two.svg' }],
            [3, { netuid: 3, logoUrl: null }],
        ]);
    });

    it('rejects malformed and empty bulk results', () => {
        expect(() => decodeSubnetMetadataItems({})).toThrow('not an array');
        expect(() => decodeSubnetMetadataItems([null, { netuid: -1 }])).toThrow('empty');
    });

    it('decodes the real V15 metadata-declared SCALE result by slot, netuid, and logo', () => {
        const result = decodeSubnetMetadataRuntimeResult(
            SUBNET_METADATA_V15_OPAQUE_HEX,
            SUBNET_METADATA_V15_RESULT_HEX
        );

        expect(result.size).toBe(1);
        expect(result.has(0)).toBe(false);
        expect(result.get(42)).toEqual({
            netuid: 42,
            logoUrl: 'https://example.com/slot-1.svg',
        });
    });

    it('fails closed when the V15 declared output type drifts', () => {
        expect(() =>
            decodeSubnetMetadataRuntimeResult(
                SUBNET_METADATA_V15_DRIFTED_OUTPUT_HEX,
                SUBNET_METADATA_V15_RESULT_HEX
            )
        ).toThrow();
    });

    it('rejects a truncated SCALE result under valid V15 metadata', () => {
        expect(() =>
            decodeSubnetMetadataRuntimeResult(
                SUBNET_METADATA_V15_OPAQUE_HEX,
                SUBNET_METADATA_V15_RESULT_HEX.slice(0, -8)
            )
        ).toThrow();
    });
});

describe('subnet logo URL normalization', () => {
    it('trims HTTP URLs decoded from strings, hex, and runtime byte arrays', () => {
        expect(normalizeSubnetLogoUrl('  https://example.com/logo.png  ')).toBe(
            'https://example.com/logo.png'
        );
        expect(
            normalizeSubnetLogoUrl(
                `0x${Buffer.from(' https://example.com/logo.svg ').toString('hex')}`
            )
        ).toBe('https://example.com/logo.svg');
        expect(normalizeSubnetLogoUrl([...Buffer.from(' http://example.com/logo.png ')])).toBe(
            'http://example.com/logo.png'
        );
    });

    it.each([
        null,
        '',
        '   ',
        'ftp://example.com/logo.png',
        'javascript:alert(1)',
        '//example.com/logo.png',
        'https://',
        'https://exa\u0000mple.com/logo.png',
        [300],
    ])('rejects missing or invalid value %p', value => {
        expect(normalizeSubnetLogoUrl(value)).toBeNull();
    });
});

describe('last-good subnet metadata persistence', () => {
    it('loads and revalidates a persisted startup snapshot', async () => {
        const store = persistence({
            load: jest.fn(async () => ({
                version: 1,
                entries: [
                    { netuid: '7', logoUrl: ' https://example.com/seven.png ' },
                    { netuid: 8, logoUrl: 'data:image/png;base64,nope' },
                    { netuid: null, logoUrl: 'https://example.com/no-netuid.png' },
                ],
            })),
        });
        const client = new SubnetMetadataLaunchClient(jest.fn(), store);

        const result = await client.loadLastGood();

        expect(result.error).toBeNull();
        expect([...result.snapshot.entries()]).toEqual([
            [7, { netuid: 7, logoUrl: 'https://example.com/seven.png' }],
            [8, { netuid: 8, logoUrl: null }],
        ]);
    });

    it('returns an empty snapshot and error when persisted startup loading fails', async () => {
        const client = new SubnetMetadataLaunchClient(
            jest.fn(),
            persistence({
                load: jest.fn(async () => Promise.reject(new Error('disk read failed'))),
            })
        );

        const result = await client.loadLastGood();

        expect(result.snapshot.size).toBe(0);
        expect(result.error?.message).toBe('disk read failed');
    });

    it('preserves last-good data and does not overwrite persistence on refresh failure', async () => {
        const lastGood = snapshot([[1, 'https://example.com/last-good.png']]);
        const store = persistence();
        const client = new SubnetMetadataLaunchClient(
            jest.fn(async () => Promise.reject(new Error('chain unavailable'))),
            store
        );

        const result = await client.refreshForLaunch(lastGood);

        expect(result.snapshot).not.toBe(lastGood);
        expect([...result.snapshot.entries()]).toEqual([...lastGood.entries()]);
        expect(result.refreshError?.message).toBe('chain unavailable');
        expect(result.persistenceError).toBeNull();
        expect(store.save).not.toHaveBeenCalled();
    });

    it('keeps fresh data when persisting it fails and reports the write error', async () => {
        const fresh = snapshot([
            [2, 'https://example.com/two.png'],
            [1, 'https://example.com/one.png'],
        ]);
        const store = persistence({
            save: jest.fn(async () => Promise.reject(new Error('disk full'))),
        });
        const client = new SubnetMetadataLaunchClient(
            jest.fn(async () => fresh),
            store
        );

        const result = await client.refreshForLaunch(new Map());

        expect([...result.snapshot.entries()]).toEqual([...fresh.entries()]);
        expect(result.refreshError).toBeNull();
        expect(result.persistenceError?.message).toBe('disk full');
        expect(store.save).toHaveBeenCalledWith({
            version: 1,
            entries: [
                { netuid: 1, logoUrl: 'https://example.com/one.png' },
                { netuid: 2, logoUrl: 'https://example.com/two.png' },
            ],
        });
    });

    it('treats an empty refresh as failure and retains last-good data', async () => {
        const lastGood = snapshot([[4, 'https://example.com/four.png']]);
        const store = persistence();
        const client = new SubnetMetadataLaunchClient(
            jest.fn(async () => new Map()),
            store
        );

        const result = await client.refreshForLaunch(lastGood);

        expect([...result.snapshot.entries()]).toEqual([...lastGood.entries()]);
        expect(result.refreshError?.message).toContain('empty');
        expect(store.save).not.toHaveBeenCalled();
    });
});

describe('production subnet metadata persistence adapter', () => {
    beforeEach(() => {
        asyncStorageGetItem.mockReset();
    });

    it('distinguishes a missing cache from a read failure', async () => {
        asyncStorageGetItem.mockResolvedValueOnce(null);
        const missing = await new SubnetMetadataLaunchClient(
            jest.fn(),
            subnetMetadataPersistence
        ).loadLastGood();

        expect(missing.snapshot.size).toBe(0);
        expect(missing.error).toBeNull();

        asyncStorageGetItem.mockRejectedValueOnce(new Error('native read failed'));
        const failed = await new SubnetMetadataLaunchClient(
            jest.fn(),
            subnetMetadataPersistence
        ).loadLastGood();

        expect(failed.snapshot.size).toBe(0);
        expect(failed.error?.message).toContain('native read failed');
    });

    it('surfaces malformed JSON through the production adapter', async () => {
        asyncStorageGetItem.mockResolvedValueOnce('{not-json');

        const result = await new SubnetMetadataLaunchClient(
            jest.fn(),
            subnetMetadataPersistence
        ).loadLastGood();

        expect(result.snapshot.size).toBe(0);
        expect(result.error?.message).toContain('JSON');
    });

    it.each([
        ['wrong version', { version: 2, entries: [{ netuid: 1, logoUrl: null }] }],
        ['wrong shape', { version: 1, entries: 'invalid' }],
        ['empty entries', { version: 1, entries: [] }],
        [
            'all-invalid entries',
            { version: 1, entries: [{ netuid: null, logoUrl: 'https://example.com/logo.png' }] },
        ],
    ])('surfaces %s snapshot corruption through the production adapter', async (_label, value) => {
        asyncStorageGetItem.mockResolvedValueOnce(JSON.stringify(value));

        const result = await new SubnetMetadataLaunchClient(
            jest.fn(),
            subnetMetadataPersistence
        ).loadLastGood();

        expect(result.snapshot.size).toBe(0);
        expect(result.error?.message).toContain('persisted subnet metadata');
    });
});

describe('launch single-flight behavior', () => {
    it('deduplicates concurrent and later refresh requests for the same launch', async () => {
        const fresh = snapshot([[1, 'https://example.com/one.png']]);
        let resolveFetch!: (value: SubnetMetadataSnapshot) => void;
        const fetchSnapshot = jest.fn(
            () =>
                new Promise<SubnetMetadataSnapshot>(resolve => {
                    resolveFetch = resolve;
                })
        );
        const client = new SubnetMetadataLaunchClient(fetchSnapshot, persistence());

        const first = client.refreshForLaunch(new Map());
        const second = client.refreshForLaunch(new Map());

        expect(second).toBe(first);
        expect(fetchSnapshot).toHaveBeenCalledTimes(1);
        resolveFetch(fresh);
        await expect(first).resolves.toMatchObject({ refreshError: null });
        await client.refreshForLaunch(new Map());
        expect(fetchSnapshot).toHaveBeenCalledTimes(1);
    });

    it('attempts a refresh again for a new cold-launch client without a TTL', async () => {
        const fetchSnapshot = jest.fn(async () => snapshot([[1, null]]));

        await new SubnetMetadataLaunchClient(fetchSnapshot, persistence()).refreshForLaunch(
            new Map()
        );
        await new SubnetMetadataLaunchClient(fetchSnapshot, persistence()).refreshForLaunch(
            new Map()
        );

        expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    });
});

describe('subnet logo fallback selection', () => {
    it('falls back for root, missing, and invalid URLs', () => {
        const metadata = snapshot([
            [1, 'https://example.com/one.png'],
            [2, 'javascript:alert(1)'],
            [3, null],
        ]);
        const failures = new SubnetLogoSessionFailures();

        expect(resolveSubnetLogoUrl(metadata, 0, failures)).toBeNull();
        expect(resolveSubnetLogoUrl(metadata, 2, failures)).toBeNull();
        expect(resolveSubnetLogoUrl(metadata, 3, failures)).toBeNull();
        expect(resolveSubnetLogoUrl(metadata, 99, failures)).toBeNull();
    });

    it('remembers image transport failure only in the current session', () => {
        const metadata = snapshot([[1, 'https://example.com/one.png']]);
        const currentSession = new SubnetLogoSessionFailures();

        expect(resolveSubnetLogoUrl(metadata, 1, currentSession)).toBe(
            'https://example.com/one.png'
        );
        currentSession.mark(1, 'https://example.com/one.png');
        expect(resolveSubnetLogoUrl(metadata, 1, currentSession)).toBeNull();

        const nextColdLaunch = new SubnetLogoSessionFailures();
        expect(resolveSubnetLogoUrl(metadata, 1, nextColdLaunch)).toBe(
            'https://example.com/one.png'
        );
    });

    it('does not let a stale or late URL failure suppress a refreshed URL', () => {
        const stale = snapshot([[1, 'https://example.com/stale.png']]);
        const refreshed = snapshot([[1, 'https://example.com/fresh.png']]);
        const failures = new SubnetLogoSessionFailures();
        const staleAttempt = resolveSubnetLogoUrl(stale, 1, failures)!;

        failures.mark(1, staleAttempt);
        expect(resolveSubnetLogoUrl(stale, 1, failures)).toBeNull();
        expect(resolveSubnetLogoUrl(refreshed, 1, failures)).toBe('https://example.com/fresh.png');

        // A native onError from staleAttempt may arrive after the fresh URL rendered.
        failures.mark(1, staleAttempt);
        expect(resolveSubnetLogoUrl(refreshed, 1, failures)).toBe('https://example.com/fresh.png');
    });

    it('keys failures by canonical URL identity', () => {
        const failures = new SubnetLogoSessionFailures();
        const metadata = snapshot([[1, 'https://example.com/logo.png']]);

        failures.mark(1, 'HTTPS://EXAMPLE.COM:443/assets/../logo.png');

        expect(resolveSubnetLogoUrl(metadata, 1, failures)).toBeNull();
    });
});
