import {
    WATCH_ACCOUNT_LABEL_MAX,
    WATCH_MAX_ACCOUNTS,
    WATCH_PRIVATE_METRIC_TTL_MS,
    WATCH_SNAPSHOT_MAX_JSON_LENGTH,
    acceptsWatchSnapshotReplacement,
    compareWatchSnapshots,
    createWatchSnapshot,
    decodeWatchSnapshot,
    encodeWatchSnapshot,
    type CreateWatchSnapshotInput,
} from '../watch-snapshot';
import { identiconGeometry, identiconHash } from '../identicon';
import { encodeAddress } from '@polkadot/util-crypto';

const NOW = 2_000_000;

const base = (overrides: Partial<CreateWatchSnapshotInput> = {}): CreateWatchSnapshotInput => ({
    publisherId: 'iphone-install-a',
    revision: 1,
    generatedAt: NOW,
    privacyMode: 'publicOnly',
    fiatCode: 'usd',
    ...overrides,
});

describe('the watch snapshot', () => {
    const transport = (overrides: Partial<CreateWatchSnapshotInput> = {}) =>
        createWatchSnapshot(base(overrides));

    it('encodes and decodes a property-list-safe public snapshot', () => {
        const snapshot = createWatchSnapshot(
            base({
                taoPriceUsd: 420,
                taoPriceChange24hPercent: -1.5,
                taoPriceObservedAt: 1_999_000,
            })
        );

        expect(decodeWatchSnapshot(encodeWatchSnapshot(snapshot))).toEqual(snapshot);
        expect(snapshot.taoPriceUsd).toEqual({
            valueUsd: 420,
            change24hPercent: -1.5,
            observedAt: 1_999_000,
        });
    });

    it('physically omits all private keys in public-only mode', () => {
        const snapshot = createWatchSnapshot(
            base({
                freeBalanceTao: 0,
                freeBalanceUsd: 0,
                stakedValueTao: 5,
                stakedValueUsd: 2_000,
                portfolioTao: 5,
                portfolioUsd: 2_100,
                walletObservedAt: 1_999_900,
                pricesObservedAt: 1_999_800,
                taoPriceObservedAt: 1_999_700,
            })
        );

        expect(snapshot).not.toHaveProperty('freeBalanceTao');
        expect(snapshot).not.toHaveProperty('freeBalanceUsd');
        expect(snapshot).not.toHaveProperty('stakedValueTao');
        expect(snapshot).not.toHaveProperty('stakedValueUsd');
        expect(snapshot).not.toHaveProperty('portfolioTao');
        expect(snapshot).not.toHaveProperty('portfolioUsd');
    });

    it('keeps explicit legitimate zeroes in a private snapshot', () => {
        const snapshot = createWatchSnapshot(
            base({
                privacyMode: 'private',
                freeBalanceTao: 0,
                freeBalanceUsd: 0,
                stakedValueTao: 0,
                stakedValueUsd: 0,
                portfolioTao: 0,
                portfolioUsd: 0,
                walletObservedAt: NOW,
                pricesObservedAt: NOW,
                taoPriceObservedAt: NOW,
            })
        );

        expect(snapshot.freeBalanceTao?.value).toBe(0);
        expect(snapshot.freeBalanceUsd?.value).toBe(0);
        expect(snapshot.stakedValueTao?.value).toBe(0);
        expect(snapshot.stakedValueUsd?.value).toBe(0);
        expect(snapshot.portfolioTao?.value).toBe(0);
        expect(snapshot.portfolioUsd?.value).toBe(0);
    });

    it('omits unavailable and already-expired private metrics', () => {
        const snapshot = createWatchSnapshot(
            base({
                privacyMode: 'private',
                freeBalanceTao: 1,
                walletObservedAt: NOW - WATCH_PRIVATE_METRIC_TTL_MS,
            })
        );

        expect(snapshot).not.toHaveProperty('freeBalanceTao');
        expect(snapshot).not.toHaveProperty('portfolioTao');
    });

    it('uses the oldest successful source observation for composite freshness', () => {
        const snapshot = createWatchSnapshot(
            base({
                privacyMode: 'private',
                generatedAt: NOW,
                freeBalanceTao: 2,
                freeBalanceUsd: 800,
                stakedValueTao: 3,
                stakedValueUsd: 1_200,
                portfolioTao: 5,
                portfolioUsd: 2_000,
                walletObservedAt: NOW - 100,
                pricesObservedAt: NOW - 500,
                taoPriceObservedAt: NOW - 300,
            })
        );

        expect(snapshot.freeBalanceTao?.observedAt).toBe(NOW - 100);
        expect(snapshot.freeBalanceUsd?.observedAt).toBe(NOW - 300);
        expect(snapshot.stakedValueTao?.observedAt).toBe(NOW - 500);
        expect(snapshot.stakedValueUsd?.observedAt).toBe(NOW - 500);
        expect(snapshot.portfolioTao?.observedAt).toBe(NOW - 500);
        expect(snapshot.portfolioUsd?.observedAt).toBe(NOW - 500);
    });

    it('does not freshness-upgrade composites after only a wallet refresh', () => {
        const snapshot = createWatchSnapshot(
            base({
                privacyMode: 'private',
                freeBalanceTao: 2,
                stakedValueTao: 3,
                portfolioTao: 5,
                portfolioUsd: 2_000,
                walletObservedAt: NOW,
                pricesObservedAt: NOW - 10_000,
                taoPriceObservedAt: NOW - 5_000,
            })
        );

        expect(snapshot.freeBalanceTao?.observedAt).toBe(NOW);
        expect(snapshot.stakedValueTao?.observedAt).toBe(NOW - 10_000);
        expect(snapshot.portfolioUsd?.observedAt).toBe(NOW - 10_000);
    });

    it('omits a composite metric when any required source observation is missing', () => {
        const snapshot = createWatchSnapshot(
            base({
                privacyMode: 'private',
                portfolioUsd: 2_000,
                walletObservedAt: NOW,
                pricesObservedAt: NOW,
            })
        );

        expect(snapshot).not.toHaveProperty('portfolioUsd');
    });

    it.each([
        [{ ...transport(), schemaVersion: 1 }, 'schema'],
        [{ ...transport(), publisherId: '' }, 'publisherId'],
        [{ ...transport(), revision: 0 }, 'revision'],
        [{ ...transport(), revision: Number.MAX_SAFE_INTEGER + 1 }, 'revision'],
        [{ ...transport(), generatedAt: 1.5 }, 'generatedAt'],
        [{ ...transport(), unexpected: 'secret' }, 'unsupported field'],
        [
            {
                ...transport(),
                taoPriceUsd: { valueUsd: Number.NaN, change24hPercent: 0, observedAt: NOW },
            },
            'price',
        ],
        [
            {
                ...transport(),
                taoPriceUsd: {
                    valueUsd: 1,
                    change24hPercent: Number.POSITIVE_INFINITY,
                    observedAt: NOW,
                },
            },
            'change',
        ],
    ])('rejects malformed snapshot %#', (value, message) => {
        expect(() => decodeWatchSnapshot(value)).toThrow(message);
    });

    it('rejects private keys in public-only transport even when their values are malformed', () => {
        expect(() => decodeWatchSnapshot({ ...transport(), freeBalanceTao: null })).toThrow(
            'private data'
        );
    });

    it('rejects invalid private metric timestamps and expiry', () => {
        expect(() =>
            decodeWatchSnapshot({
                ...transport({ privacyMode: 'private' }),
                freeBalanceTao: { value: 1, observedAt: NOW, expiresAt: NOW - 1 },
            })
        ).toThrow('expiry');
        expect(() =>
            decodeWatchSnapshot({
                ...transport({ privacyMode: 'private' }),
                freeBalanceTao: {
                    value: 1,
                    observedAt: NOW,
                    expiresAt: NOW + WATCH_PRIVATE_METRIC_TTL_MS + 1,
                },
            })
        ).toThrow('expiry');
        expect(() =>
            decodeWatchSnapshot({
                ...transport({ privacyMode: 'private' }),
                freeBalanceTao: {
                    value: 1,
                    observedAt: NOW + 1,
                    expiresAt: NOW + 2,
                },
            })
        ).toThrow('newer than the snapshot');
        expect(() =>
            decodeWatchSnapshot({
                ...transport({ privacyMode: 'private' }),
                freeBalanceTao: { value: 1, observedAt: NOW - 1, expiresAt: NOW },
            })
        ).toThrow('already expired');
        expect(() =>
            decodeWatchSnapshot({
                ...transport({ privacyMode: 'private' }),
                freeBalanceTao: { value: 1, observedAt: NOW - 2, expiresAt: NOW - 1 },
            })
        ).toThrow('already expired');
    });

    it('orders same-publisher snapshots by revision despite wall-clock correction', () => {
        const current = createWatchSnapshot(base({ revision: 2 }));
        expect(compareWatchSnapshots(current, createWatchSnapshot(base({ revision: 3 })))).toBe(
            'newer'
        );
        const privacyClearAfterClockCorrection = createWatchSnapshot(
            base({ revision: 3, generatedAt: NOW - 1, privacyMode: 'publicOnly' })
        );
        expect(compareWatchSnapshots(current, privacyClearAfterClockCorrection)).toBe('newer');
        expect(acceptsWatchSnapshotReplacement(current, privacyClearAfterClockCorrection)).toBe(
            true
        );
        expect(compareWatchSnapshots(current, current)).toBe('equal');
        expect(acceptsWatchSnapshotReplacement(current, current)).toBe(false);
        expect(
            compareWatchSnapshots(
                current,
                createWatchSnapshot(base({ revision: 1, generatedAt: NOW + 1 }))
            )
        ).toBe('older');
    });

    it('uses generatedAt across publisher identities and rejects clock-skewed older data', () => {
        const current = createWatchSnapshot(base({ revision: 20 }));
        const nextPublisher = createWatchSnapshot(
            base({ publisherId: 'iphone-install-b', revision: 1, generatedAt: NOW + 1 })
        );
        const skewed = createWatchSnapshot(
            base({ publisherId: 'iphone-install-b', revision: 99, generatedAt: NOW - 1 })
        );

        expect(acceptsWatchSnapshotReplacement(current, nextPublisher)).toBe(true);
        expect(acceptsWatchSnapshotReplacement(current, skewed)).toBe(false);
    });
});

