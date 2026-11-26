/**
 * Each slider word's cause is decided where the word is made (docs/ui-rules.md, "The signing
 * foot"): the Swap cta, the basket, the claim, the identity, a site's request, an account
 * operation and every attempt's outcome.
 */
import { getSwapCtaState, swapCtaIssue, SWAP_CTA_CAUSE, type SwapCtaInput } from '../swap/cta';
import { basketSliderIssue } from '../basket-buy';
import { claimSliderIssue, claimSlideWords } from '../root-claim';
import { identitySliderIssue } from '../identity-edit';
import { EXPIRED_WORD, siteDirectIssue, siteRoutedIssue } from '../walletconnect/site-slider-words';
import { accountRefreshIssue } from '../account-operation';
import { attemptLine, unconfirmedSentence, UNCONFIRMED_WORD } from '../transaction-copy';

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
const cta = (over: Partial<SwapCtaInput>) => getSwapCtaState({ ...ready, ...over });

describe('the Swap cta', () => {
    it('says a fee on its way as a wait, and one that could not be read as a blocker', () => {
        expect(swapCtaIssue(cta({ feeRao: null, feeLoading: true }))).toEqual({
            word: 'Estimating fee…',
            cause: 'wait',
        });
        expect(swapCtaIssue(cta({ feeRao: null }))).toMatchObject({
            word: 'Fee unavailable',
            cause: 'blocker',
        });
    });

    it('stops a Ledger the direct shield cannot take before anything else', () => {
        expect(cta({ modeUnsupported: true, amountRao: 0n })).toMatchObject({
            reason: 'mode_unsupported',
            label: 'No Direct Shield on Ledger',
            disabled: true,
        });
    });

    it('asks for a relay when an external wallet would sign the direct shield, with its why', () => {
        expect(swapCtaIssue(cta({ directNeedsInApp: true }))).toEqual({
            word: 'Needs a relay',
            cause: 'blocker',
            sentence: "An external wallet can't sign the shield wrapper in time. Turn on a relay.",
            helpTopic: 'swap-mev-shield',
        });
    });

    it('names the minimum the amount falls short of', () => {
        expect(cta({ amountTaoValueRao: 1n, minStakeRao: TAO, minStakeText: '1 τ' }).label).toBe(
            'Minimum stake · 1 τ'
        );
    });

    it('puts a route refusal on the slider, unless the amount is what is wrong', () => {
        const refused = (amountAtFault: boolean) =>
            swapCtaIssue(
                cta({
                    signingRoute: {
                        status: 'refused',
                        label: 'Not enough TAO on X',
                        amountAtFault,
                    },
                })
            );
        expect(refused(false)).toMatchObject({ cause: 'blocker', route: true });
        expect(refused(true)?.route).toBeUndefined();
    });

    it('has a cause for every reason and none for a ready slider', () => {
        expect(swapCtaIssue(cta({}))).toBeNull();
        for (const cause of Object.values(SWAP_CTA_CAUSE)) {
            expect(['blocker', 'wait', 'todo']).toContain(cause);
        }
    });
});

