import { Metadata, TypeRegistry } from '@polkadot/types';
import type { DispatchError } from '@polkadot/types/interfaces/system';
import { u8aToHex } from '@polkadot/util';
import {
    chainRefusalCopy,
    confirmingMessage,
    describeShieldOutcome,
    describeTransaction,
    fallbackNotificationCopy,
    inFlightAccessibilityLabel,
    landedVerdict,
    lockOperation,
    shieldVerdict,
    storyOfEntry,
    toastTypeOfVerdict,
    transactionStepLabel,
    verdictCopy,
    type TransactionStory,
} from '../transaction-copy';
import {
    formatDispatchErrorForUser,
    loadSubtensorErrorsFromApiResponse,
    setActiveSubtensorErrorScope,
} from '../subtensor-dispatch-errors';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const SWAP: TransactionStory = {
    kind: 'swap',
    amount: { rao: 1_234_500_000_000n, unit: 'τ' },
    from: 'Available TAO',
    to: 'Chutes',
};
const BASKET: TransactionStory = {
    kind: 'basket',
    amount: { rao: 1_500_000_000n, unit: 'τ' },
    from: 'Available TAO',
    to: 'Opentensor basket',
};
const SEND: TransactionStory = {
    kind: 'send',
    amount: { rao: 1_500_000_000n, unit: 'τ' },
    from: 'Main',
    to: '5Abc…wxyz',
};
const LOCK: TransactionStory = {
    kind: 'lock',
    amount: { rao: 1_500_000_000n, unit: 'α' },
    from: 'Main',
    to: 'Chutes',
};

