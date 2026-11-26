import { resolveSpotPrices } from '../swap/spot-prices';
import { ONE } from '../swap/rational';
import {
    WatchSyncController,
    assertWatchPrivacyClearAccepted,
    createWatchSnapshotObservation,
    isWatchPrivateDataEligible,
    publicWatchObservation,
    watchPublishDelay,
    watchPublishShape,
    WATCH_PRIVATE_PUBLISH_MIN_MS,
    WATCH_PUBLISH_SETTLE_MS,
    watchSyncIdentityFromNativeStatus,
    shouldClearWatchOnEligibilityTransition,
    shouldPublishWatchObservation,
    type WatchSyncIdentity,
} from '../watch-sync';
import { accountRow, portfolioTotal } from '../accounts-overview';
import type { StakeInfo } from '../subtensor-ws-client';
import type { WatchConnectivityStatus } from '../watch-connectivity';

describe('watch privacy clear result', () => {
    it.each(['staleRejected', 'invalidSnapshot', 'transferFailure'] as const)(
        'rejects a native %s result',
        state => {
            expect(() => assertWatchPrivacyClearAccepted({ state, updatedAt: Date.now() })).toThrow(
                `Apple Watch privacy clear failed: ${state}`
            );
        }
    );

    it.each([
        'unavailable',
        'notPaired',
        'notInstalled',
        'activating',
        'queued',
        'sent',
        'current',
        'coalesced',
    ] as const)('accepts a non-failure %s result', state => {
        expect(() =>
            assertWatchPrivacyClearAccepted({ state, updatedAt: Date.now() })
        ).not.toThrow();
    });
});

describe('watch private eligibility', () => {
    const eligible = { isFinneyNetwork: true, isWalletHydrated: true, hasAccounts: true };

    it('lets the portfolio reach the watch on Finney once the wallet is loaded', () => {
        expect(isWatchPrivateDataEligible(eligible)).toBe(true);
        expect(isWatchPrivateDataEligible({ ...eligible, isWalletHydrated: false })).toBe(false);
        expect(isWatchPrivateDataEligible({ ...eligible, hasAccounts: false })).toBe(false);
    });

    it('never exposes private portfolio data outside Finney', () => {
        expect(isWatchPrivateDataEligible({ ...eligible, isFinneyNetwork: false })).toBe(false);
    });

    it('does not turn on a WalletConnect connection: balances are public chain data', () => {
        // Nothing about the active account's connection is even asked.
        expect(Object.keys(eligible).sort()).toEqual([
            'hasAccounts',
            'isFinneyNetwork',
            'isWalletHydrated',
        ]);
    });
});

describe('WatchSyncProvider publication policy', () => {
    it('waits for preference, wallet and saved-currency hydration', () => {
        expect(
            shouldPublishWatchObservation({
                isPreferenceHydrated: true,
                isWalletHydrated: true,
                isFiatHydrated: true,
            })
        ).toBe(true);
        expect(
            shouldPublishWatchObservation({
                isPreferenceHydrated: false,
                isWalletHydrated: true,
                isFiatHydrated: true,
            })
        ).toBe(false);
        expect(
            shouldPublishWatchObservation({
                isPreferenceHydrated: true,
                isWalletHydrated: false,
                isFiatHydrated: true,
            })
        ).toBe(false);
        // The USD fallback must never reach the watch as a EUR user's pair.
        expect(
            shouldPublishWatchObservation({
                isPreferenceHydrated: true,
                isWalletHydrated: true,
                isFiatHydrated: false,
            })
        ).toBe(false);
    });

    it('clears on eligible-to-ineligible only while private display is enabled', () => {
        expect(
            shouldClearWatchOnEligibilityTransition({
                isPreferenceHydrated: true,
                showPortfolio: true,
                wasEligible: true,
                isEligible: false,
            })
        ).toBe(true);
        expect(
            shouldClearWatchOnEligibilityTransition({
                isPreferenceHydrated: true,
                showPortfolio: false,
                wasEligible: true,
                isEligible: false,
            })
        ).toBe(false);
        expect(
            shouldClearWatchOnEligibilityTransition({
                isPreferenceHydrated: true,
                showPortfolio: true,
                wasEligible: false,
                isEligible: false,
            })
        ).toBe(false);
    });
});

