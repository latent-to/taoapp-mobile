import {
    DEFAULT_PROTECTED_MEV_MODE,
    applyRelayFunding,
    describeMevMode,
    getMevModeSupport,
    resolveMevMode,
    resolvePreferredMevMode,
    resolveRouteMevMode,
    type MevModeSupport,
    type RelayAccountState,
    type RelayFunding,
} from '../swap/mev-mode';
import {
    DEFAULT_SWAP_MEV_PREFERENCE,
    parseStoredMevPreference,
    resolveStoredMevPreference,
} from '../swap/preferences';

const BASE = {
    shieldPallet: true,
    hasRelay: true,
    personalRelayAddress: 'relay',
    signerAddress: 'trader',
};

describe('MEV mode support', () => {
    it('offers nothing at all without the pallet', () => {
        // Every protected mode ends in the same `submit_encrypted` extrinsic — the relay
        // submits it too — so a runtime without the pallet cannot do any of them.
        expect(getMevModeSupport({ ...BASE, shieldPallet: false })).toEqual({
            external: false,
            direct: false,
            personal: false,
        });
    });

    it('offers the relay only where the network describes one', () => {
        expect(getMevModeSupport({ ...BASE, hasRelay: false })).toMatchObject({
            external: false,
            direct: true,
        });
    });

    it('always offers the direct shield where the pallet exists', () => {
        // Not gated on how fast the signer is. Being too slow to catch the block a key
        // opens costs nothing — the wrapper is not sent — so it is a retry, not a
        // reason to withhold the mode.
        expect(
            getMevModeSupport({
                shieldPallet: true,
                hasRelay: false,
                personalRelayAddress: null,
                signerAddress: null,
            }).direct
        ).toBe(true);
    });

    it('refuses a relay account that is the trading account', () => {
        // Both extrinsics would draw on one nonce and the second would be a replay.
        expect(getMevModeSupport({ ...BASE, personalRelayAddress: 'trader' }).personal).toBe(false);
        expect(getMevModeSupport({ ...BASE, personalRelayAddress: null }).personal).toBe(false);
        expect(getMevModeSupport(BASE).personal).toBe(true);
    });
});

describe('resolving the mode that will execute', () => {
    it.each([
        ['direct', true, true, null, 'external'],
        ['personal', true, true, null, 'external'],
        ['personal', true, true, 'relay', 'personal'],
        ['external', false, true, null, 'off'],
        ['direct', true, false, 'relay', 'off'],
    ] as const)(
        'resolves Ledger %s with pallet=%s and relay=%s to a supported mode',
        (preferred, shieldPallet, hasRelay, personalRelayAddress, expected) => {
            const support = getMevModeSupport({
                signingProfile: 'ledger',
                shieldPallet,
                hasRelay,
                personalRelayAddress,
                signerAddress: 'trader',
            });
            expect(support.direct).toBe(false);
            expect(resolveMevMode(preferred, support)).toBe(expected);
        }
    );

    const support = (overrides: Partial<MevModeSupport> = {}): MevModeSupport => ({
        external: true,
        direct: true,
        personal: true,
        ...overrides,
    });

    it('keeps the preference when this network can honour it', () => {
        expect(resolveMevMode('external', support())).toBe('external');
        expect(resolveMevMode('personal', support())).toBe('personal');
    });

    it('falls back to the direct shield, which needs nothing but the chain', () => {
        expect(resolveMevMode('external', support({ external: false }))).toBe('direct');
        expect(resolveMevMode('personal', support({ personal: false }))).toBe('direct');
    });

    it('reports off rather than pretending, when nothing is possible', () => {
        expect(
            resolveMevMode('external', { external: false, direct: false, personal: false })
        ).toBe('off');
    });

    it('defaults to the relay, so nobody starts paying twice without choosing to', () => {
        expect(DEFAULT_PROTECTED_MEV_MODE).toBe('external');
    });

    it('names every mode distinctly, including off', () => {
        const labels = (['off', 'external', 'direct', 'personal'] as const).map(describeMevMode);
        expect(new Set(labels).size).toBe(4);
        expect(describeMevMode('off')).toBe('Off');
    });
});

