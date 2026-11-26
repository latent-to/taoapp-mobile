import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    ADMISSION_MARGIN,
    basketPreviewSupported,
    BETA_BASKET_API_ID,
    BETA_ESCROW_ACCOUNT,
    buildClaimRootAllMethod,
    buildClaimRootWithHotkeyMethod,
    claimAllAdmission,
    claimFiguresChanged,
    claimRecheckStops,
    paysOut,
    claimRowState,
    CLAIM_PREVIEWS_RUNTIME_METHOD,
    decodeClaimPreviews,
    decodeClaimThreshold,
    decodeSubnetLimit,
    DEFAULT_CLAIM_THRESHOLD_RAO,
    DEFAULT_SUBNET_LIMIT,
    fetchBasketValue,
    fetchClaimCheck,
    fetchClaimPreviews,
    fetchRootClaimSnapshot,
    isClaimable,
    MAX_ROOT_CLAIM_HOTKEY_WORK,
    singleClaimAdmits,
    isRootClaimSnapshot,
    MAX_ROOT_CLAIM_WORK,
    rootClaimKeys,
    sumPreviews,
    ALL_CLAIM_SELECTION,
    claimAllPossible,
    defaultClaimSelection,
    claimRowSelected,
    NO_CLAIM_SELECTION,
    normalizeClaimSelection,
    resolveClaimSelection,
    SELECT_ONE_OR_ALL_LABEL,
    toggleClaimSelection,
    TOO_LARGE_ALONE_LABEL,
    TOO_LARGE_NOW_LABEL,
    tooHeavyRowLabel,
    CLAIM_WITH_ALL_LABEL,
    TOO_MANY_AT_ONCE_LABEL,
    NOTHING_TO_CLAIM_LABEL,
    type RootClaimChainReader,
} from '@/src/lib/root-claim';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

// Mainnet, block 9,198,467: `get_root_basket_claim_previews` for a coldkey staked to
// three root validators, verbatim. The same read pinned StakingHotkeys below.
const LIVE_COLDKEY = '5HbpcfjdTWLHjy1br331FzYzPkrM3w27K2fts8rT2zEd7vud';
const LIVE_PREVIEWS =
    '0x0c2402d2dd859f24ff5305ce12d54e02f3c2cafe6788af4b405bbe0d407695af3712c6b00000000000cada530000000000305528000000000060852b00000000007d0000000e0000006f0000000000000008000000bc0e6b701243978c1fe73d721c7b157943a713fca9f3c88cad7a9f7799bc6b26dde35300000000005f104c00000000003ac33c0000000000ec4c0f00000000007c0000001400000068000000000000001200000056a9aee6291bd03ab6d36d4d13e2bebae7cd403518066c72fba1b417d6ddd748cd2dd00c00000000d1d44e050000000078f43705000000004fe01600000000007d0000006b000000120000000000000007000000';
const LIVE_STAKING_HOTKEYS =
    '0x0c2402d2dd859f24ff5305ce12d54e02f3c2cafe6788af4b405bbe0d407695af37bc0e6b701243978c1fe73d721c7b157943a713fca9f3c88cad7a9f7799bc6b2656a9aee6291bd03ab6d36d4d13e2bebae7cd403518066c72fba1b417d6ddd748';
const HOTKEY_A = '5CsvRJXuR955WojnGMdok1hbhffZyB4N5ocrv82f3p5A2zVp';
const HOTKEY_B = '5GKH9FPPnWSUoeeTJp19wVtd84XqFW4pyK2ijV2GsFbhTrP1';
const HOTKEY_C = '5E2LP6EnZ54m3wS8s1yPvD5c3xo71kQroBw7aUVK32TKeZ5u';

describe('root-claim chain constants', () => {
    it('derives the basket escrow account the chain uses', () => {
        expect(encodeAddress(BETA_ESCROW_ACCOUNT, 42)).toBe(
            '5EYCAe5jLQhn6ofDSwHx3AZmsZPVFHnKpstqap4vqwDWtp7s'
        );
    });

    // Hex pinned from @polkadot/util-crypto and checked live: the AlphaV2 prefix lists
    // exactly the 125 rows the preview reports for this validator's fund.
    it('builds the escrow-row prefix for a validator fund', () => {
        expect(rootClaimKeys.escrowRowsPrefix('AlphaV2', decodeAddress(HOTKEY_C))).toBe(
            '0x658faa385070e074c85bf6b568cf0555421d8174603a6a6036511a7619b402f06c1664b37fae67165907bd92805ee93856a9aee6291bd03ab6d36d4d13e2bebae7cd403518066c72fba1b417d6ddd748d62c8f3a310bfa90f62f70e9c192ea536d6f646c73756274656e7372626574612f657363000000000000000000000000'
        );
    });

    it('builds the pending-deposit, staking-hotkeys and threshold keys', () => {
        expect(rootClaimKeys.pendingDepositsPrefix(decodeAddress(HOTKEY_C))).toBe(
            '0x658faa385070e074c85bf6b568cf05555439b7dffac006494258ea5ae29f4bbb6c1664b37fae67165907bd92805ee93856a9aee6291bd03ab6d36d4d13e2bebae7cd403518066c72fba1b417d6ddd748'
        );
        // Finney metadata's own prefix for this hotkey (`deferredBasketRates.keyPrefix`), spec 490.
        expect(
            rootClaimKeys.deferredRatesPrefix(
                decodeAddress('5DXdHixxtCvoa6GHKs2Jgrdzc61882Ftx1zN2sYFQuwgL1S1')
            )
        ).toBe(
            '0x658faa385070e074c85bf6b568cf055577bb8f56e5bf58e4580bfd9eeda4216dcc822126219e7a8d4401938bfb00f72540c47b6a294686fe9612b5d78dd369f4c77fa3bbf96a4286ede97410ba2e3209'
        );
        expect(rootClaimKeys.stakingHotkeys(decodeAddress(ALICE))).toBe(
            '0x658faa385070e074c85bf6b568cf0555b7d32a0408ab25b30dac6ec2cb66fe1fde1e86a9a8c739864cf3cc5ec2bea59fd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'
        );
        expect(rootClaimKeys.rootClaimableThreshold()).toBe(
            '0x658faa385070e074c85bf6b568cf05556dfcfe38e0eeb35f310e64b53a42876b71d0aacb690b61280d0c97c6b6a666640000'
        );
    });

    // Checked live: this key reads 128 on Finney and 1024 on testnet (spec 486).
    it('builds the subnet-limit and swap-credit keys', () => {
        expect(rootClaimKeys.subnetLimit()).toBe(
            '0x658faa385070e074c85bf6b568cf0555a336e39c4086c4d5f43b7e6dff8a04f6'
        );
        expect(rootClaimKeys.swapCreditsPrefix(decodeAddress(ALICE))).toBe(
            '0x658faa385070e074c85bf6b568cf0555e0c1a47a782f2f1e38eca26eb3ef33f6de1e86a9a8c739864cf3cc5ec2bea59fd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'
        );
    });

    it('keeps the single-claim budget at the chain’s own floor of SubnetLimit + 2', () => {
        expect(MAX_ROOT_CLAIM_HOTKEY_WORK).toBe(130);
        expect(MAX_ROOT_CLAIM_HOTKEY_WORK).toBeGreaterThanOrEqual(DEFAULT_SUBNET_LIMIT + 2);
    });
});

