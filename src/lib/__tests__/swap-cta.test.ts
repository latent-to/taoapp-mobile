import {
    SWAP_READY_LABEL,
    SWAP_RELEASE_LABEL,
    getSwapCtaState,
    resolvePositionsStatus,
    type SwapCtaInput,
} from '../swap/cta';
import { SIGN_WORDS, routeSlideWords } from '../route-words';

const TAO = 1_000_000_000n;

const ready: SwapCtaInput = {
    canSign: true,
    feePayerRao: 10n * TAO,
    hasRoute: true,
    stakingStatus: 'ready',
    stakingDisabledNetuid: null,
    positionsStatus: 'ready',
    routeExecutable: true,
    amountRao: TAO,
    availableRao: 10n * TAO,
    amountTaoValueRao: TAO,
    minStakeRao: TAO / 1000n,
    sourceIsDust: false,
    destinationValidatorRequired: false,
    sourceIsFreeTao: false,
    priceAvailable: true,
    priceLive: true,
    operationAvailable: true,
    quoteLoading: false,
    quoteCurrent: true,
    quoteFailed: false,
    feeRao: TAO / 100n,
    relayFeeRao: null,
    relayGate: 'none',
};

const reasonFor = (overrides: Partial<SwapCtaInput>) =>
    getSwapCtaState({ ...ready, ...overrides }).reason;