describe('the stored MEV preference', () => {
    it('keeps a well-formed preference', () => {
        expect(
            parseStoredMevPreference({
                enabled: false,
                mode: 'personal',
                personalRelayWalletId: 'w1',
            })
        ).toEqual({ enabled: false, mode: 'personal', personalRelayWalletId: 'w1' });
    });

    it('reads a record written before the shield could be turned off as on', () => {
        // Those were all written while it was on; defaulting to off would silently drop
        // protection from every existing user.
        expect(parseStoredMevPreference({ mode: 'external', personalRelayWalletId: null })).toEqual(
            {
                enabled: true,
                mode: 'external',
                personalRelayWalletId: null,
            }
        );
    });

    it.each([
        ['nothing stored', undefined],
        ['a bare string from some older build', 'external'],
        ['a mode that no longer exists', { mode: 'relay' }],
        ['the off state, which is per-trade and never stored', { mode: 'off' }],
    ])('falls back to the default for %s', (_label, raw) => {
        expect(parseStoredMevPreference(raw)).toBeNull();
        expect(resolveStoredMevPreference(raw)).toEqual(DEFAULT_SWAP_MEV_PREFERENCE);
    });

    it('drops a relay account id that is not a usable string', () => {
        expect(parseStoredMevPreference({ mode: 'direct', personalRelayWalletId: 7 })).toEqual({
            enabled: true,
            mode: 'direct',
            personalRelayWalletId: null,
        });
    });
});

describe('the mode a route actually executes in', () => {
    it('keeps the chosen mode where the trade meets a pool', () => {
        expect(resolveRouteMevMode('external', true)).toBe('external');
        expect(resolveRouteMevMode('direct', true)).toBe('direct');
        expect(resolveRouteMevMode('personal', true)).toBe('personal');
        expect(resolveRouteMevMode('off', true)).toBe('off');
    });

    it('drops the shield where there is no price to move', () => {
        // Root has no AMM pool, so a wrapper buys nothing. The fee, MAX, the CTA and the
        // signed call all read this, or a Root stake gets priced for protection it never
        // carries and is refused as unaffordable.
        expect(resolveRouteMevMode('external', false)).toBe('off');
        expect(resolveRouteMevMode('direct', false)).toBe('off');
        expect(resolveRouteMevMode('personal', false)).toBe('off');
    });
});

describe('the mode a level makes of the preference', () => {
    const everywhere: MevModeSupport = { external: true, direct: true, personal: true };
    const noRelay: MevModeSupport = { external: false, direct: true, personal: true };
    const preferred = (
        level: 'lite' | 'pro',
        relayAccount: RelayAccountState,
        support: MevModeSupport = everywhere
    ) =>
        resolvePreferredMevMode({
            level,
            enabled: true,
            preferred: 'personal',
            // A relay account that is gone or is the trader cannot be personal.
            support: relayAccount === 'usable' ? support : { ...support, personal: false },
            relayAccount,
        });

    it('is off when the shield is', () => {
        expect(
            resolvePreferredMevMode({
                level: 'lite',
                enabled: false,
                preferred: 'personal',
                support: everywhere,
                relayAccount: 'usable',
            })
        ).toBe('off');
    });

    it('uses a usable relay account at both levels', () => {
        expect(preferred('lite', 'usable')).toBe('personal');
        expect(preferred('pro', 'usable')).toBe('personal');
    });

    it('sends Simple through the TAOApp relay when the chosen account is gone', () => {
        expect(preferred('lite', 'removed')).toBe('external');
    });

    it('keeps Advanced on today’s rule — direct — when the chosen account is gone', () => {
        expect(preferred('pro', 'removed')).toBe('direct');
    });

    it('falls back as before where the network runs no relay', () => {
        expect(preferred('lite', 'removed', noRelay)).toBe('direct');
    });

    it('treats the trading account as its own relay: direct, at both levels', () => {
        expect(preferred('lite', 'self')).toBe('direct');
        expect(preferred('pro', 'self')).toBe('direct');
    });

    it('leaves every other preference to the network’s resolution', () => {
        expect(
            resolvePreferredMevMode({
                level: 'lite',
                enabled: true,
                preferred: 'external',
                support: noRelay,
                relayAccount: 'removed',
            })
        ).toBe('direct');
    });
});