describe('decodeSubnetLimit', () => {
    it('reads a little-endian u16, and the default while unset', () => {
        expect(decodeSubnetLimit(null)).toBe(DEFAULT_SUBNET_LIMIT);
        expect(decodeSubnetLimit('0x8000')).toBe(128);
        expect(decodeSubnetLimit('0x0004')).toBe(1024);
    });

    it('refuses bytes of another shape', () => {
        expect(() => decodeSubnetLimit('0x80')).toThrow(/subnet limit/);
        expect(() => decodeSubnetLimit('0x800000')).toThrow(/subnet limit/);
    });
});

describe('decodeClaimPreviews', () => {
    it('decodes the live preview field by field', () => {
        expect(decodeClaimPreviews(LIVE_PREVIEWS)).toEqual([
            {
                hotkey: HOTKEY_A,
                accruedRao: '5495498',
                redeemableRao: '2643248',
                forfeitedRao: '2852192',
                rows: 125,
                dustRows: 111,
            },
            {
                hotkey: HOTKEY_B,
                accruedRao: '4984927',
                redeemableRao: '3982138',
                forfeitedRao: '1002732',
                rows: 124,
                dustRows: 104,
            },
            {
                hotkey: HOTKEY_C,
                accruedRao: '89052369',
                redeemableRao: '87553144',
                forfeitedRao: '1499215',
                rows: 125,
                dustRows: 18,
            },
        ]);
    });

    it('reads an empty list', () => {
        expect(decodeClaimPreviews('0x00')).toEqual([]);
    });

    it('refuses bytes that do not fit the layout', () => {
        expect(() => decodeClaimPreviews(`${LIVE_PREVIEWS}00`)).toThrow(/layout/);
        expect(() => decodeClaimPreviews(LIVE_PREVIEWS.slice(0, -2))).toThrow(/layout/);
    });
});

describe('decodeClaimThreshold', () => {
    it('falls back to the default when the value is unset', () => {
        expect(decodeClaimThreshold(null)).toBe(DEFAULT_CLAIM_THRESHOLD_RAO);
    });

    const i96f32 = (bits: bigint) => {
        let hex = '0x';
        for (let i = 0; i < 16; i++)
            hex += ((bits >> BigInt(8 * i)) & 0xffn).toString(16).padStart(2, '0');
        return hex;
    };

    it('rounds a fractional threshold up, as a threshold is', () => {
        // 750,000.5 rao: 750,000 << 32 plus half of 2^32. A payout of 750,000 rao is below
        // it on chain, so it must be below the rounded figure too.
        expect(decodeClaimThreshold(i96f32((750_000n << 32n) + (1n << 31n)))).toBe(750_001n);
    });

    it('keeps a whole threshold as it is', () => {
        expect(decodeClaimThreshold(i96f32(750_000n << 32n))).toBe(750_000n);
    });
});

describe('basketPreviewSupported', () => {
    it('needs BetaBasketRuntimeApi at version 5', () => {
        expect(basketPreviewSupported([[BETA_BASKET_API_ID, 5]])).toBe(true);
        expect(basketPreviewSupported([[BETA_BASKET_API_ID, 6]])).toBe(true);
        expect(basketPreviewSupported([[BETA_BASKET_API_ID, 4]])).toBe(false);
        expect(basketPreviewSupported([['0xdf6acb689907609b', 5]])).toBe(false);
    });
});

describe('claim calls', () => {
    it('builds the single-validator claim', () => {
        const method = buildClaimRootWithHotkeyMethod(ALICE);
        expect(method).toEqual({
            moduleName: 'SubtensorModule',
            callName: 'claim_root_with_hotkey',
            args: { hotkey: u8aToHex(decodeAddress(ALICE)) },
        });
    });

    it('builds the coldkey-wide claim with the ignored subnet set left empty', () => {
        expect(buildClaimRootAllMethod()).toEqual({
            moduleName: 'SubtensorModule',
            callName: 'claim_root',
            args: { subnets: [] },
        });
    });
});

describe('claimRowState', () => {
    const at = (rao: bigint) => ({ redeemableRao: rao.toString() });
    const FEE = 8_251_374n;

    it('refuses only what the chain would turn into a charged no-op', () => {
        expect(claimRowState(at(0n), FEE, 0n)).toBe('below-threshold');
        expect(claimRowState(at(499_999n), FEE, 500_000n)).toBe('below-threshold');
        expect(claimRowState(at(500_000n), FEE, 500_000n)).toBe('claimable-fee-warning');
    });

    it('refuses a fund too large for one claim to walk', () => {
        // Under Finney's limit a full fund — 128 subnets and the root slot — is claimable.
        const fits = { rows: 129, legacyRows: 0, pending: 0 };
        const tooLarge = { rows: 130, legacyRows: 0, pending: 0 };
        expect(claimRowState(at(FEE * 10n), FEE, 500_000n, fits)).toBe('claimable');
        expect(claimRowState(at(FEE * 10n), FEE, 500_000n, tooLarge)).toBe('too-heavy');
        // Below the minimum is still the first reason given.
        expect(claimRowState(at(1n), FEE, 500_000n, tooLarge)).toBe('below-threshold');
        expect(isClaimable('too-heavy')).toBe(false);
        expect(isClaimable('claimable-fee-warning')).toBe(true);
    });

    it('warns, without blocking, while the fee ceiling covers the payout', () => {
        expect(claimRowState(at(FEE), FEE, 500_000n)).toBe('claimable-fee-warning');
        expect(claimRowState(at(FEE + 1n), FEE, 500_000n)).toBe('claimable');
        expect(claimRowState(at(FEE), null, 500_000n)).toBe('claimable');
    });
});

describe('tooHeavyRowLabel', () => {
    it('says how the row is claimed while all fit one claim, and that it cannot be otherwise', () => {
        expect(tooHeavyRowLabel(true)).toBe(CLAIM_WITH_ALL_LABEL);
        expect(tooHeavyRowLabel(false)).toBe(TOO_LARGE_NOW_LABEL);
    });
});