describe('a transaction in words', () => {
    it('names a lock consistently while confirming, in every verdict and on its receipt', () => {
        expect(confirmingMessage(LOCK)).toBe('Confirming lock: 1.5 α from Main to Chutes');
        expect(verdictCopy(LOCK, 'confirmed')).toEqual({
            toast: 'Lock confirmed: 1.5 α from Main to Chutes',
            title: 'Lock confirmed',
            body: 'Locked 1.5 α from Main to Chutes.',
        });
        expect(verdictCopy(LOCK, 'did_not_happen', 'Stake unavailable.')).toEqual({
            toast: 'Lock did not happen: 1.5 α from Main to Chutes. Stake unavailable.',
            title: 'Lock did not happen',
            body: '1.5 α from Main to Chutes. Stake unavailable.',
        });
        expect(verdictCopy(LOCK, 'unknown')).toEqual({
            toast: 'Could not confirm lock: 1.5 α from Main to Chutes. Check Activity before retrying.',
            title: 'Could not confirm lock',
            body: '1.5 α from Main to Chutes. Check Activity before retrying.',
        });
        expect(fallbackNotificationCopy(LOCK)).toEqual({
            title: 'Lock sent',
            body: '1.5 α from Main to Chutes — open the app to see the result.',
        });
        expect(
            inFlightAccessibilityLabel('lock', describeTransaction(LOCK), 'accepted', true)
        ).toBe('Lock in progress: 1.5 α from Main to Chutes. Accepted by node');
    });

    it('names a lock that only moves or switches its mode by what it did, resumed alike', () => {
        const move: TransactionStory = {
            ...LOCK,
            amount: null,
            to: 'Opentensor',
            lockStep: 'move',
        };
        expect(verdictCopy(move, 'confirmed')).toEqual({
            toast: 'Lock moved: Main lock to Opentensor',
            title: 'Lock moved',
            body: 'Moved Main lock to Opentensor.',
        });
        expect(fallbackNotificationCopy(move).title).toBe('Lock move sent');
        const mode: TransactionStory = { ...LOCK, amount: null, to: 'Perpetual', lockStep: 'mode' };
        expect(verdictCopy(mode, 'confirmed').body).toBe('Switched Main lock to perpetual.');
        expect(verdictCopy(mode, 'did_not_happen').title).toBe('Lock mode was not switched');
        const both: TransactionStory = {
            ...LOCK,
            amount: null,
            to: 'Opentensor, perpetual',
            lockStep: 'move-mode',
        };
        expect(verdictCopy(both, 'confirmed')).toEqual({
            toast: 'Lock moved and switched: Main lock to Opentensor, perpetual',
            title: 'Lock moved and switched',
            body: 'Moved Main lock to Opentensor, perpetual.',
        });
        for (const story of [move, mode, both]) {
            const restored = storyOfEntry({
                kind: 'lock',
                summary: {
                    operation: lockOperation(story.lockStep),
                    sourceLabel: story.from,
                    destLabel: story.to,
                    amountRao: null,
                    amountUnit: 'α',
                    outputRao: null,
                },
            });
            expect(restored).toEqual(story);
        }
    });

    it('names the amount it moves, exactly, and both ends', () => {
        expect(describeTransaction(SWAP)).toBe('1,234.5 τ from Available TAO to Chutes');
        expect(describeTransaction(SEND)).toBe('1.5 τ from Main to 5Abc…wxyz');
        // Every rao of it: a figure that is only read is never rounded into another one.
        expect(describeTransaction({ ...SEND, amount: { rao: 83_649n, unit: 'τ' } })).toBe(
            '0.000083649 τ from Main to 5Abc…wxyz'
        );
    });

    it('says what is being confirmed while it is', () => {
        expect(confirmingMessage(SWAP)).toBe(
            'Confirming swap: 1,234.5 τ from Available TAO to Chutes'
        );
        expect(confirmingMessage(SEND)).toBe('Confirming transfer: 1.5 τ from Main to 5Abc…wxyz');
    });

    it('tells a confirmed transaction what it did, on screen and on the lock screen', () => {
        expect(verdictCopy(SWAP, 'confirmed')).toEqual({
            toast: 'Swap confirmed: 1,234.5 τ from Available TAO to Chutes',
            title: 'Swap confirmed',
            body: 'Swapped 1,234.5 τ from Available TAO to Chutes.',
        });
        expect(verdictCopy(SEND, 'confirmed')).toEqual({
            toast: 'Transfer confirmed: 1.5 τ from Main to 5Abc…wxyz',
            title: 'Transfer confirmed',
            body: 'Sent 1.5 τ from Main to 5Abc…wxyz.',
        });
    });

    it('names bad news by its kind and gives the reason with the transaction', () => {
        expect(verdictCopy(SEND, 'did_not_happen', 'Insufficient balance.')).toEqual({
            // How it ended is read in words, not only in the toast's red.
            toast: 'Transfer did not happen: 1.5 τ from Main to 5Abc…wxyz. Insufficient balance.',
            title: 'Transfer did not happen',
            body: '1.5 τ from Main to 5Abc…wxyz. Insufficient balance.',
        });
        // "Could not tell" is never said as "did not happen": that invites a second copy.
        expect(verdictCopy(SWAP, 'unknown')).toEqual({
            toast: 'Could not confirm swap: 1,234.5 τ from Available TAO to Chutes. Check Activity before retrying.',
            title: 'Could not confirm swap',
            body: '1,234.5 τ from Available TAO to Chutes. Check Activity before retrying.',
        });
    });

    it('reads an encrypted swap’s outcome as one of the three verdicts', () => {
        expect(shieldVerdict({ status: 'executed' })).toBe('confirmed');
        expect(shieldVerdict({ status: 'undetermined' })).toBe('unknown');
        expect(shieldVerdict({ status: 'wrapper_never_landed' })).toBe('did_not_happen');
        expect(shieldVerdict({ status: 'trade_failed', message: 'Slippage' })).toBe(
            'did_not_happen'
        );
        expect(describeShieldOutcome({ status: 'trade_failed', message: 'Slippage' }, 'swap')).toBe(
            'Slippage'
        );
    });

    it('says a receipt went out, by its kind', () => {
        expect(fallbackNotificationCopy(SEND)).toEqual({
            title: 'Transfer sent',
            body: '1.5 τ from Main to 5Abc…wxyz — open the app to see the result.',
        });
        expect(fallbackNotificationCopy(SWAP).title).toBe('Swap sent');
        expect(fallbackNotificationCopy(BASKET).title).toBe('Basket buy sent');
    });

    it('names a basket buy in every verdict, never a swap', () => {
        expect(verdictCopy(BASKET, 'confirmed')).toEqual({
            toast: 'Basket buy confirmed: 1.5 τ from Available TAO to Opentensor basket',
            title: 'Basket buy confirmed',
            body: 'Bought 1.5 τ from Available TAO to Opentensor basket.',
        });
        expect(verdictCopy(BASKET, 'did_not_happen').title).toBe('Basket buy did not happen');
        expect(verdictCopy(BASKET, 'unknown').title).toBe('Could not confirm basket buy');
        for (const status of [
            'wrapper_never_landed',
            'wrapper_landed_trade_did_not',
            'undetermined',
        ] as const) {
            const line = describeShieldOutcome({ status }, 'basket');
            expect(line).toContain('basket buy');
            expect(line).not.toContain('swap');
        }
        expect(describeShieldOutcome({ status: 'executed' }, 'basket')).toBe(
            'Basket buy confirmed'
        );
    });
});