describe('getSwapCtaState', () => {
    it('says an account that acts through others has no access here, not that it watches', () => {
        const cta = getSwapCtaState({
            ...ready,
            canSign: false,
            signBlockedBy: 'view_only',
            noAccessLabel: 'No access on Testnet',
        });
        expect(cta).toMatchObject({
            reason: 'view_only',
            label: 'No access on Testnet',
            disabled: true,
        });
        expect(
            getSwapCtaState({ ...ready, canSign: false, signBlockedBy: 'view_only' }).label
        ).not.toBe('No access on Testnet');
    });

    it('arms the slider when everything is in place', () => {
        const cta = getSwapCtaState(ready);
        expect(cta.reason).toBe('ready');
        expect(cta.disabled).toBe(false);
    });

    describe('minimum stake is a TAO figure', () => {
        it('blocks a large alpha count that is worth less than the minimum', () => {
            expect(
                reasonFor({
                    amountRao: 1000n * TAO,
                    availableRao: 2000n * TAO,
                    amountTaoValueRao: 1n,
                })
            ).toBe('below_min_stake');
        });

        it('passes a tiny alpha count that is worth more than the minimum', () => {
            expect(reasonFor({ amountRao: 1n, amountTaoValueRao: TAO })).toBe('ready');
        });

        it('does not judge the minimum before the quote has priced the amount', () => {
            expect(reasonFor({ amountRao: 1n, amountTaoValueRao: null })).toBe('ready');
        });
    });

    it.each([
        ['no_wallet', { canSign: false, signBlockedBy: 'connect' as const }],
        ['view_only', { canSign: false, signBlockedBy: 'view_only' as const }],
        ['fee_unaffordable', { feePayerRao: 0n }],
        ['no_destination', { hasRoute: false }],
        ['positions_loading', { positionsStatus: 'loading' as const, feePayerRao: 0n }],
        ['positions_unavailable', { positionsStatus: 'unavailable' as const, amountRao: 0n }],
        ['same_token', { routeExecutable: false }],
        ['operation_unavailable', { operationAvailable: false }],
        ['dust_position', { sourceIsDust: true }],
        [
            'no_destination_validator',
            { destinationValidatorRequired: true, routeExecutable: false },
        ],
        ['no_amount', { amountRao: 0n }],
        ['insufficient_balance', { amountRao: 100n * TAO }],
        ['below_min_stake', { amountTaoValueRao: 1n }],
        ['price_unavailable', { priceAvailable: false }],
        ['price_not_live', { priceLive: false }],
        ['quote_failed', { quoteFailed: true }],
        ['quote_loading', { quoteLoading: true }],
        ['quote_stale', { quoteCurrent: false }],
        ['fee_unknown', { feeRao: null }],
    ] as const)('blocks with %s', (reason, overrides) => {
        const cta = getSwapCtaState({ ...ready, ...overrides });
        expect(cta.reason).toBe(reason);
        expect(cta.disabled).toBe(true);
        expect(cta.label.length).toBeGreaterThan(0);
    });

    it('says a limit still to come with its quote as that quote on its way, not as a refusal', () => {
        // The form as it first reads: the quote not asked for yet, then being read.
        for (const onItsWay of [{ quoteCurrent: false }, { quoteLoading: true }]) {
            const cta = getSwapCtaState({ ...ready, priceAvailable: false, ...onItsWay });
            expect(cta.reason).toBe('quote_loading');
            expect(cta.label).toBe('Getting quote…');
        }
        // The quote landed, priced or failed, and brought no limit: the price cannot be had.
        expect(reasonFor({ priceAvailable: false })).toBe('price_unavailable');
        expect(reasonFor({ priceAvailable: false, quoteFailed: true })).toBe('price_unavailable');
    });

    it('reports the blocker nearest to what the user can act on', () => {
        // No wallet outranks everything else that is also wrong.
        expect(reasonFor({ canSign: false, hasRoute: false, amountRao: 0n })).toBe('no_wallet');
        // An empty amount outranks a stale quote.
        expect(reasonFor({ amountRao: 0n, quoteCurrent: false })).toBe('no_amount');
    });

    it('refuses a stake that leaves nothing for its own fee', () => {
        // Free balance 10, fee 0.01: staking all 10 fits the balance and the fee fits the
        // balance, but not together — the chain takes the fee and then refuses the stake.
        expect(reasonFor({ sourceIsFreeTao: true, amountRao: 10n * TAO })).toBe('fee_unaffordable');
        expect(reasonFor({ sourceIsFreeTao: true, amountRao: 10n * TAO - TAO / 100n })).toBe(
            'ready'
        );
        // Selling alpha spends a different balance; the whole free TAO stays for the fee.
        expect(reasonFor({ sourceIsFreeTao: false, amountRao: 10n * TAO })).toBe('ready');
    });

    it('refuses a sell the account cannot pay the fee for', () => {
        // Selling alpha still costs TAO, and an account with none fails at dispatch.
        expect(reasonFor({ feePayerRao: 0n })).toBe('fee_unaffordable');
        expect(reasonFor({ feePayerRao: TAO / 1000n, feeRao: TAO / 100n })).toBe(
            'fee_unaffordable'
        );
    });

    describe('when a relay account pays for the wrapper', () => {
        // Personal mode splits the bill: the trader pays for the trade, the relay account
        // for the encrypted envelope around it.
        const personal = { relayFeeRao: TAO / 200n, relayGate: 'none' as const };

        it('charges the trader only their own share', () => {
            // Total fee 0.01, of which 0.005 is the wrapper: 0.006 of free TAO is enough.
            expect(reasonFor({ ...personal, feePayerRao: (TAO * 6n) / 1000n })).toBe('ready');
            // Charging the whole fee to the trader would have blocked this one.
            expect(reasonFor({ feePayerRao: (TAO * 6n) / 1000n })).toBe('fee_unaffordable');
        });

        it('refuses before signing when the relay account cannot pay', () => {
            expect(reasonFor({ ...personal, relayGate: 'relay_unfunded' })).toBe('relay_unfunded');
        });

        it('says an unread relay balance is unknown — not that the relay cannot pay', () => {
            const cta = getSwapCtaState({
                ...ready,
                ...personal,
                relayGate: 'relay_balance_unknown',
            });
            expect(cta.reason).toBe('relay_balance_unknown');
            expect(cta.disabled).toBe(true);
            expect(cta.label).not.toMatch(/cannot pay/);
        });

        it('waits while the relay account is being checked', () => {
            expect(reasonFor({ ...personal, relayGate: 'relay_checking' })).toBe('relay_checking');
        });

        it('tells the trader about their own shortfall first', () => {
            // Two problems at once: the one they can act on directly comes first.
            expect(reasonFor({ ...personal, feePayerRao: 0n, relayGate: 'relay_unfunded' })).toBe(
                'fee_unaffordable'
            );
        });
    });

    describe('a buy into a pool, whose fee on the minimum is read apart', () => {
        const MIN = 2_000_000n;
        const FEE = 1_007n;
        it('is short one rao under the minimum plus that fee, and clears it exactly on it', () => {
            expect(
                reasonFor({
                    minStakeRao: MIN + FEE,
                    amountRao: MIN + FEE - 1n,
                    amountTaoValueRao: MIN + FEE - 1n,
                })
            ).toBe('below_min_stake');
            expect(
                reasonFor({
                    minStakeRao: MIN + FEE,
                    amountRao: MIN + FEE,
                    amountTaoValueRao: MIN + FEE,
                })
            ).toBe('ready');
        });
        it('waits for the fee, and says so when it could not be read', () => {
            const unread = {
                minStakeRao: MIN,
                amountRao: MIN + FEE,
                amountTaoValueRao: MIN + FEE,
                minBuyUnread: true,
            };
            expect(reasonFor(unread)).toBe('positions_loading');
            expect(reasonFor({ ...unread, minBuyFailed: true })).toBe('positions_unavailable');
        });
        it('is short at once under the bare minimum, whatever the fee', () => {
            expect(
                reasonFor({
                    minStakeRao: MIN,
                    amountRao: MIN - 1n,
                    amountTaoValueRao: MIN - 1n,
                    minBuyUnread: true,
                })
            ).toBe('below_min_stake');
        });
    });

    it('skips the minimum-stake check when the chain value is unknown', () => {
        expect(reasonFor({ minStakeRao: null, amountRao: 1n })).toBe('ready');
    });

    describe('blames the amount only where a different amount is the cure', () => {
        const blamed = (overrides: Partial<SwapCtaInput>) =>
            getSwapCtaState({ ...ready, ...overrides }).amountAtFault;

        it('for more than there is, and less than the chain takes', () => {
            expect(blamed({ amountRao: 100n * TAO })).toBe(true);
            expect(blamed({ amountTaoValueRao: 1n })).toBe(true);
        });

        it('for a free-TAO amount that leaves no room for its own fee', () => {
            expect(blamed({ sourceIsFreeTao: true, amountRao: 10n * TAO })).toBe(true);
        });

        it('not for a fee the free TAO cannot cover whatever the amount', () => {
            expect(reasonFor({ feePayerRao: 0n })).toBe('fee_unaffordable');
            expect(blamed({ feePayerRao: 0n })).toBe(false);
        });

        it('not for an empty field, a dust position or a ready trade', () => {
            expect(blamed({ amountRao: 0n })).toBe(false);
            expect(blamed({ sourceIsDust: true })).toBe(false);
            expect(blamed({})).toBe(false);
        });
    });

    it('treats an amount equal to the balance as fundable', () => {
        expect(reasonFor({ amountRao: 10n * TAO })).toBe('ready');
    });
});