describe('singleClaimAdmits', () => {
    const fund = (rows: number, pending = 0, legacyRows = 0) => ({ rows, legacyRows, pending });
    const FINNEY = 128;
    const TESTNET = 1024;

    it('admits every fund Finney’s subnet limit allows, as the chain promises', () => {
        // The live funds of 127 and 128 rows, and the largest a fund can grow to: 128
        // subnets and the root slot. None can outgrow the budget before the claim lands.
        expect(singleClaimAdmits(fund(127), FINNEY)).toBe(true);
        expect(singleClaimAdmits(fund(128, 9), FINNEY)).toBe(true);
        expect(singleClaimAdmits(fund(129), FINNEY)).toBe(true);
        expect(singleClaimAdmits(fund(130), FINNEY)).toBe(false);
    });

    it('counts retired rows on top of what the fund can still grow to', () => {
        // One legacy row: the fund can reach 1 + 129 = 130 rows, one past the budget.
        expect(singleClaimAdmits(fund(129, 0, 1), FINNEY)).toBe(false);
        expect(singleClaimAdmits(fund(127, 0, 1), FINNEY)).toBe(true);
    });

    it('leaves room for the rows a fund may gain where subnets outnumber the budget', () => {
        // Testnet: each queued deposit may open a row, and a validator's trade one more.
        expect(singleClaimAdmits(fund(128), TESTNET)).toBe(true);
        expect(singleClaimAdmits(fund(128, 1), TESTNET)).toBe(false);
        expect(singleClaimAdmits(fund(129), TESTNET)).toBe(false);
        expect(singleClaimAdmits(fund(137, 116), TESTNET)).toBe(false);
    });

    it('keeps the flush queue within its allowance', () => {
        expect(singleClaimAdmits(fund(1, 504), FINNEY)).toBe(true);
        expect(singleClaimAdmits(fund(1, 505), FINNEY)).toBe(false);
    });
});

describe('claimAllAdmission', () => {
    const fund = (rows: number, pending = 0) => ({ hotkey: ALICE, rows, legacyRows: 0, pending });

    it('refuses the live three-validator case (3 + 374 units)', () => {
        const admission = claimAllAdmission(3, [fund(125), fund(124), fund(125)]);
        expect(admission).toEqual({ fits: false, work: 377 });
    });

    it('admits two funds that stay under the budget less the margin', () => {
        expect(claimAllAdmission(2, [fund(125), fund(121)]).fits).toBe(true);
        const edge = MAX_ROOT_CLAIM_WORK - ADMISSION_MARGIN;
        // One walked hotkey is a unit of its own on top of its fund's rows.
        expect(claimAllAdmission(2, [fund(edge - 1)])).toEqual({ fits: true, work: edge });
        expect(claimAllAdmission(2, [fund(edge)])).toEqual({ fits: false, work: edge + 1 });
    });

    it('refuses too many staking hotkeys and an oversized flush queue', () => {
        expect(claimAllAdmission(257, [fund(1)]).fits).toBe(false);
        // The flush allowance is 512, kept 8 short like the work budget.
        expect(claimAllAdmission(2, [fund(1, 300), fund(1, 205)]).fits).toBe(false);
        expect(claimAllAdmission(2, [fund(1, 300), fund(1, 204)]).fits).toBe(true);
    });
});

describe('claimFiguresChanged', () => {
    const shown = { redeemableRao: '1000000', forfeitedRao: '200000' };

    it('lets pool drift within 1% through', () => {
        expect(
            claimFiguresChanged(shown, { redeemableRao: '989999', forfeitedRao: '202001' })
        ).toBe(false);
        expect(claimFiguresChanged(shown, shown)).toBe(false);
    });

    it('stops when the payout falls or the forfeit grows past 1%', () => {
        expect(
            claimFiguresChanged(shown, { redeemableRao: '989998', forfeitedRao: '200000' })
        ).toBe(true);
        expect(
            claimFiguresChanged(shown, { redeemableRao: '1000000', forfeitedRao: '202002' })
        ).toBe(true);
        expect(claimFiguresChanged(shown, undefined)).toBe(true);
    });
});

describe('claimRecheckStops', () => {
    const figures = { redeemableRao: '20000000', forfeitedRao: '0' };
    const base = {
        stillClaimable: true,
        shownFeeRao: 1_000_000n,
        freshFeeRao: 1_000_000n,
        shown: figures,
        fresh: figures,
    };

    it('signs when nothing moved', () => {
        expect(claimRecheckStops(base)).toBe(false);
        expect(claimRecheckStops({ ...base, freshFeeRao: 900_000n })).toBe(false);
    });

    it('stops when the fee came back higher than the one shown', () => {
        // Shown 0.001 τ, now 0.03 τ against a 0.02 τ payout: never signed unseen.
        expect(claimRecheckStops({ ...base, freshFeeRao: 30_000_000n })).toBe(true);
        expect(claimRecheckStops({ ...base, freshFeeRao: 1_000_001n })).toBe(true);
    });

    it('stops without a fee on either side, or once the claim is gone', () => {
        expect(claimRecheckStops({ ...base, shownFeeRao: null })).toBe(true);
        expect(claimRecheckStops({ ...base, freshFeeRao: null })).toBe(true);
        expect(claimRecheckStops({ ...base, stillClaimable: false })).toBe(true);
        expect(claimRecheckStops({ ...base, fresh: undefined })).toBe(true);
    });
});

describe('paysOut', () => {
    it('counts a fund too large to claim alone in Claim all, where claim_root walks it', () => {
        expect(paysOut('too-heavy')).toBe(true);
        expect(paysOut('claimable')).toBe(true);
        expect(paysOut('claimable-fee-warning')).toBe(true);
        expect(paysOut('below-threshold')).toBe(false);
    });
});

describe('sumPreviews', () => {
    it('adds payouts and forfeits in rao', () => {
        expect(sumPreviews(decodeClaimPreviews(LIVE_PREVIEWS))).toEqual({
            redeemableRao: String(2_643_248 + 3_982_138 + 87_553_144),
            forfeitedRao: String(2_852_192 + 1_002_732 + 1_499_215),
        });
    });
});