describe('the steps', () => {
    it('are named alike for both kinds, and a connected wallet’s signature is a wait', () => {
        expect(transactionStepLabel('signing', true)).toBe('Signing transaction…');
        expect(transactionStepLabel('signing', false)).toBe('Waiting for approval…');
        expect(transactionStepLabel('accepted', true)).toBe('Accepted by node');
        expect(transactionStepLabel('verifying', true)).toBe('Verifying…');
    });

    it('are read out with the transaction for one found in the air', () => {
        expect(
            inFlightAccessibilityLabel('swap', describeTransaction(SWAP), 'accepted', true)
        ).toBe('Swap in progress: 1,234.5 τ from Available TAO to Chutes. Accepted by node');
    });
});

describe('a journal entry’s story', () => {
    const summary = {
        operation: 'transfer',
        sourceLabel: 'Main',
        destLabel: '5Abc…wxyz',
        amountRao: '1500000000',
        outputRao: null,
    };

    it('names its amount when the unit was kept with it', () => {
        expect(storyOfEntry({ kind: 'send', summary: { ...summary, amountUnit: 'τ' } })).toEqual(
            SEND
        );
    });

    it('restores a lock’s kind, amount and unit for its resumed verdict', () => {
        const restored = storyOfEntry({
            kind: 'lock',
            summary: {
                ...summary,
                operation: 'lock stake',
                destLabel: 'Chutes',
                amountUnit: 'α',
            },
        });
        expect(restored).toEqual(LOCK);
        expect(verdictCopy(restored, 'confirmed')).toEqual(verdictCopy(LOCK, 'confirmed'));
    });

    it('names no amount for an entry from before units were kept, or a malformed one', () => {
        expect(storyOfEntry({ kind: 'swap', summary }).amount).toBeNull();
        expect(
            storyOfEntry({
                kind: 'send',
                summary: { ...summary, amountRao: '1.5', amountUnit: 'τ' },
            }).amount
        ).toBeNull();
        expect(describeTransaction(storyOfEntry({ kind: 'swap', summary }))).toBe(
            'from Main to 5Abc…wxyz'
        );
    });
});