describe('holdings not yet known', () => {
    it('says nothing about balances before this account’s holdings land', () => {
        expect(reasonFor({ positionsStatus: 'loading', availableRao: 0n })).toBe(
            'positions_loading'
        );
        expect(reasonFor({ positionsStatus: 'loading', sourceIsDust: true })).toBe(
            'positions_loading'
        );
    });

    it('still names the missing wallet or pair first', () => {
        expect(reasonFor({ positionsStatus: 'loading', canSign: false })).toBe('no_wallet');
        expect(reasonFor({ positionsStatus: 'loading', hasRoute: false })).toBe('no_destination');
    });

    it('is loading until the read lands, and unavailable once it has failed', () => {
        expect(resolvePositionsStatus({ ready: true, failed: true })).toBe('ready');
        expect(resolvePositionsStatus({ ready: false, failed: false })).toBe('loading');
        expect(resolvePositionsStatus({ ready: false, failed: true })).toBe('unavailable');
    });

    it('does not wait on holdings when there is no address to read them from', () => {
        // Without it the token pickers stayed shut for good on a device with no account.
        expect(resolvePositionsStatus({ ready: false, failed: false, noAddress: true })).toBe(
            'ready'
        );
        // The slider still says what is missing first.
        expect(reasonFor({ positionsStatus: 'ready', canSign: false })).toBe('no_wallet');
    });
});