describe('fetchRootClaimSnapshot', () => {
    const zero = new Uint8Array(32);
    const BASKET_CLAIMED_PREFIX = rootClaimKeys.basketClaimed(zero, zero).slice(0, 66);
    /** A negative `BasketClaimed` watermark (-1 as i128): shares still to redeem. */
    const OWED_SHARES = `0x${'ff'.repeat(16)}`;
    const reader = (overrides: Partial<RootClaimChainReader> = {}): RootClaimChainReader => {
        const reads: Omit<RootClaimChainReader, 'getStorageBatch'> = {
            getRuntimeApis: async () => [[BETA_BASKET_API_ID, 5]],
            hasCall: async () => true,
            callRuntime: async (method, args) => {
                expect(method).toBe(CLAIM_PREVIEWS_RUNTIME_METHOD);
                expect(args).toBe(u8aToHex(decodeAddress(LIVE_COLDKEY)));
                return LIVE_PREVIEWS;
            },
            getStorageRaw: async key =>
                key === rootClaimKeys.stakingHotkeys(decodeAddress(LIVE_COLDKEY))
                    ? LIVE_STAKING_HOTKEYS
                    : // Every staking hotkey here still owes the coldkey shares: claim_root walks it.
                      key.startsWith(BASKET_CLAIMED_PREFIX)
                      ? OWED_SHARES
                      : null,
            countKeys: async prefix => (prefix.includes('421d8174603a6a60') ? 125 : 0),
            getStorageKeysPaged: async () => [],
            estimateFee: async () => 8_251_374n,
            ...overrides,
        };
        // The batch reads key by key through the same storage, overrides included.
        return {
            getStorageBatch: async keys =>
                new Map(
                    await Promise.all(
                        keys.map(async key => [key, await reads.getStorageRaw(key)] as const)
                    )
                ),
            ...reads,
        } as RootClaimChainReader;
    };

    it('reads the live case: largest payout first, Claim all refused', async () => {
        const snapshot = await fetchRootClaimSnapshot(reader(), LIVE_COLDKEY);
        expect(snapshot.kind).toBe('ready');
        if (snapshot.kind !== 'ready') return;
        expect(snapshot.previews.map(p => p.hotkey)).toEqual([HOTKEY_C, HOTKEY_B, HOTKEY_A]);
        expect(snapshot.thresholdRao).toBe('500000');
        expect(snapshot.claimFeeRao).toBe('8251374');
        // Three funds of 125 rows: refused as soon as the count passes the budget.
        expect(snapshot.claimAll?.fits).toBe(false);
        expect(snapshot.claimAll?.feeRao).toBeNull();
        // Every previewed fund is sized, and the live sizes admit a single claim.
        expect(snapshot.funds).toEqual([
            { hotkey: HOTKEY_C, rows: 125, legacyRows: 0, pending: 0 },
            { hotkey: HOTKEY_B, rows: 125, legacyRows: 0, pending: 0 },
            { hotkey: HOTKEY_A, rows: 125, legacyRows: 0, pending: 0 },
        ]);
        expect(snapshot.subnetLimit).toBe(DEFAULT_SUBNET_LIMIT);
        expect(isRootClaimSnapshot(snapshot)).toBe(true);
    });

    const C_KEY = '56a9aee6291bd03ab6d36d4d13e2bebae7cd403518066c72fba1b417d6ddd748';
    /** Testnet's `SubnetLimit` (1024), as the chain stores it. */
    const TESTNET_LIMIT = '0x0004';
    const withLimit = (limit: string | null, rowsOfC: number) =>
        reader({
            getStorageRaw: async key =>
                key === rootClaimKeys.subnetLimit()
                    ? limit
                    : key === rootClaimKeys.stakingHotkeys(decodeAddress(LIVE_COLDKEY))
                      ? LIVE_STAKING_HOTKEYS
                      : key.startsWith(BASKET_CLAIMED_PREFIX)
                        ? OWED_SHARES
                        : null,
            countKeys: async prefix =>
                prefix.includes('421d8174603a6a60') ? (prefix.includes(C_KEY) ? rowsOfC : 1) : 0,
        });
    const stateOfC = (snapshot: Awaited<ReturnType<typeof fetchRootClaimSnapshot>>) => {
        if (snapshot.kind !== 'ready') throw new Error('expected a ready snapshot');
        const index = snapshot.previews.findIndex(p => p.hotkey === HOTKEY_C);
        return claimRowState(
            snapshot.previews[index],
            BigInt(snapshot.claimFeeRao ?? '0'),
            BigInt(snapshot.thresholdRao),
            snapshot.funds[index],
            snapshot.subnetLimit
        );
    };

    it('keeps a fund too large to claim alone inside Claim all, which walks it', async () => {
        // Testnet funds of 135, 1 and 1 rows: the first is refused on its own (136 > 130)
        // but claim_root walks all three within its budget (3 + 137 = 140), so Claim all is
        // offered and its totals carry the first fund's payout and dust.
        const snapshot = await fetchRootClaimSnapshot(withLimit(TESTNET_LIMIT, 135), LIVE_COLDKEY);
        if (snapshot.kind !== 'ready') throw new Error('expected a ready snapshot');
        expect(snapshot.funds.find(f => f.hotkey === HOTKEY_C)?.rows).toBe(135);
        expect(stateOfC(snapshot)).toBe('too-heavy');
        expect(snapshot.claimAll).toMatchObject({ fits: true, work: 140 });
    });

    it('judges a single claim by the subnet limit: a full Finney fund is claimable, testnet’s is not', async () => {
        // 129 rows: all of Finney's 128 subnets and the root slot, which is as large as a
        // fund can get there. On testnet the same fund may still gain a row and miss.
        const finney = await fetchRootClaimSnapshot(withLimit(null, 129), LIVE_COLDKEY);
        expect(finney.kind === 'ready' && finney.subnetLimit).toBe(128);
        expect(stateOfC(finney)).toBe('claimable');
        const testnet = await fetchRootClaimSnapshot(withLimit(TESTNET_LIMIT, 129), LIVE_COLDKEY);
        expect(testnet.kind === 'ready' && testnet.subnetLimit).toBe(1024);
        expect(stateOfC(testnet)).toBe('too-heavy');
    });

    describe('swap credits in Claim all', () => {
        const coldkey = decodeAddress(LIVE_COLDKEY);
        const prefix = rootClaimKeys.swapCreditsPrefix(coldkey);
        const creditKey = (hotkey: Uint8Array) =>
            `${prefix}${'ab'.repeat(16)}${u8aToHex(hotkey).slice(2)}`;
        const credited = (index: number) => {
            const bytes = new Uint8Array(32);
            bytes[30] = index >> 8;
            bytes[31] = index & 0xff;
            return bytes;
        };
        const paged =
            (keys: string[], asked: number[] = []) =>
            async (keyPrefix: string, count: number, startKey: string) => {
                expect(keyPrefix).toBe(prefix);
                asked.push(count);
                return keys.filter(key => key > startKey).slice(0, count);
            };
        const all = async (keys: string[], asked?: number[]) => {
            const snapshot = await fetchRootClaimSnapshot(
                reader({
                    countKeys: async key => (key.includes('421d8174603a6a60') ? 1 : 0),
                    getStorageKeysPaged: paged(keys, asked),
                }),
                LIVE_COLDKEY
            );
            if (snapshot.kind !== 'ready') throw new Error('expected a ready snapshot');
            return snapshot.claimAll;
        };

        it('walks a credited validator beside the staking hotkeys', async () => {
            // Three staking funds of one row each: 3 + 3 units. A credit adds its hotkey and
            // its row, as `root_claim_hotkeys` does.
            expect(await all([])).toMatchObject({ fits: true, work: 6 });
            expect(await all([creditKey(credited(1))])).toMatchObject({ fits: true, work: 8 });
        });

        it('counts a credit on a staking hotkey once', async () => {
            expect(await all([creditKey(decodeAddress(HOTKEY_A))])).toMatchObject({
                fits: true,
                work: 6,
            });
        });

        it('reads one credit past what fits beside the list, and refuses at that one', async () => {
            const asked: number[] = [];
            const keys = Array.from({ length: 300 }, (_, i) => creditKey(credited(i + 1))).sort();
            // 3 staking hotkeys leave room for 253 credits; the runtime reads 254 and refuses.
            expect(await all(keys, asked)).toEqual({ fits: false, work: 257, feeRao: null });
            expect(asked.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(254);
            expect(await all(keys.slice(0, 253))).toMatchObject({ fits: false });
        });

        it('refuses a key not of the credit map’s shape', async () => {
            await expect(all([`${prefix}00`])).rejects.toThrow(/swap credit/);
        });
    });

    it('reads Claim all when the only fund that pays is too large to claim alone', async () => {
        // A threshold of 0.01 τ leaves only the largest payout above it, and its fund of 200
        // rows is past a single claim's budget — claim_root (3 + 200 rows) still takes it.
        const C_KEY = '56a9aee6291bd03ab6d36d4d13e2bebae7cd403518066c72fba1b417d6ddd748';
        const threshold = 10_000_000n << 32n;
        const thresholdHex = u8aToHex(
            Uint8Array.from({ length: 16 }, (_, i) => Number((threshold >> BigInt(8 * i)) & 0xffn))
        );
        const snapshot = await fetchRootClaimSnapshot(
            reader({
                getStorageRaw: async key =>
                    key === rootClaimKeys.rootClaimableThreshold()
                        ? thresholdHex
                        : key === rootClaimKeys.stakingHotkeys(decodeAddress(LIVE_COLDKEY))
                          ? LIVE_STAKING_HOTKEYS
                          : key.startsWith(BASKET_CLAIMED_PREFIX)
                            ? OWED_SHARES
                            : null,
                countKeys: async prefix =>
                    prefix.includes('421d8174603a6a60') ? (prefix.includes(C_KEY) ? 200 : 0) : 0,
            }),
            LIVE_COLDKEY
        );
        if (snapshot.kind !== 'ready') throw new Error('expected a ready snapshot');
        const rows = snapshot.previews.map((preview, index) => ({
            hotkey: preview.hotkey,
            state: claimRowState(
                preview,
                BigInt(snapshot.claimFeeRao ?? '0'),
                BigInt(snapshot.thresholdRao),
                snapshot.funds[index],
                snapshot.subnetLimit
            ),
        }));
        expect(rows.map(row => row.state)).toEqual([
            'too-heavy',
            'below-threshold',
            'below-threshold',
        ]);
        expect(snapshot.claimAll).toMatchObject({ fits: true, work: 203 });
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, rows, snapshot.claimAll)).toEqual({
            kind: 'all',
            method: buildClaimRootAllMethod(),
        });
    });

    it.each([
        ['zero', `0x${'00'.repeat(16)}`],
        ['positive', `0x01${'00'.repeat(15)}`],
    ])('does not walk a hotkey whose BasketClaimed is %s', async (_label, claimed) => {
        const extra = decodeAddress(ALICE);
        const extraHex = u8aToHex(extra).slice(2);
        const staking = [HOTKEY_A, HOTKEY_B, HOTKEY_C].map(address => decodeAddress(address));
        const list = u8aToHex(
            new Uint8Array([
                (staking.length + 1) << 2,
                ...[...staking, extra].flatMap(entry => [...entry]),
            ])
        );
        const snapshot = await fetchRootClaimSnapshot(
            reader({
                getStorageRaw: async key => {
                    if (key === rootClaimKeys.stakingHotkeys(decodeAddress(LIVE_COLDKEY)))
                        return list;
                    if (key.startsWith(BASKET_CLAIMED_PREFIX))
                        return key.includes(extraHex) ? claimed : OWED_SHARES;
                    return null;
                },
                countKeys: async prefix =>
                    prefix.includes('421d8174603a6a60')
                        ? prefix.includes(extraHex)
                            ? 160
                            : 40
                        : 0,
            }),
            LIVE_COLDKEY
        );
        if (snapshot.kind !== 'ready') throw new Error('expected a ready snapshot');
        expect(snapshot.claimAll).toMatchObject({ fits: true, work: 123 });
    });

    it('reads who claim_root walks in one batch, legacy share map included', async () => {
        const extra = decodeAddress(ALICE);
        const extraHex = u8aToHex(extra).slice(2);
        const staking = [HOTKEY_A, HOTKEY_B, HOTKEY_C].map(address => decodeAddress(address));
        const list = u8aToHex(
            new Uint8Array([
                (staking.length + 1) << 2,
                ...[...staking, extra].flatMap(entry => [...entry]),
            ])
        );
        const coldkey = decodeAddress(LIVE_COLDKEY);
        const batches: string[][] = [];
        const single: string[] = [];
        const storage = (extraShares: string | null) => (key: string) => {
            if (key === rootClaimKeys.stakingHotkeys(coldkey)) return list;
            if (key.startsWith(BASKET_CLAIMED_PREFIX))
                return key.includes(extraHex) ? null : OWED_SHARES;
            if (key === rootClaimKeys.rootShares('Alpha', extra, coldkey)) return extraShares;
            return null;
        };
        const make = (extraShares: string | null) => {
            const read = storage(extraShares);
            return {
                ...reader({
                    getStorageRaw: async key => {
                        if (key.startsWith(BASKET_CLAIMED_PREFIX)) single.push(key);
                        return read(key);
                    },
                    countKeys: async prefix =>
                        prefix.includes('421d8174603a6a60')
                            ? prefix.includes(extraHex)
                                ? 160
                                : 40
                            : 0,
                }),
                getStorageBatch: async (keys: string[]) => {
                    batches.push(keys);
                    return new Map(keys.map(key => [key, read(key)]));
                },
            };
        };
        // Root shares under the legacy `Alpha` map: walked, and 160 more rows refuse "all".
        const legacy = await fetchRootClaimSnapshot(
            make(`0x${'01'.padEnd(32, '0')}`),
            LIVE_COLDKEY
        );
        expect(legacy.kind === 'ready' && legacy.claimAll?.fits).toBe(false);
        // All-zero share bytes are no stake: not walked.
        const zero = await fetchRootClaimSnapshot(make(`0x${'00'.repeat(16)}`), LIVE_COLDKEY);
        expect(zero.kind === 'ready' && zero.claimAll).toMatchObject({ fits: true, work: 123 });
        // Four hotkeys × three keys, in one batch per snapshot; never one by one.
        expect(batches.filter(keys => keys.length === 12)).toHaveLength(2);
        expect(single).toEqual([]);
    });

    it('does not count a previewed fund twice for Claim all', async () => {
        const counted: string[] = [];
        await fetchRootClaimSnapshot(
            reader({
                countKeys: async prefix => {
                    counted.push(prefix);
                    return 0;
                },
            }),
            LIVE_COLDKEY
        );
        // Three funds, three prefixes each; the staking hotkeys are the same three.
        expect(counted).toHaveLength(9);
    });

    it('is a Retry, not a page without a fee, when the fee cannot be estimated', async () => {
        await expect(
            fetchRootClaimSnapshot(reader({ estimateFee: async () => null }), LIVE_COLDKEY)
        ).rejects.toThrow(/fee/);
        await expect(
            fetchRootClaimSnapshot(
                reader({
                    countKeys: async prefix => (prefix.includes('421d8174603a6a60') ? 40 : 0),
                    estimateFee: async (_signer, method) =>
                        method.callName === 'claim_root' ? null : 8_251_374n,
                }),
                LIVE_COLDKEY
            )
        ).rejects.toThrow(/fee/);
    });

    it('offers Claim all when the funds fit, with its own fee', async () => {
        const fees: string[] = [];
        const snapshot = await fetchRootClaimSnapshot(
            reader({
                countKeys: async prefix => (prefix.includes('421d8174603a6a60') ? 40 : 0),
                estimateFee: async (_signer, method) => {
                    fees.push(method.callName);
                    return method.callName === 'claim_root' ? 9_000_000n : 8_251_374n;
                },
            }),
            LIVE_COLDKEY
        );
        if (snapshot.kind !== 'ready') throw new Error('expected a ready snapshot');
        expect(snapshot.claimAll).toEqual({ fits: true, work: 123, feeRao: '9000000' });
        expect(fees).toEqual(['claim_root_with_hotkey', 'claim_root']);
    });

    it('counts only the hotkeys claim_root walks: a large fund owing nothing does not block it', async () => {
        // The coldkey also stakes on ALICE, whose fund holds 320 rows — but holds no root
        // stake and no shares to redeem there, so the runtime never walks it.
        const extra = decodeAddress(ALICE);
        const extraHex = u8aToHex(extra).slice(2);
        const staking = [HOTKEY_A, HOTKEY_B, HOTKEY_C].map(address => decodeAddress(address));
        const list = u8aToHex(
            new Uint8Array([
                (staking.length + 1) << 2,
                ...[...staking, extra].flatMap(entry => [...entry]),
            ])
        );
        const read = (extraRootShares: string | null) =>
            reader({
                getStorageRaw: async key => {
                    if (key === rootClaimKeys.stakingHotkeys(decodeAddress(LIVE_COLDKEY)))
                        return list;
                    if (key.startsWith(BASKET_CLAIMED_PREFIX))
                        return key.includes(extraHex) ? null : OWED_SHARES;
                    if (
                        key ===
                        rootClaimKeys.rootShares('AlphaV2', extra, decodeAddress(LIVE_COLDKEY))
                    )
                        return extraRootShares;
                    return null;
                },
                countKeys: async prefix =>
                    prefix.includes('421d8174603a6a60')
                        ? prefix.includes(extraHex)
                            ? 160
                            : 40
                        : 0,
                estimateFee: async (_signer, method) =>
                    method.callName === 'claim_root' ? 9_000_000n : 8_251_374n,
            });
        const skipped = await fetchRootClaimSnapshot(read(null), LIVE_COLDKEY);
        if (skipped.kind !== 'ready') throw new Error('expected a ready snapshot');
        // 3 hotkeys + 3 × 40 rows; the 320-row fund is not counted.
        expect(skipped.claimAll).toEqual({ fits: true, work: 123, feeRao: '9000000' });

        // Root shares under it: the runtime walks it, and 320 more rows pass the budget.
        const walked = await fetchRootClaimSnapshot(
            read(`0x${'01'.padEnd(32, '0')}`),
            LIVE_COLDKEY
        );
        if (walked.kind !== 'ready') throw new Error('expected a ready snapshot');
        expect(walked.claimAll?.fits).toBe(false);
    });

    it('is unsupported without the v5 preview or the single claim', async () => {
        await expect(
            fetchRootClaimSnapshot(
                reader({ getRuntimeApis: async () => [[BETA_BASKET_API_ID, 4]] }),
                ALICE
            )
        ).resolves.toEqual({ kind: 'unsupported', coldkey: ALICE });
        await expect(
            fetchRootClaimSnapshot(reader({ hasCall: async () => false }), ALICE)
        ).resolves.toEqual({ kind: 'unsupported', coldkey: ALICE });
    });

    it('throws on a failed read instead of calling the network unsupported', async () => {
        await expect(
            fetchRootClaimSnapshot(
                reader({
                    callRuntime: async () => {
                        throw new Error('RPC Error: connection lost');
                    },
                }),
                LIVE_COLDKEY
            )
        ).rejects.toThrow('connection lost');
    });

    it('skips the admission count when fewer than two validators are claimable', async () => {
        const counted: string[] = [];
        const snapshot = await fetchRootClaimSnapshot(
            reader({
                callRuntime: async () => '0x00',
                countKeys: async prefix => {
                    counted.push(prefix);
                    return 0;
                },
            }),
            LIVE_COLDKEY
        );
        expect(snapshot).toMatchObject({
            kind: 'ready',
            previews: [],
            claimAll: null,
            claimFeeRao: null,
        });
        expect(counted).toEqual([]);
    });
});