describe('a personal relay paying for this trade', () => {
    const support: MevModeSupport = { external: true, direct: true, personal: true };
    const known = (balanceRao: bigint, wrapperFeeRao: bigint): RelayFunding => ({
        status: 'known',
        balanceRao,
        wrapperFeeRao,
    });
    const apply = (level: 'lite' | 'pro', funding: RelayFunding, overrides = {}) =>
        applyRelayFunding({ level, mode: 'personal', support, funding, ...overrides });

    it('goes ahead when the relay can pay', () => {
        expect(apply('lite', known(10n, 5n))).toEqual({ mode: 'personal', gate: 'none' });
        expect(apply('pro', known(5n, 5n))).toEqual({ mode: 'personal', gate: 'none' });
    });

    it('sends a Simple trade through the TAOApp relay when the relay is short', () => {
        expect(apply('lite', known(4n, 5n))).toEqual({ mode: 'external', gate: 'none' });
    });

    it('stops an Advanced trade when the relay is short', () => {
        expect(apply('pro', known(4n, 5n))).toEqual({ mode: 'personal', gate: 'relay_unfunded' });
    });

    it('stops Simple too when there is no TAOApp relay to fall back on', () => {
        expect(apply('lite', known(4n, 5n), { support: { ...support, external: false } })).toEqual({
            mode: 'personal',
            gate: 'relay_unfunded',
        });
    });

    it('stops both levels, with nothing guessed, while the balance is unknown', () => {
        expect(apply('lite', { status: 'unknown' })).toEqual({
            mode: 'personal',
            gate: 'relay_balance_unknown',
        });
        expect(apply('pro', { status: 'unknown' })).toEqual({
            mode: 'personal',
            gate: 'relay_balance_unknown',
        });
    });

    it('waits while the relay is being checked', () => {
        expect(apply('lite', { status: 'checking' })).toEqual({
            mode: 'personal',
            gate: 'relay_checking',
        });
    });

    it('has nothing to say about a trade no personal relay carries', () => {
        expect(
            applyRelayFunding({
                level: 'lite',
                mode: 'external',
                support,
                funding: { status: 'unknown' },
            })
        ).toEqual({ mode: 'external', gate: 'none' });
        expect(
            applyRelayFunding({
                level: 'pro',
                mode: 'off',
                support,
                funding: { status: 'checking' },
            })
        ).toEqual({ mode: 'off', gate: 'none' });
    });

    it('never touches the stored choice: its inputs come back unchanged', () => {
        const funding = Object.freeze(known(4n, 5n));
        const frozenSupport = Object.freeze({ ...support });
        expect(() =>
            applyRelayFunding({ level: 'lite', mode: 'personal', support: frozenSupport, funding })
        ).not.toThrow();
        expect(funding).toEqual(known(4n, 5n));
    });
});

describe('a fallback is never saved', () => {
    // The relay's funding is decided per trade: whatever it finds, nothing that keeps a choice
    // is reached. The hook that reads the funding is held to the same in relay-funding.test.ts.
    const mockStorage = { storeData: jest.fn(), removeData: jest.fn() };
    const mockAsyncStorage = { setItem: jest.fn(), removeItem: jest.fn(), getItem: jest.fn() };
    beforeEach(() => {
        jest.resetModules();
        mockStorage.storeData.mockReset();
        mockStorage.removeData.mockReset();
        mockAsyncStorage.setItem.mockReset();
        mockAsyncStorage.removeItem.mockReset();
        jest.doMock('@/src/lib/storage', () => ({ ...mockStorage, getData: jest.fn() }));
        jest.doMock('@react-native-async-storage/async-storage', () => ({
            __esModule: true,
            default: mockAsyncStorage,
        }));
    });
    afterEach(() => {
        jest.dontMock('@/src/lib/storage');
        jest.dontMock('@react-native-async-storage/async-storage');
    });

    it('decides every fallback without writing anything', () => {
        const { applyRelayFunding: decide } =
            require('../swap/mev-mode') as typeof import('../swap/mev-mode');
        // Every mode, level, funding, and the relay offered or not: each decision there is.
        const supports = [
            { external: true, direct: true, personal: true },
            { external: false, direct: true, personal: true },
        ];
        const fundings = [
            { status: 'known', balanceRao: 1n, wrapperFeeRao: 5n },
            { status: 'known', balanceRao: 5n, wrapperFeeRao: 5n },
            { status: 'unknown' },
            { status: 'checking' },
        ] as RelayFunding[];
        const outcomes = (['off', 'external', 'direct', 'personal'] as const).flatMap(mode =>
            supports.flatMap(support =>
                fundings.flatMap(funding =>
                    (['lite', 'pro'] as const).map(level =>
                        decide({ level, mode, support, funding })
                    )
                )
            )
        );
        // The short relay in Simple does fall back, and elsewhere it gates, so both are reached.
        expect(outcomes).toContainEqual({ mode: 'external', gate: 'none' });
        expect(outcomes).toContainEqual({ mode: 'personal', gate: 'relay_unfunded' });
        expect(mockStorage.storeData).not.toHaveBeenCalled();
        expect(mockStorage.removeData).not.toHaveBeenCalled();
        expect(mockAsyncStorage.setItem).not.toHaveBeenCalled();
        expect(mockAsyncStorage.removeItem).not.toHaveBeenCalled();
    });
});