describe('staking permission precedes the amount and quote', () => {
    it.each([
        ['checking', 'staking_checking'],
        ['disabled', 'staking_disabled'],
        ['unavailable', 'staking_unavailable'],
    ] as const)('blocks %s without blaming the amount', (stakingStatus, reason) => {
        expect(
            getSwapCtaState({
                ...ready,
                stakingStatus,
                amountRao: 0n,
                destinationValidatorRequired: true,
            })
        ).toMatchObject({ disabled: true, amountAtFault: false, reason });
    });
    it.each([587, 0])('names blocked SN %i even when only the source is selected', netuid => {
        expect(
            getSwapCtaState({
                ...ready,
                stakingStatus: 'disabled',
                stakingDisabledNetuid: netuid,
                hasRoute: false,
            })
        ).toMatchObject({ label: `Staking disabled in SN ${netuid}`, disabled: true });
    });
});

describe('a swap signed through a route', () => {
    it('prepares free TAO with no transfer funds, while preserving current costs and live safeguards', () => {
        const preparation: SwapCtaInput = {
            ...ready,
            sourceIsFreeTao: true,
            amountWaits: true,
            availableRao: 0n,
            feePayerRao: 0n,
            feeRao: 0n,
            signingRoute: { status: 'ready', words: SIGN_WORDS },
        };
        expect(getSwapCtaState(preparation).reason).toBe('ready');
        for (const [patch, reason] of [
            [{ feeRao: 1n }, 'fee_unaffordable'],
            [{ sourceIsFreeTao: false }, 'insufficient_balance'],
            [{ amountWaits: false }, 'insufficient_balance'],
            [{ signingRoute: { status: 'loading' } }, 'insufficient_balance'],
            [
                { signingRoute: { status: 'refused', label: 'No route', amountAtFault: false } },
                'insufficient_balance',
            ],
            [{ amountTaoValueRao: 1n }, 'below_min_stake'],
            [{ priceLive: false }, 'price_not_live'],
            [{ quoteLoading: true }, 'quote_loading'],
            [{ quoteCurrent: false }, 'quote_stale'],
            [{ relayGate: 'relay_unfunded' }, 'relay_unfunded'],
        ] as const) {
            expect(getSwapCtaState({ ...preparation, ...patch } as SwapCtaInput).reason).toBe(
                reason
            );
        }
    });

    it('adds an immediate routed free-TAO amount to current non-amount costs exactly once', () => {
        const immediate = {
            ...ready,
            sourceIsFreeTao: true,
            amountWaits: false,
            amountRao: 1_000n,
            amountTaoValueRao: 1_000n,
            minStakeRao: 1n,
            availableRao: 1_030n,
            feePayerRao: 1_030n,
            feeRao: 30n,
            signingRoute: { status: 'ready' as const, words: SIGN_WORDS },
        };
        expect(getSwapCtaState(immediate).reason).toBe('ready');
        expect(getSwapCtaState({ ...immediate, feePayerRao: 1_029n }).reason).toBe(
            'fee_unaffordable'
        );
    });

    it('waits for its route after the quote, and names a refusal in its own words', () => {
        expect(getSwapCtaState({ ...ready, signingRoute: { status: 'loading' } })).toMatchObject({
            reason: 'route_loading',
            label: 'Finding the route…',
            disabled: true,
        });
        // The quote still comes first: a route is planned for a frozen trade.
        expect(reasonFor({ quoteLoading: true, signingRoute: { status: 'loading' } })).toBe(
            'quote_loading'
        );
        expect(
            getSwapCtaState({
                ...ready,
                signingRoute: {
                    status: 'refused',
                    label: 'Not enough TAO on Main to pay for this.',
                    amountAtFault: true,
                },
            })
        ).toEqual({
            reason: 'route_unavailable',
            label: 'Not enough TAO on Main to pay for this.',
            disabled: true,
            amountAtFault: true,
        });
    });

    it('says the first step a route signs, in the words of its stage', () => {
        const words = (stage: Parameters<typeof routeSlideWords>[0]) =>
            routeSlideWords(stage, { slide: SWAP_READY_LABEL, release: SWAP_RELEASE_LABEL });
        const label = (stage: Parameters<typeof routeSlideWords>[0]) =>
            getSwapCtaState({ ...ready, signingRoute: { status: 'ready', words: words(stage) } })
                .label;
        expect(label('open-multisig')).toBe('Slide to start approval');
        expect(label('open-step')).toBe('Slide to start approval');
        expect(label('announce')).toBe('Slide to announce');
        expect(label('submit')).toBe('Slide to swap');
    });

    it('holds the account it acts for only to what it pays itself', () => {
        // Fully staked, its proxy paying the fee: nothing of its own is spent besides.
        expect(
            reasonFor({
                feePayerRao: 0n,
                feeRao: 0n,
                signingRoute: { status: 'ready', words: SIGN_WORDS },
            })
        ).toBe('ready');
    });
});