describe('watch snapshot observations', () => {
    const RAO = 1_000_000_000n;
    const spot = resolveSpotPrices({ '1': 0.5 }, null, false);
    const readyRow = (
        unstakedRao: bigint,
        stakes: { netuid: number; stakeRao: bigint }[],
        observedAt = 1_000
    ) =>
        accountRow({
            minStakeRao: null,
            snapshot: {
                stakeInfo: stakes.map(stake => ({ ...stake, hotkey: 'h' }) as StakeInfo),
                unstakedRao,
                basket: { redeemableRao: 0n, validators: 0 },
                observedAt,
            },
            failed: false,
            spot,
            chainPricesObservedAt: 950,
            screenerObservedAt: 900,
        });
    const accounts = [
        {
            id: 'a',
            label: 'Alice',
            address: '5A',
            row: readyRow(2n * RAO, [{ netuid: 1, stakeRao: 4n * RAO }]),
        },
        {
            id: 'b',
            label: 'Bob',
            address: '5B',
            row: readyRow(RAO, [{ netuid: 0, stakeRao: 3n * RAO }]),
        },
    ];
    const icon = { size: 64, shapes: [] };
    const base = {
        showPortfolio: true,
        privateDataEligible: true,
        accounts,
        total: portfolioTotal(accounts.map(account => account.row)),
        taoPriceObservation: { priceUsd: 400, change24hPercent: 1.5, observedAt: 800 },
        fiat: { code: 'usd', fx: ONE },
        iconOf: () => icon,
    };

    it('sends no fiat figure at all where the chosen currency has no rate — never dollars', () => {
        const observation = createWatchSnapshotObservation({
            ...base,
            fiat: { code: 'eur', fx: null },
        });
        expect(observation.fiatCode).toBe('eur');
        expect(observation.values.taoPriceUsd).toBeUndefined();
        expect(observation.values.portfolioUsd).toBeUndefined();
        expect(observation.values.freeBalanceUsd).toBeUndefined();
        // The TAO figures stand: they need no rate.
        expect(observation.values.portfolioTao).toBeDefined();
    });

    it('takes a switch of currency as news for the watch, not as figures that moved', () => {
        const usd = createWatchSnapshotObservation(base);
        const eur = createWatchSnapshotObservation({
            ...base,
            fiat: { code: 'eur', fx: ONE },
        });
        expect(watchPublishShape(eur)).not.toBe(watchPublishShape(usd));
    });

    it('sends the sum of every shown account and each account on its own', () => {
        const observation = createWatchSnapshotObservation(base);
        expect(observation.privacyMode).toBe('private');
        // Alice: 2 τ free + 4 α at 0.5 = 4 τ; Bob: 1 τ free + 3 τ on Root = 4 τ.
        expect(observation.values).toMatchObject({
            taoPriceUsd: 400,
            freeBalanceTao: 3,
            freeBalanceUsd: 1_200,
            stakedValueTao: 5,
            stakedValueUsd: 2_000,
            portfolioTao: 8,
            portfolioUsd: 3_200,
            walletObservedAt: 1_000,
            pricesObservedAt: 900,
        });
        expect(observation.values.accounts).toEqual([
            expect.objectContaining({
                id: 'a',
                label: 'Alice',
                icon,
                portfolioTao: 4,
                freeBalanceTao: 2,
            }),
            expect.objectContaining({
                id: 'b',
                label: 'Bob',
                icon,
                portfolioTao: 4,
                stakedValueTao: 3,
            }),
        ]);
    });

    it('names an account still being read or not read, with no figures and no partial sum', () => {
        for (const row of [{ kind: 'loading' as const }, { kind: 'failed' as const }]) {
            const withUnread = [...accounts, { id: 'c', label: 'Carol', address: '5C', row }];
            const observation = createWatchSnapshotObservation({
                ...base,
                accounts: withUnread,
                total: portfolioTotal(withUnread.map(account => account.row)),
            });
            expect(observation.privacyMode).toBe('private');
            expect(observation.values.portfolioTao).toBeUndefined();
            expect(observation.values.freeBalanceTao).toBeUndefined();
            expect(observation.values.accounts?.map(account => account.id)).toEqual([
                'a',
                'b',
                'c',
            ]);
            expect(observation.values.accounts?.[2]).toEqual({ id: 'c', label: 'Carol', icon });
            expect(observation.values.accounts?.[0].portfolioTao).toBe(4);
        }
    });

    it('lets an account leave the watch while another is still being read', () => {
        const [alice] = accounts;
        const rows = [
            alice,
            { id: 'c', label: 'Carol', address: '5C', row: { kind: 'loading' as const } },
        ];
        const before = createWatchSnapshotObservation(base);
        const after = createWatchSnapshotObservation({
            ...base,
            accounts: rows,
            total: portfolioTotal(rows.map(account => account.row)),
        });
        expect(after.values.accounts?.map(account => account.id)).toEqual(['a', 'c']);
        expect(
            watchPublishDelay({
                observation: after,
                lastPublishedShape: watchPublishShape(before),
                sinceLastPrivateMs: 1_000,
            })
        ).toBe(WATCH_PUBLISH_SETTLE_MS);
    });

    it('states every figure rounded down: TAO to four places, dollars to the cent', () => {
        const odd = [
            {
                id: 'a',
                label: 'A',
                address: '5A',
                row: readyRow(1_999_999_999n, [{ netuid: 1, stakeRao: 3n }]),
            },
        ];
        const observation = createWatchSnapshotObservation({
            ...base,
            accounts: odd,
            total: portfolioTotal(odd.map(account => account.row)),
            taoPriceObservation: { priceUsd: 1, change24hPercent: 0, observedAt: 800 },
        });
        expect(observation.values.freeBalanceTao).toBe(1.9999);
        expect(observation.values.freeBalanceUsd).toBe(1.99);
        // 3 rao of alpha at 0.5 τ is 1 rao: nothing at four places.
        expect(observation.values.stakedValueTao).toBe(0);
    });

    it('folds the price and the currency once, exactly, into the currency’s own minor unit', () => {
        // 151.23 yen to the dollar, 400.1 dollars to the τ; the yen has no minor unit.
        const fx = { n: 15_123n, d: 100n };
        const held = [{ id: 'a', label: 'A', address: '5A', row: readyRow(5n * RAO - 1n, []) }];
        const observation = createWatchSnapshotObservation({
            ...base,
            accounts: held,
            total: portfolioTotal(held.map(account => account.row)),
            fiat: { code: 'jpy', fx },
            taoPriceObservation: { priceUsd: 400.1, change24hPercent: 0, observedAt: 800 },
        });
        // The exact worth, rounded down to the yen: 302,535.61… yen is 302,535.
        const yen = ((5n * RAO - 1n) * 4_001n * fx.n) / (10n * fx.d * RAO);
        expect(yen).toBe(302_535n);
        expect(observation.values.freeBalanceUsd).toBe(Number(yen));
        expect(observation.values.portfolioUsd).toBe(Number(yen));
        expect(observation.values.accounts?.[0]).toMatchObject({ freeBalanceUsd: Number(yen) });
    });

    it('sends nothing new for a newer price read alone', () => {
        const at = (chainPricesObservedAt: number) => {
            const rows = [
                {
                    id: 'a',
                    label: 'A',
                    address: '5A',
                    row: accountRow({
                        minStakeRao: null,
                        snapshot: {
                            stakeInfo: [{ netuid: 1, hotkey: 'h', stakeRao: RAO } as StakeInfo],
                            unstakedRao: 0n,
                            basket: { redeemableRao: 0n, validators: 0 },
                            observedAt: 800,
                        },
                        failed: false,
                        spot: resolveSpotPrices({}, { '1': 500_000_000n }, true),
                        chainPricesObservedAt,
                        screenerObservedAt: 900,
                    }),
                },
            ];
            return createWatchSnapshotObservation({
                ...base,
                accounts: rows,
                total: portfolioTotal(rows.map(row => row.row)),
            });
        };
        expect(JSON.stringify(at(900))).toBe(JSON.stringify(at(960)));
    });

    it('sends the price alone when the portfolio is off or not allowed', () => {
        for (const override of [{ showPortfolio: false }, { privateDataEligible: false }]) {
            const observation = createWatchSnapshotObservation({ ...base, ...override });
            expect(observation.privacyMode).toBe('publicOnly');
            expect(Object.keys(observation.values)).toEqual([
                'taoPriceUsd',
                'taoPriceChange24hPercent',
                'taoPriceObservedAt',
            ]);
        }
        expect(publicWatchObservation(null, { code: 'usd', fx: ONE })).toEqual({
            privacyMode: 'publicOnly',
            fiatCode: 'usd',
            values: {},
        });
    });
});