describe('a route that landed short of running its call', () => {
    it('an opened multisig and an announcement are said as waiting, never as confirmed', () => {
        expect(verdictCopy(SEND, 'opened')).toEqual({
            toast: 'Transfer awaits approvals: 1.5 τ from Main to 5Abc…wxyz. It runs once enough signatories approve.',
            title: 'Transfer awaits approvals',
            body: '1.5 τ from Main to 5Abc…wxyz. It runs once enough signatories approve.',
        });
        expect(verdictCopy(SWAP, 'announced')).toMatchObject({
            title: 'Swap announced',
            body: expect.stringMatching(/once its delay has passed\.$/),
        });
        for (const verdict of ['opened', 'announced'] as const) {
            expect(verdictCopy(BASKET, verdict).title).not.toMatch(/confirmed/i);
        }
    });

    it('a deposit a route met short is said in a route’s words only', () => {
        const short = {
            dispatchSuccess: false as const,
            message: 'raw',
            errorName: 'Balances.InsufficientBalance',
        };
        expect(landedVerdict(short, true)).toEqual({
            verdict: 'did_not_happen',
            reason: 'The account it ran as did not hold enough free TAO for it, a deposit included.',
        });
        // Not routed: the transaction keeps its own words.
        expect(landedVerdict(short, false)).toEqual({ verdict: 'did_not_happen', reason: 'raw' });
    });

    it('a waiting call is news, not a success and not a failure', () => {
        expect(toastTypeOfVerdict('confirmed')).toBe('success');
        expect(toastTypeOfVerdict('opened')).toBe('info');
        expect(toastTypeOfVerdict('announced')).toBe('info');
        expect(toastTypeOfVerdict('did_not_happen')).toBe('error');
        expect(toastTypeOfVerdict('unknown')).toBe('error');
    });

    it('a routed landing says what its route left, and a refusal in the pallet’s own words', () => {
        expect(landedVerdict({ dispatchSuccess: true }, true)).toEqual({ verdict: 'confirmed' });
        expect(landedVerdict({ dispatchSuccess: true, routedEffect: 'opened' }, true)).toEqual({
            verdict: 'opened',
        });
        expect(landedVerdict({ dispatchSuccess: true, routedEffect: 'announced' }, true)).toEqual({
            verdict: 'announced',
        });
        expect(
            landedVerdict(
                { dispatchSuccess: false, message: 'raw', errorName: 'Proxy.NotProxy' },
                true
            )
        ).toEqual({
            verdict: 'did_not_happen',
            reason: 'This account is no longer a proxy of that account.',
        });
        expect(
            landedVerdict(
                { dispatchSuccess: false, message: 'Balance too low', errorName: 'Balances.X' },
                true
            )
        ).toEqual({ verdict: 'did_not_happen', reason: 'Balance too low' });
    });

    it('an unrouted landing keeps the verdict it has always had', () => {
        expect(landedVerdict({ dispatchSuccess: true, routedEffect: 'opened' }, false)).toEqual({
            verdict: 'confirmed',
        });
        expect(
            landedVerdict(
                { dispatchSuccess: false, message: 'raw', errorName: 'Proxy.NotProxy' },
                false
            )
        ).toEqual({ verdict: 'did_not_happen', reason: 'raw' });
    });
});