describe('fetchClaimPreviews', () => {
    it('reads only the previews and the threshold, largest payout first', async () => {
        const calls: string[] = [];
        const result = await fetchClaimPreviews(
            {
                callRuntime: async method => {
                    calls.push(method);
                    return LIVE_PREVIEWS;
                },
                getStorageRaw: async key => {
                    calls.push(key);
                    return null;
                },
            },
            LIVE_COLDKEY
        );
        expect(result.thresholdRao).toBe(DEFAULT_CLAIM_THRESHOLD_RAO);
        expect(result.previews.map(p => p.hotkey)).toEqual([HOTKEY_C, HOTKEY_B, HOTKEY_A]);
        expect(calls).toEqual([
            CLAIM_PREVIEWS_RUNTIME_METHOD,
            rootClaimKeys.rootClaimableThreshold(),
        ]);
    });
});

describe('fetchBasketValue', () => {
    it('sums what each live claim pays, dust excluded, with one preview call', async () => {
        const calls: string[] = [];
        const value = await fetchBasketValue(
            {
                getRuntimeApis: async () => [[BETA_BASKET_API_ID, 5]],
                callRuntime: async (method, args) => {
                    calls.push(method);
                    expect(args).toBe(u8aToHex(decodeAddress(LIVE_COLDKEY)));
                    return LIVE_PREVIEWS;
                },
            },
            LIVE_COLDKEY
        );
        // Exact rao: 2,643,248 + 3,982,138 + 87,553,144 — never the accrued figures.
        expect(value).toEqual({ redeemableRao: 94_178_530n, validators: 3 });
        expect(calls).toEqual([CLAIM_PREVIEWS_RUNTIME_METHOD]);
    });

    it('holds nothing on a runtime without previews, and never asks it', async () => {
        const value = await fetchBasketValue(
            {
                getRuntimeApis: async () => [[BETA_BASKET_API_ID, 4]],
                callRuntime: async () => {
                    throw new Error('must not be called');
                },
            },
            LIVE_COLDKEY
        );
        expect(value).toEqual({ redeemableRao: 0n, validators: 0 });
    });

    it('counts only validators whose basket pays something', async () => {
        const value = await fetchBasketValue(
            {
                getRuntimeApis: async () => [[BETA_BASKET_API_ID, 5]],
                callRuntime: async () => '0x00',
            },
            LIVE_COLDKEY
        );
        expect(value).toEqual({ redeemableRao: 0n, validators: 0 });
    });

    it('fails rather than guess when the layout changed', async () => {
        await expect(
            fetchBasketValue(
                {
                    getRuntimeApis: async () => [[BETA_BASKET_API_ID, 5]],
                    callRuntime: async () => `${LIVE_PREVIEWS}00`,
                },
                LIVE_COLDKEY
            )
        ).rejects.toThrow(/layout/);
    });
});