describe('when a watch snapshot goes', () => {
    const account = (
        label: string,
        figures: { freeBalanceTao?: number } = { freeBalanceTao: 1 }
    ) => ({
        id: label,
        label,
        icon: null,
        ...figures,
    });
    const observation = (
        accounts: ReturnType<typeof account>[],
        privacyMode: 'private' | 'publicOnly' = 'private'
    ) => ({ privacyMode, fiatCode: 'usd', values: { accounts } });
    const shape = (accounts: ReturnType<typeof account>[]) =>
        watchPublishShape(observation(accounts));

    it('holds figures that only moved until a minute has passed', () => {
        const moved = observation([account('A', { freeBalanceTao: 2 }), account('B')]);
        const last = shape([account('A'), account('B')]);
        expect(
            watchPublishDelay({
                observation: moved,
                lastPublishedShape: last,
                sinceLastPrivateMs: 10_000,
            })
        ).toBe(WATCH_PRIVATE_PUBLISH_MIN_MS - 10_000);
        expect(
            watchPublishDelay({
                observation: moved,
                lastPublishedShape: last,
                sinceLastPrivateMs: 120_000,
            })
        ).toBe(WATCH_PUBLISH_SETTLE_MS);
    });

    it('sends at once what changes the watch: an account shown, hidden, removed or renamed', () => {
        const last = shape([account('A'), account('B')]);
        for (const now of [
            [account('A')],
            [account('A'), account('Bee')],
            [account('A'), account('B'), account('C')],
        ]) {
            expect(
                watchPublishDelay({
                    observation: observation(now),
                    lastPublishedShape: last,
                    sinceLastPrivateMs: 1_000,
                })
            ).toBe(WATCH_PUBLISH_SETTLE_MS);
        }
    });

    it('sends figures at once where there were none', () => {
        expect(
            watchPublishDelay({
                observation: observation([account('A'), account('B')]),
                lastPublishedShape: shape([account('A'), account('B', {})]),
                sinceLastPrivateMs: 1_000,
            })
        ).toBe(WATCH_PUBLISH_SETTLE_MS);
    });

    it('sends the portfolio at once when it turns on after the price alone, or after a clear', () => {
        for (const last of [watchPublishShape(observation([], 'publicOnly')), null]) {
            expect(
                watchPublishDelay({
                    observation: observation([account('A')]),
                    lastPublishedShape: last,
                    sinceLastPrivateMs: 10_000,
                })
            ).toBe(WATCH_PUBLISH_SETTLE_MS);
        }
    });

    it('never holds back the price alone', () => {
        const priceAlone = observation([], 'publicOnly');
        expect(
            watchPublishDelay({
                observation: priceAlone,
                lastPublishedShape: watchPublishShape(priceAlone),
                sinceLastPrivateMs: 0,
            })
        ).toBe(WATCH_PUBLISH_SETTLE_MS);
    });
});