describe('the accounts a watch snapshot carries', () => {
    const icon = { size: 64, shapes: [{ fill: '#4c4c4c', polygons: [[19, 6, 19, 19, 12.5, 19]] }] };
    const account = (id: string, extra: Record<string, unknown> = {}) => ({
        id,
        label: `Account ${id}`,
        icon,
        freeBalanceTao: 1.5,
        walletObservedAt: NOW - 1_000,
        ...extra,
    });
    const privateBase = (accounts: ReturnType<typeof account>[]) =>
        base({ privacyMode: 'private', accounts: accounts as never });

    it('sends each account with its name, its icon and its own figures', () => {
        const snapshot = createWatchSnapshot(privateBase([account('a'), account('b')]));
        expect(snapshot.accounts?.map(item => item.id)).toEqual(['a', 'b']);
        expect(snapshot.accounts?.[0]).toMatchObject({
            label: 'Account a',
            icon,
            freeBalanceTao: {
                value: 1.5,
                observedAt: NOW - 1_000,
                expiresAt: NOW - 1_000 + WATCH_PRIVATE_METRIC_TTL_MS,
            },
        });
        expect(decodeWatchSnapshot(encodeWatchSnapshot(snapshot))).toEqual(snapshot);
    });

    it('never sends an account in a public-only snapshot', () => {
        const snapshot = createWatchSnapshot(
            base({ privacyMode: 'publicOnly', accounts: [account('a')] as never })
        );
        expect(snapshot).not.toHaveProperty('accounts');
        expect(() => decodeWatchSnapshot({ ...snapshot, accounts: [] })).toThrow(
            'Public-only watch snapshot contains private data'
        );
    });

    it('keeps an account with no figure left to show in its place, without figures', () => {
        const snapshot = createWatchSnapshot(
            privateBase([
                account('a'),
                account('stale', { walletObservedAt: NOW - WATCH_PRIVATE_METRIC_TTL_MS - 1 }),
            ])
        );
        expect(snapshot.accounts?.map(item => item.id)).toEqual(['a', 'stale']);
        expect(snapshot.accounts?.[1]).not.toHaveProperty('freeBalanceTao');
        // Nothing was cut: the flag means only that.
        expect(snapshot).not.toHaveProperty('accountsTruncated');
    });

    it('cuts a long name, and never between the halves of a character', () => {
        const long = 'x'.repeat(WATCH_ACCOUNT_LABEL_MAX - 2) + '😀😀😀';
        const [sent] = createWatchSnapshot(privateBase([account('a', { label: long })])).accounts!;
        expect([...sent.label]).toHaveLength(WATCH_ACCOUNT_LABEL_MAX);
        expect(sent.label.endsWith('…')).toBe(true);
        expect(sent.label).not.toMatch(/[\ud800-\udbff]…$/);
    });

    it('never cuts a name inside a character: an emoji family, a flag, an accent', () => {
        const cut = (label: string) =>
            createWatchSnapshot(privateBase([account('a', { label })])).accounts![0].label;
        const pad = 'x'.repeat(WATCH_ACCOUNT_LABEL_MAX - 3);
        const family = cut(`${pad}👨‍👩‍👧 more`);
        expect(family).toBe(`${pad}…`);
        const flags = cut(`${pad.slice(1)}🇺🇸🇩🇪 end`);
        expect([...flags].filter(char => /[\u{1f1e6}-\u{1f1ff}]/u.test(char)).length % 2).toBe(0);
        const accent = cut(`${'x'.repeat(WATCH_ACCOUNT_LABEL_MAX - 2)}e\u0301 tail`);
        expect(accent.endsWith('e…')).toBe(false);
        expect(accent).not.toMatch(/\u0301/);
        for (const label of [family, flags, accent]) {
            expect([...label].length).toBeLessThanOrEqual(WATCH_ACCOUNT_LABEL_MAX);
            expect(label.endsWith('…')).toBe(true);
        }
    });

    it('sends at most twenty accounts, and says so when some were left out', () => {
        const many = Array.from({ length: WATCH_MAX_ACCOUNTS + 3 }, (_, index) =>
            account(`${index}`)
        );
        const snapshot = createWatchSnapshot(privateBase(many));
        expect(snapshot.accounts).toHaveLength(WATCH_MAX_ACCOUNTS);
        expect(snapshot.accountsTruncated).toBe(true);
        expect(createWatchSnapshot(privateBase([account('a')]))).not.toHaveProperty(
            'accountsTruncated'
        );
    });

    it('keeps within its byte budget by leaving the last accounts out, never the sum', () => {
        const heavyIcon = {
            size: 64,
            shapes: Array.from({ length: 8 }, () => ({
                fill: '#4c4c4cff',
                polygons: Array.from({ length: 32 }, () =>
                    Array.from({ length: 96 }, (_, index) => 12.34 + index)
                ),
            })),
        };
        const snapshot = createWatchSnapshot({
            ...privateBase(
                Array.from({ length: WATCH_MAX_ACCOUNTS }, (_, index) =>
                    account(`${index}`, { icon: heavyIcon })
                )
            ),
            portfolioTao: 7,
            pricesObservedAt: NOW - 1_000,
            walletObservedAt: NOW - 1_000,
        });
        expect(JSON.stringify(snapshot).length).toBeLessThanOrEqual(WATCH_SNAPSHOT_MAX_JSON_LENGTH);
        expect(snapshot.accountsTruncated).toBe(true);
        expect(snapshot.portfolioTao?.value).toBe(7);
    });

    it('fits twenty accounts drawn as their identicons really are, with the longest names', () => {
        const snapshot = createWatchSnapshot(
            privateBase(
                Array.from({ length: WATCH_MAX_ACCOUNTS }, (_, index) => {
                    const address = encodeAddress(new Uint8Array(32).fill(index + 1), 42);
                    return account(`${index}`, {
                        icon: identiconGeometry(identiconHash(address), 64),
                        label: 'x'.repeat(WATCH_ACCOUNT_LABEL_MAX),
                        freeBalanceUsd: 1_234_567.89,
                        stakedValueTao: 12_345.6789,
                        portfolioTao: 23_456.789,
                        pricesObservedAt: NOW - 1_000,
                    });
                })
            )
        );
        expect(snapshot.accounts).toHaveLength(WATCH_MAX_ACCOUNTS);
        expect(snapshot).not.toHaveProperty('accountsTruncated');
    });

    it('leaves out a figure read after the snapshot, instead of failing the whole snapshot', () => {
        const snapshot = createWatchSnapshot({
            ...privateBase([account('a', { walletObservedAt: NOW + 5_000 }), account('b')]),
            taoPriceUsd: 400,
            taoPriceChange24hPercent: 1,
            taoPriceObservedAt: NOW + 5_000,
        });
        expect(snapshot.accounts?.map(item => item.id)).toEqual(['a', 'b']);
        expect(snapshot.accounts?.[0]).not.toHaveProperty('freeBalanceTao');
        expect(snapshot).not.toHaveProperty('taoPriceUsd');
    });

    it('rejects an account the watch could not draw or name', () => {
        const sent = createWatchSnapshot(privateBase([account('a')]));
        const [first] = sent.accounts!;
        for (const broken of [
            { ...first, id: ' ' },
            { ...first, label: 'x'.repeat(WATCH_ACCOUNT_LABEL_MAX + 1) },
            { ...first, icon: { size: 0, shapes: [] } },
            { ...first, icon: { size: 64, shapes: [{ fill: 'red', polygons: [] }] } },
            { ...first, icon: { size: 64, shapes: [{ fill: '#000000', polygons: [[1, 2, 3]] }] } },
            {
                ...first,
                icon: { size: 64, shapes: [{ fill: '#000000', polygons: [[1, 2, 3, 4]] }] },
            },
            {
                ...first,
                icon: {
                    size: 64,
                    shapes: [{ fill: '#000000', polygons: [Array.from({ length: 98 }, () => 1)] }],
                },
            },
            { ...first, unexpected: true },
        ]) {
            expect(() => decodeWatchSnapshot({ ...sent, accounts: [broken] })).toThrow();
        }
        expect(() => decodeWatchSnapshot({ ...sent, accountsTruncated: false })).toThrow();
    });
});