describe('fetchClaimCheck', () => {
    const base = {
        getRuntimeApis: async () => [[BETA_BASKET_API_ID, 5]] as Array<[string, number]>,
        hasCall: async () => true,
        callRuntime: async () => LIVE_PREVIEWS,
        getStorageRaw: async () => null,
        getStorageBatch: async (keys: string[]) =>
            new Map(keys.map(key => [key, null as string | null])),
        countKeys: async (prefix: string) => (prefix.includes('421d8174603a6a60') ? 125 : 0),
        getStorageKeysPaged: async () => [] as string[],
        estimateFee: async () => 8_251_374n as bigint | null,
    };

    it('reads the one validator again: preview, fund size, subnet limit and fee', async () => {
        const check = await fetchClaimCheck(base, LIVE_COLDKEY, HOTKEY_C);
        expect(check.preview?.redeemableRao).toBe('87553144');
        expect(check.fund).toEqual({ hotkey: HOTKEY_C, rows: 125, legacyRows: 0, pending: 0 });
        expect(check.subnetLimit).toBe(DEFAULT_SUBNET_LIMIT);
        expect(check.feeRao).toBe(8_251_374n);
        expect(check.thresholdRao).toBe(DEFAULT_CLAIM_THRESHOLD_RAO);
    });

    it('never lets a claim be signed against a fee nobody saw', async () => {
        await expect(
            fetchClaimCheck({ ...base, estimateFee: async () => null }, LIVE_COLDKEY, HOTKEY_C)
        ).rejects.toThrow(/fee/);
    });
});