describe('WatchSyncController', () => {
    const observation = {
        privacyMode: 'publicOnly' as const,
        fiatCode: 'usd',
        values: { taoPriceUsd: 400, taoPriceChange24hPercent: 1, taoPriceObservedAt: 900 },
    };

    it('serializes revisions, persists identity, and coalesces exact state', async () => {
        let identity: WatchSyncIdentity | null = null;
        const revisions: number[] = [];
        const controller = new WatchSyncController({
            identityRepository: {
                load: async () => identity,
                save: async value => {
                    identity = value;
                },
            },
            createPublisherId: () => 'install-a',
            now: () => 1_000,
            publish: async snapshot => {
                revisions.push(snapshot.revision);
                return { state: 'sent', updatedAt: 1_000 };
            },
        });
        const first = controller.publish(observation);
        const coalesced = await controller.publish(observation);
        const forced = controller.publish(observation, { force: true });
        expect((await first).state).toBe('sent');
        expect(coalesced.state).toBe('coalesced');
        expect((await forced).state).toBe('sent');
        expect(revisions).toEqual([1, 2]);
        expect(identity).toEqual({ publisherId: 'install-a', revision: 2 });
    });

    it('isolates failures and keeps the publication queue usable', async () => {
        let identity: WatchSyncIdentity | null = null;
        let attempts = 0;
        const statuses: WatchConnectivityStatus[] = [];
        const controller = new WatchSyncController({
            identityRepository: {
                load: async () => identity,
                save: async value => {
                    identity = value;
                },
            },
            createPublisherId: () => 'install-a',
            now: () => 1_000 + attempts,
            onStatus: status => statuses.push(status),
            publish: async () => {
                attempts += 1;
                if (attempts === 1) throw new Error('native failed');
                return { state: 'sent', updatedAt: 1_002 };
            },
        });
        expect((await controller.publish(observation)).state).toBe('transferFailure');
        expect((await controller.publish(observation, { force: true })).state).toBe('sent');
        expect(statuses.map(status => status.state)).toEqual(['transferFailure', 'sent']);
    });

    it('still publishes a privacy update when durable identity storage is unavailable', async () => {
        let memoryIdentity: WatchSyncIdentity | null = null;
        const published: number[] = [];
        const persistenceErrors: unknown[] = [];
        const controller = new WatchSyncController({
            identityRepository: {
                load: async () => memoryIdentity,
                save: async value => {
                    memoryIdentity = value;
                    throw new Error('disk unavailable');
                },
            },
            createPublisherId: () => 'install-a',
            now: () => 1_000,
            onPersistenceError: error => persistenceErrors.push(error),
            publish: async snapshot => {
                published.push(snapshot.revision);
                return { state: 'sent', updatedAt: 1_000 };
            },
        });
        expect((await controller.publish(observation)).state).toBe('sent');
        expect(published).toEqual([1]);
        expect(persistenceErrors).toHaveLength(1);
    });

    it('does not coalesce a retry after native rejects a stale revision', async () => {
        let identity: WatchSyncIdentity | null = null;
        const states: WatchConnectivityStatus['state'][] = ['staleRejected', 'sent'];
        let attempts = 0;
        const controller = new WatchSyncController({
            identityRepository: {
                load: async () => identity,
                save: async value => {
                    identity = value;
                },
            },
            createPublisherId: () => 'install-a',
            now: () => 1_000,
            publish: async () => ({ state: states[attempts++], updatedAt: 1_000 }),
        });
        expect((await controller.publish(observation)).state).toBe('staleRejected');
        expect((await controller.publish(observation)).state).toBe('sent');
        expect(attempts).toBe(2);
    });
});

describe('native identity recovery', () => {
    it('recovers the authoritative publisher revision after JS storage loss', () => {
        expect(
            watchSyncIdentityFromNativeStatus({
                state: 'current',
                updatedAt: 1,
                latestPublisherId: 'install-a',
                latestRevision: 42,
            })
        ).toEqual({ publisherId: 'install-a', revision: 42 });
    });

    it('rejects incomplete or malformed native identity fields', () => {
        expect(
            watchSyncIdentityFromNativeStatus({
                state: 'current',
                updatedAt: 1,
                latestPublisherId: 'install-a',
            })
        ).toBeNull();
        expect(
            watchSyncIdentityFromNativeStatus({
                state: 'current',
                updatedAt: 1,
                latestPublisherId: '',
                latestRevision: 2,
            })
        ).toBeNull();
    });
});