describe('the other screens’ lines', () => {
    it('basket: the Ledger first, then the issue, then what is still to come', () => {
        const issue = { label: 'Returns 40% of a buy' };
        expect(
            basketSliderIssue({ ledgerBlocked: true, issue, pendingLabel: null, checking: false })
        ).toMatchObject({ word: 'No Direct Shield on Ledger', cause: 'blocker' });
        expect(
            basketSliderIssue({ ledgerBlocked: false, issue, pendingLabel: null, checking: false })
        ).toMatchObject({ word: 'Returns 40% of a buy', cause: 'blocker' });
        expect(
            basketSliderIssue({
                ledgerBlocked: false,
                issue: { label: 'Checking relay account…', pending: true },
                pendingLabel: null,
                checking: false,
            })?.cause
        ).toBe('wait');
        expect(
            basketSliderIssue({
                ledgerBlocked: false,
                issue: null,
                pendingLabel: 'Checking the basket…',
                checking: true,
            })?.cause
        ).toBe('wait');
        expect(
            basketSliderIssue({
                ledgerBlocked: false,
                issue: null,
                pendingLabel: 'Enter an amount',
                checking: false,
            })?.cause
        ).toBe('todo');
    });

    it('claim: an empty selection is a to-do, one no call carries a blocker', () => {
        const base = { cannotSign: null, feePending: false, feeFailed: false, retryFee: jest.fn() };
        expect(
            claimSliderIssue({ ...base, verdict: { kind: 'idle', label: 'Nothing to claim yet' } })
        ).toEqual({ word: 'Nothing to claim yet', cause: 'todo' });
        expect(
            claimSliderIssue({ ...base, verdict: { kind: 'blocked', label: 'Too large' } })?.cause
        ).toBe('blocker');
        const all = { kind: 'all', method: {} } as never;
        expect(claimSliderIssue({ ...base, verdict: all, feePending: true })?.cause).toBe('wait');
        expect(claimSliderIssue({ ...base, verdict: all, feeFailed: true })).toMatchObject({
            cause: 'blocker',
            remedy: { hint: 'Tries again' },
        });
        expect(claimSliderIssue({ ...base, verdict: all })).toBeNull();
        expect(claimSlideWords(true).slide).toBe('Slide to claim all');
    });

    it('identity: the byte limit is the word, a loading image a wait', () => {
        const base = {
            cannotSign: null,
            hasAccount: true,
            fieldError: null,
            formatError: null,
            imageIssue: null,
            imageFailed: false,
            eligibility: 'eligible' as const,
            dirty: true,
        };
        expect(identitySliderIssue({ ...base, fieldError: 'Name: max 32 bytes' })).toEqual({
            word: 'Name: max 32 bytes',
            cause: 'blocker',
        });
        expect(identitySliderIssue({ ...base, imageIssue: 'Image: loading' })).toEqual({
            word: 'Loading Image…',
            cause: 'wait',
        });
        expect(identitySliderIssue({ ...base, eligibility: 'checking' })?.cause).toBe('wait');
        expect(identitySliderIssue({ ...base, dirty: false })?.cause).toBe('todo');
        expect(identitySliderIssue(base)).toBeNull();
    });

    it('a site’s request: expired is a blocker, its route being read a wait', () => {
        expect(siteRoutedIssue({ expired: true, planned: true })).toEqual({
            word: EXPIRED_WORD,
            cause: 'blocker',
        });
        expect(siteRoutedIssue({ expired: false, planned: false })?.cause).toBe('wait');
        expect(siteRoutedIssue({ expired: false, planned: true })).toBeNull();
        expect(siteDirectIssue(false)).toBeNull();
    });

    it('an account that could not be refreshed blocks, and a tap reads it again', () => {
        const refresh = jest.fn();
        expect(accountRefreshIssue(refresh)).toMatchObject({
            cause: 'blocker',
            remedy: { press: refresh },
        });
    });
});

describe('an attempt’s outcome', () => {
    it('is a failure or a result not known yet, with its sentence', () => {
        expect(attemptLine('failed', 'Swap failed', 'It failed.', 'swap-fee-payer')).toEqual({
            word: 'Swap failed',
            cause: 'failed',
            sentence: 'It failed.',
            helpTopic: 'swap-fee-payer',
        });
        expect(attemptLine('unconfirmed', UNCONFIRMED_WORD, 'x').cause).toBe('unconfirmed');
    });

    it('says a result not known yet in plain words, and where to check', () => {
        const said = unconfirmedSentence('Transfers in Wallet', 'this transfer');
        expect(said).toContain("hasn't confirmed this transfer yet");
        expect(said).toContain('Check Transfers in Wallet before trying again');
        expect(said).not.toMatch(/land|history/);
    });
});