describe('isRootClaimSnapshot', () => {
    it('rejects floats and malformed rows', () => {
        const ready = {
            kind: 'ready',
            coldkey: ALICE,
            thresholdRao: '500000',
            claimFeeRao: null,
            previews: [],
            funds: [],
            subnetLimit: 128,
            claimAll: null,
        };
        expect(isRootClaimSnapshot(ready)).toBe(true);
        expect(isRootClaimSnapshot({ ...ready, subnetLimit: undefined })).toBe(false);
        expect(isRootClaimSnapshot({ ...ready, funds: undefined })).toBe(false);
        expect(isRootClaimSnapshot({ ...ready, funds: [{ hotkey: ALICE, rows: 1.5 }] })).toBe(
            false
        );
        // A fund's legacy rows are part of its rows, never more than them.
        const withFund = (legacyRows: number) => ({
            ...ready,
            previews: decodeClaimPreviews(LIVE_PREVIEWS).slice(0, 1),
            funds: [{ hotkey: HOTKEY_A, rows: 2, legacyRows, pending: 0 }],
        });
        expect(isRootClaimSnapshot(withFund(2))).toBe(true);
        expect(isRootClaimSnapshot(withFund(3))).toBe(false);
        expect(isRootClaimSnapshot({ ...ready, thresholdRao: '0.5' })).toBe(false);
        expect(isRootClaimSnapshot({ ...ready, previews: [{ hotkey: ALICE }] })).toBe(false);
        expect(isRootClaimSnapshot({ kind: 'unsupported', coldkey: ALICE })).toBe(true);
        expect(isRootClaimSnapshot({ kind: 'other', coldkey: ALICE })).toBe(false);
    });
});