describe('lock and availability refusals named by metadata', () => {
    const registry = new TypeRegistry();
    const metadata = new Metadata(registry, u8aToHex(subtensorMetadata479()));
    registry.setMetadata(metadata);
    const pallet = metadata.asLatest.pallets.find(
        candidate => candidate.name.toString() === 'SubtensorModule'
    )!;
    const errors = metadata.asLatest.lookup.getSiType(pallet.errors.unwrap().type).def.asVariant;
    const dispatchError = (name: string): { index: number; error: DispatchError } => {
        const index = errors.variants
            .find(variant => variant.name.toString() === name)!
            .index.toNumber();
        return {
            index,
            error: registry.createType('DispatchError', {
                Module: {
                    index: pallet.index.toNumber(),
                    error: u8aToHex(new Uint8Array([index, 0, 0, 0])),
                },
            }) as unknown as DispatchError,
        };
    };

    afterEach(() => setActiveSubtensorErrorScope(null));

    it.each([
        [
            'StakeUnavailable',
            'That stake is locked or held as collateral — only the available part can leave this subnet.',
        ],
        ['RootStakeLocked', 'That root stake is still in its hold period. Try again once it ends.'],
        [
            'LockHotkeyMismatch',
            'This subnet’s lock is on another validator. Move the lock to the chosen validator first.',
        ],
        ['InsufficientStakeForLock', 'There is not enough stake on this subnet for that lock.'],
        ['NoExistingLock', 'There is no existing lock on this subnet.'],
    ])('%s has the same words without a backend table on every network', (name, sentence) => {
        expect(chainRefusalCopy('SubtensorModule', name)).toEqual({
            sentence,
            verdict: 'did_not_happen',
            race: false,
        });
        for (const scope of [
            null,
            { generation: 1, genesisHash: 'testnet-genesis', backendIdentity: 'none' },
            { generation: 2, genesisHash: 'custom-genesis', backendIdentity: 'none' },
        ]) {
            setActiveSubtensorErrorScope(scope);
            expect(
                formatDispatchErrorForUser(dispatchError(name).error, pallet.index.toNumber())
            ).toEqual({ message: sentence, errorName: `SubtensorModule.${name}` });
        }
    });

    it('keeps Finney’s backend description ahead of the metadata fallback', () => {
        const { index, error } = dispatchError('StakeUnavailable');
        setActiveSubtensorErrorScope({
            generation: 1,
            genesisHash: 'finney-genesis',
            backendIdentity: 'finney-api',
        });
        loadSubtensorErrorsFromApiResponse([
            { index, error: 'StakeUnavailable', description: 'Backend stake refusal.' },
        ]);
        expect(formatDispatchErrorForUser(error, pallet.index.toNumber())).toEqual({
            message: 'Backend stake refusal.',
            errorName: 'StakeUnavailable',
        });
    });

    it('leaves unrelated errors uncovered', () => {
        expect(chainRefusalCopy('SubtensorModule', 'NotEnoughStakeToWithdraw')).toBeNull();
        expect(chainRefusalCopy('OtherPallet', 'StakeUnavailable')).toBeNull();
    });
});

describe('an operation on the account itself', () => {
    const ADD: TransactionStory = {
        kind: 'identity',
        amount: null,
        from: 'Treasury',
        to: 'Staking proxy 5Abc…wxyz',
        change: 'add-proxy',
    };

    it('is named by the operation, not by its journal kind', () => {
        expect(confirmingMessage(ADD)).toBe(
            'Confirming proxy: Staking proxy 5Abc…wxyz for Treasury'
        );
        expect(verdictCopy(ADD, 'confirmed')).toEqual({
            toast: 'Proxy added: Staking proxy 5Abc…wxyz for Treasury',
            title: 'Proxy added',
            body: 'Added Staking proxy 5Abc…wxyz for Treasury.',
        });
        expect(verdictCopy(ADD, 'did_not_happen', 'It was refused.').title).toBe(
            'Proxy was not added'
        );
        expect(verdictCopy({ ...ADD, change: 'kill-pure' }, 'unknown').title).toBe(
            'Could not confirm the pure proxy removal'
        );
        expect(fallbackNotificationCopy({ ...ADD, change: 'create-pure' }).title).toBe(
            'Pure proxy submitted'
        );
    });

    it('a journal entry carries it through; one this build cannot read keeps the kind’s words', () => {
        const summary = {
            operation: 'add proxy',
            sourceLabel: 'Treasury',
            destLabel: 'Staking proxy 5Abc…wxyz',
            amountRao: null,
            outputRao: null,
        };
        expect(
            storyOfEntry({ kind: 'identity', summary, accountChange: 'add-proxy' })
        ).toMatchObject({ change: 'add-proxy' });
        const later = storyOfEntry({
            kind: 'identity',
            summary,
            accountChange: 'rotate-keys' as never,
        });
        expect(later.change).toBeUndefined();
        expect(verdictCopy(later, 'confirmed').title).toBe('Identity updated');
    });
});