describe('a watched account whose route is being proven', () => {
    it('says it is checking, not that the account is watch-only', () => {
        expect(
            getSwapCtaState({ ...ready, canSign: false, signBlockedBy: 'checking' })
        ).toMatchObject({ reason: 'access_checking', label: 'Checking access…', disabled: true });
    });

    it('says a route that could not be read as such, not as watch-only', () => {
        expect(
            getSwapCtaState({ ...ready, canSign: false, signBlockedBy: 'route_unread' })
        ).toMatchObject({
            reason: 'route_unread',
            label: 'Could not read the route',
            disabled: true,
        });
    });
});

describe('source lock CTA channel', () => {
    it('checks after staking gates and before the positions gate', () => {
        expect(
            reasonFor({
                lockAvailabilityStatus: 'checking',
                positionsStatus: 'loading',
                availableRao: null,
            })
        ).toBe('locks_checking');
        expect(reasonFor({ lockAvailabilityStatus: 'failed', positionsStatus: 'loading' })).toBe(
            'locks_unavailable'
        );
        expect(reasonFor({ lockAvailabilityStatus: 'failed', stakingStatus: 'checking' })).toBe(
            'staking_checking'
        );
    });
    it.each(['off', 'checking', 'failed', 'ready'] as const)(
        'never gates free TAO or amountWaits for %s',
        status => {
            expect(reasonFor({ lockAvailabilityStatus: status, sourceIsFreeTao: true })).toBe(
                'ready'
            );
            expect(
                reasonFor({
                    lockAvailabilityStatus: status,
                    sourceIsFreeTao: true,
                    amountWaits: true,
                    availableRao: 0n,
                    signingRoute: { status: 'ready', words: SIGN_WORDS },
                })
            ).toBe('ready');
        }
    );
    it('reports a locked shortfall as an amount fault, with locked/collateral words', () => {
        expect(
            getSwapCtaState({
                ...ready,
                lockAvailabilityStatus: 'ready',
                availableRao: 10n,
                grossAvailableRao: 15n,
                amountRao: 15n,
                heldCause: 'Stake is locked or held as collateral',
            })
        ).toMatchObject({
            reason: 'insufficient_balance',
            disabled: true,
            amountAtFault: true,
            label: expect.stringMatching(/locked.*collateral/i),
        });
    });
    it('names the held cause, and the exact most outranks it', () => {
        const short = {
            ...ready,
            lockAvailabilityStatus: 'ready' as const,
            availableRao: 10n,
            grossAvailableRao: 15n,
            amountRao: 15n,
            heldCause: 'Stake is locked',
        };
        expect(getSwapCtaState(short).label).toBe('Stake is locked');
        expect(getSwapCtaState({ ...short, planLimitText: 'At most 0.00000001 α' }).label).toBe(
            'At most 0.00000001 α'
        );
    });
    it('says the exact most where the signed plan sells less than the chain allows', () => {
        expect(
            getSwapCtaState({
                ...ready,
                lockAvailabilityStatus: 'ready',
                availableRao: 9n,
                grossAvailableRao: 15n,
                amountRao: 10n,
                planLimitText: 'At most 0.000000009 α',
            })
        ).toMatchObject({
            reason: 'insufficient_balance',
            amountAtFault: true,
            label: 'At most 0.000000009 α',
        });
    });
});