describe('claim selection: one validator or all', () => {
    const hotkey = (fill: number) => encodeAddress(new Uint8Array(32).fill(fill), 42);
    const A = hotkey(1);
    const B = hotkey(2);
    const HEAVY = hotkey(3);
    const LOW = hotkey(4);
    const rows = [
        { hotkey: A, state: 'claimable' as const },
        { hotkey: B, state: 'claimable-fee-warning' as const },
        { hotkey: HEAVY, state: 'too-heavy' as const },
        { hotkey: LOW, state: 'below-threshold' as const },
    ];

    it('a tap makes a row the one selected, and a second tap on it clears the choice', () => {
        const paying = [A, B, HEAVY];
        expect(toggleClaimSelection(ALL_CLAIM_SELECTION, A, paying)).toEqual({
            kind: 'one',
            hotkey: A,
        });
        expect(toggleClaimSelection({ kind: 'one', hotkey: A }, B, paying)).toEqual({
            kind: 'one',
            hotkey: B,
        });
        expect(toggleClaimSelection({ kind: 'one', hotkey: A }, A, paying)).toEqual(
            NO_CLAIM_SELECTION
        );
        expect(toggleClaimSelection(NO_CLAIM_SELECTION, A, paying)).toEqual({
            kind: 'one',
            hotkey: A,
        });
    });

    it('treats the only paying validator and "all" as one state', () => {
        expect(normalizeClaimSelection({ kind: 'one', hotkey: A }, [A])).toEqual(
            ALL_CLAIM_SELECTION
        );
        expect(normalizeClaimSelection({ kind: 'one', hotkey: A }, [A, B])).toEqual({
            kind: 'one',
            hotkey: A,
        });
        expect(toggleClaimSelection(ALL_CLAIM_SELECTION, A, [A])).toEqual(NO_CLAIM_SELECTION);
        expect(toggleClaimSelection(NO_CLAIM_SELECTION, A, [A])).toEqual({
            kind: 'one',
            hotkey: A,
        });
    });

    it('shows every paying row under "all" and only the chosen one otherwise', () => {
        expect(rows.map(r => claimRowSelected(ALL_CLAIM_SELECTION, r.hotkey, r.state))).toEqual([
            true,
            true,
            true,
            false,
        ]);
        expect(
            rows.map(r => claimRowSelected({ kind: 'one', hotkey: B }, r.hotkey, r.state))
        ).toEqual([false, true, false, false]);
        expect(rows.some(r => claimRowSelected(NO_CLAIM_SELECTION, r.hotkey, r.state))).toBe(false);
    });

    it('signs one validator with its own claim', () => {
        expect(resolveClaimSelection({ kind: 'one', hotkey: B }, rows, { fits: true })).toEqual({
            kind: 'one',
            hotkey: B,
            method: buildClaimRootWithHotkeyMethod(B),
        });
    });

    it('never signs a fund too large to claim alone, except within "all"', () => {
        expect(resolveClaimSelection({ kind: 'one', hotkey: HEAVY }, rows, { fits: true })).toEqual(
            { kind: 'blocked', label: TOO_LARGE_ALONE_LABEL }
        );
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, rows, { fits: true })).toEqual({
            kind: 'all',
            method: buildClaimRootAllMethod(),
        });
    });

    it('offers "all" over several only while the chain would admit it', () => {
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, rows, { fits: false })).toEqual({
            kind: 'blocked',
            label: TOO_MANY_AT_ONCE_LABEL,
        });
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, rows, null)).toEqual({
            kind: 'blocked',
            label: TOO_MANY_AT_ONCE_LABEL,
        });
    });

    it('reads "all" over a single paying validator as that validator\'s claim', () => {
        const one = [rows[0], rows[3]];
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, one, null)).toEqual({
            kind: 'one',
            hotkey: A,
            method: buildClaimRootWithHotkeyMethod(A),
        });
        // The only paying fund is too large alone: "all" is the coldkey-wide claim, which
        // the chain takes — or, refused there too, it cannot be claimed now.
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, [rows[2]], { fits: true })).toEqual({
            kind: 'all',
            method: buildClaimRootAllMethod(),
        });
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, [rows[2]], null)).toEqual({
            kind: 'blocked',
            label: TOO_LARGE_NOW_LABEL,
        });
    });

    it('opens on all when the chain takes it, otherwise on the largest single claim', () => {
        expect(claimAllPossible(rows, { fits: true })).toBe(true);
        expect(defaultClaimSelection(rows, { fits: true })).toEqual(ALL_CLAIM_SELECTION);
        expect(claimAllPossible(rows, { fits: false })).toBe(false);
        // Rows come largest payout first; the first one claimable alone is chosen.
        expect(defaultClaimSelection(rows, { fits: false })).toEqual({ kind: 'one', hotkey: A });
        expect(defaultClaimSelection([rows[2], rows[0], rows[1]], { fits: false })).toEqual({
            kind: 'one',
            hotkey: A,
        });
        // Nothing claimable alone and no "all": nothing selected.
        expect(defaultClaimSelection([rows[2], { ...rows[2], hotkey: B }], null)).toEqual(
            NO_CLAIM_SELECTION
        );
        // One paying validator is its own claim: "all" stays possible.
        expect(claimAllPossible([rows[0], rows[3]], null)).toBe(true);
    });

    it('drops a selection whose validator no longer pays', () => {
        expect(normalizeClaimSelection({ kind: 'one', hotkey: LOW }, [A, B, HEAVY])).toEqual(
            NO_CLAIM_SELECTION
        );
        expect(normalizeClaimSelection({ kind: 'one', hotkey: 'gone' }, [A])).toEqual(
            NO_CLAIM_SELECTION
        );
        expect(claimRowSelected({ kind: 'one', hotkey: LOW }, LOW, 'below-threshold')).toBe(false);
    });

    it('says a fund too large for both claims cannot be claimed now', () => {
        expect(
            resolveClaimSelection({ kind: 'one', hotkey: HEAVY }, rows, { fits: false })
        ).toEqual({ kind: 'blocked', label: TOO_LARGE_NOW_LABEL });
        expect(claimAllPossible([rows[2]], { fits: false })).toBe(false);
        expect(claimAllPossible([rows[2]], { fits: true })).toBe(true);
        expect(defaultClaimSelection([rows[2]], { fits: false })).toEqual(NO_CLAIM_SELECTION);
    });

    it('signs nothing when nothing — or nothing that pays — is selected', () => {
        const idle = { kind: 'idle', label: SELECT_ONE_OR_ALL_LABEL };
        expect(resolveClaimSelection(NO_CLAIM_SELECTION, rows, { fits: true })).toEqual(idle);
        expect(resolveClaimSelection({ kind: 'one', hotkey: LOW }, rows, { fits: true })).toEqual(
            idle
        );
        expect(
            resolveClaimSelection({ kind: 'one', hotkey: 'gone' }, rows, { fits: true })
        ).toEqual(idle);
        // Nothing pays at all: the slider says so rather than asking for a selection.
        expect(resolveClaimSelection(ALL_CLAIM_SELECTION, [rows[3]], null)).toEqual({
            kind: 'idle',
            label: NOTHING_TO_CLAIM_LABEL,
        });
        expect(resolveClaimSelection(NO_CLAIM_SELECTION, [rows[3]], null)).toEqual({
            kind: 'idle',
            label: NOTHING_TO_CLAIM_LABEL,
        });
    });
});