it('names a live Root hold as the cause of a locked shortfall', () => {
    expect(
        getSwapCtaState({
            ...ready,
            lockAvailabilityStatus: 'ready',
            availableRao: 0n,
            grossAvailableRao: 7n,
            rootHoldActive: true,
            amountRao: 7n,
        })
    ).toMatchObject({
        reason: 'insufficient_balance',
        amountAtFault: true,
        label: 'Root stake is still held',
    });
});

describe('what the own key can spend from free TAO', () => {
    const buying = { sourceIsFreeTao: true, feePayerRao: 802_131_256n, feeRao: 945_089n };
    // Testnet block 8369842: free less the fee, and the chain refused the last 500 rao.
    const spendableRao = 802_131_256n - 500n;

    it('waits for what must stay before it says anything of an amount', () => {
        expect(reasonFor({ ...buying, spendableRao: null })).toBe('positions_loading');
        expect(reasonFor({ ...buying, spendableRao: null, amountRao: 0n })).toBe(
            'positions_loading'
        );
    });

    it('says the read failed, not that it is still loading', () => {
        expect(reasonFor({ ...buying, spendableRao: null, spendableFailed: true })).toBe(
            'positions_unavailable'
        );
        expect(
            reasonFor({ ...buying, spendableRao: null, spendableFailed: true, amountRao: 0n })
        ).toBe('positions_unavailable');
    });

    it('fits the amount and the fee into it to the rao, and blames the amount one rao over', () => {
        const exact = spendableRao - buying.feeRao;
        expect(reasonFor({ ...buying, spendableRao, amountRao: exact })).toBe('ready');
        expect(
            getSwapCtaState({ ...ready, ...buying, spendableRao, amountRao: exact + 1n })
        ).toMatchObject({
            reason: 'fee_unaffordable',
            amountAtFault: true,
        });
        // What MAX signed before: it fits free, and the chain refuses it after taking the fee.
        expect(reasonFor({ ...buying, spendableRao, amountRao: 801_186_167n })).toBe(
            'fee_unaffordable'
        );
    });

    it('stops an amount above it even when it fits free', () => {
        expect(
            getSwapCtaState({
                ...ready,
                ...buying,
                availableRao: buying.feePayerRao,
                spendableRao,
                amountRao: spendableRao + 1n,
            })
        ).toMatchObject({ reason: 'insufficient_balance', amountAtFault: true });
    });

    it('counts free alone when a route signs, and leaves other sources alone', () => {
        const atFree = buying.feePayerRao - buying.feeRao;
        expect(reasonFor({ ...buying, amountRao: atFree })).toBe('ready');
        expect(reasonFor({ sourceIsFreeTao: false, spendableRao: null })).toBe('ready');
        expect(reasonFor({ sourceIsFreeTao: false, spendableRao: 0n })).toBe('ready');
    });
});
