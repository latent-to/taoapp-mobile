import {
    createInitialSwapState,
    editedAmount,
    prefillAfterAccountSwitch,
    resolveFillMax,
    swapReducer,
    type SwapAction,
    type SwapState,
} from '../swap/reducer';
import { FREE_TAO_SIDE, netuidSide } from '../swap/sides';
import { DEFAULT_SLIPPAGE_PERCENT } from '../swap/slippage';
import { ROOT_NETUID, type SwapSnapshot } from '../swap/types';

const snapshot = { quoteKey: 'k', takenAt: 1 } as unknown as SwapSnapshot;

const withSnapshot = (state: SwapState): SwapState =>
    swapReducer(state, { type: 'freezeSnapshot', snapshot });

describe('opening on everything', () => {
    const seller = '5Seller';
    const sell = { source: netuidSide(5), dest: FREE_TAO_SIDE, fillMaxFor: seller };
    const ready = {
        fillMaxFor: seller,
        address: seller,
        tradeInFlight: false,
        balanceLive: true,
        minStakeKnown: true,
        availableRao: 1_000_000_001n,
    };

    it('is asked only by a request that names the account', () => {
        expect(createInitialSwapState(sell).fill?.account).toBe(seller);
        expect(createInitialSwapState({ source: netuidSide(5) }).fill).toBeNull();
        expect(createInitialSwapState().fill).toBeNull();
    });

    it('arrives with a reset and goes with the next one', () => {
        const asked = swapReducer(createInitialSwapState(), { type: 'reset', prefill: sell });
        expect(asked.fill?.account).toBe(seller);
        expect(swapReducer(asked, { type: 'reset' }).fill).toBeNull();
    });

    // A frozen tab learns of an account switch as it thaws, in the commit the request lands in:
    // both start the trade over, in either order, and the request must come out of it standing.
    it('survives the account reset that lands with the request', () => {
        const thawed = swapReducer(
            swapReducer(createInitialSwapState(), { type: 'reset', prefill: sell }),
            { type: 'reset', prefill: sell }
        );
        expect(resolveFillMax({ ...ready, fillMaxFor: thawed.fill?.account ?? null })).toBe('fill');
    });

    it.each<[string, SwapAction]>([
        ['an amount', { type: 'setAmount', value: '1' }],
        ['a receive amount', { type: 'setOutputAmount', value: '1' }],
        ['another side', { type: 'setSide', which: 'source', side: netuidSide(7), amount: '' }],
        ['new sides', { type: 'setSides', sides: { source: netuidSide(7), dest: FREE_TAO_SIDE } }],
        ['a flip', { type: 'flip', positions: [], hasFreeTao: true }],
        ['a drop', { type: 'dropFillMax' }],
    ])('ends once %s is written', (_name, action) => {
        expect(swapReducer(createInitialSwapState(sell), action).fill).toBeNull();
    });

    it('carries a share asked for while the figure loads, filled by the same request', () => {
        const asked = swapReducer(createInitialSwapState(), {
            type: 'requestFill',
            account: seller,
            percent: 25,
        });
        expect(asked).toMatchObject({ fill: { account: seller, percent: 25 } });
        // Typing first ends it, as it ends an opening on everything.
        expect(swapReducer(asked, { type: 'setAmount', value: '1' }).fill).toBeNull();
        // An opening on everything is the whole of it.
        expect(createInitialSwapState(sell).fill?.percent).toBe(100);
    });

    it('does not follow the sides onto another account', () => {
        expect(resolveFillMax({ ...ready, address: '5Other' })).toBe('drop');
        expect(resolveFillMax({ ...ready, address: null })).toBe('drop');
    });

    it('is asked once: back on the account that left, only the sides return', () => {
        const away = prefillAfterAccountSwitch(sell, seller, false);
        expect(away.askerLeft).toBe(true);
        expect(createInitialSwapState(away.prefill).fill).toBeNull();
        expect(createInitialSwapState(away.prefill).source).toEqual(netuidSide(5));

        const back = prefillAfterAccountSwitch(sell, '5Other', away.askerLeft);
        expect(back.askerLeft).toBe(true);
        expect(createInitialSwapState(back.prefill).fill).toBeNull();
        expect(createInitialSwapState(back.prefill).source).toEqual(netuidSide(5));
    });

    it('still fills when the switch was onto the account that asked', () => {
        const thaw = prefillAfterAccountSwitch(sell, '5Other', false);
        expect(thaw.askerLeft).toBe(false);
        expect(createInitialSwapState(thaw.prefill).fill?.account).toBe(seller);
    });

    it('leaves a switch with no request as it was', () => {
        expect(prefillAfterAccountSwitch(undefined, seller, false)).toEqual({
            prefill: undefined,
            askerLeft: false,
        });
        const plain = { source: netuidSide(5), dest: FREE_TAO_SIDE };
        expect(prefillAfterAccountSwitch(plain, null, false).prefill).toBe(plain);
    });

    it('fills only once the balance and the minimum stake are read', () => {
        expect(resolveFillMax(ready)).toBe('fill');
        expect(resolveFillMax({ ...ready, balanceLive: false })).toBe('wait');
        expect(resolveFillMax({ ...ready, minStakeKnown: false })).toBe('wait');
    });

    it('never fills under a trade in the air, or from nothing', () => {
        expect(resolveFillMax({ ...ready, tradeInFlight: true })).toBe('drop');
        expect(resolveFillMax({ ...ready, tradeInFlight: true, balanceLive: false })).toBe('drop');
        expect(resolveFillMax({ ...ready, availableRao: 0n })).toBe('drop');
    });

    it('does nothing when nothing was asked', () => {
        expect(resolveFillMax({ ...ready, fillMaxFor: null })).toBe('none');
    });

    describe('a fill sized before the state moved on', () => {
        const fill = {
            type: 'fillMax',
            account: seller,
            source: netuidSide(5),
            value: '7',
        } as const;

        it('fills the request it was sized for, once', () => {
            const filled = swapReducer(createInitialSwapState(sell), fill);
            expect(filled.amountInput).toBe('7');
            expect(filled.lastEditedField).toBe('input');
            expect(filled.fill).toBeNull();
        });

        it('does not land on a form reset under it, in either order', () => {
            const after = swapReducer(createInitialSwapState(sell), { type: 'reset' });
            expect(swapReducer(after, fill).amountInput).toBe('');
            const before = swapReducer(swapReducer(createInitialSwapState(sell), fill), {
                type: 'reset',
            });
            expect(before.amountInput).toBe('');
        });

        it('does not land on another account, or another subnet of a newer request', () => {
            const other = createInitialSwapState({ ...sell, fillMaxFor: '5Other' });
            expect(swapReducer(other, fill).amountInput).toBe('');
            const newer = createInitialSwapState({ ...sell, source: netuidSide(7) });
            expect(swapReducer(newer, fill).amountInput).toBe('');
            expect(swapReducer(newer, fill).fill?.account).toBe(seller);
        });

        it('does not overwrite what was typed first', () => {
            const typed = swapReducer(createInitialSwapState(sell), {
                type: 'setAmount',
                value: '5',
            });
            expect(swapReducer(typed, fill).amountInput).toBe('5');
        });
    });
});

describe('createInitialSwapState', () => {
    it('opens on Available TAO into Root without a prefill', () => {
        const state = createInitialSwapState();
        expect(state.source).toEqual(FREE_TAO_SIDE);
        expect(state.dest).toEqual(netuidSide(ROOT_NETUID));
        expect(state.hadPrefill).toBe(false);
    });

    it('records that a From was prefilled', () => {
        const state = createInitialSwapState({ source: netuidSide(5), dest: FREE_TAO_SIDE });
        expect(state.hadPrefill).toBe(true);
        expect(state.source).toEqual(netuidSide(5));
    });

    it('does not count a destination-only prefill as a From', () => {
        expect(createInitialSwapState({ dest: netuidSide(5) }).hadPrefill).toBe(false);
    });
});

describe('route changes', () => {
    it('keeps the pay amount on screen when a token is picked, and recomputes the other side', () => {
        let state = createInitialSwapState();
        state = swapReducer(state, { type: 'setAmount', value: '5' });
        state = swapReducer(state, { type: 'setOutputAmount', value: '9' });
        // The form hands over what the pay field shows — here, the computed 4.2.
        state = swapReducer(state, {
            type: 'setSide',
            which: 'dest',
            side: netuidSide(7),
            amount: '4.2',
        });
        expect(state.amountInput).toBe('4.2');
        expect(state.outputInput).toBe('');
        expect(state.lastEditedField).toBe('input');
    });

    it('drops the amount when picking Available TAO to receive pushes the paying side over', () => {
        // Paying 100 TAO into SN5, then choosing TAO to receive: the sides swap — a flip the
        // user did not name — and 100 would silently become 100 SN5 alpha.
        let state = createInitialSwapState({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
        state = swapReducer(state, { type: 'setAmount', value: '100' });
        state = swapReducer(state, {
            type: 'setSide',
            which: 'dest',
            side: FREE_TAO_SIDE,
            amount: '100',
        });
        expect(state.source).toEqual(netuidSide(5));
        expect(state.dest).toEqual(FREE_TAO_SIDE);
        expect(state.amountInput).toBe('');
    });

    it('keeps the amount when the paying side is the one the user picked', () => {
        let state = createInitialSwapState({ source: netuidSide(5), dest: FREE_TAO_SIDE });
        state = swapReducer(state, {
            type: 'setSide',
            which: 'source',
            side: netuidSide(7),
            amount: '3',
        });
        expect(state.amountInput).toBe('3');
    });

    it('does not cut the carried amount down to what the new pair can fund', () => {
        const state = swapReducer(createInitialSwapState(), {
            type: 'setSide',
            which: 'dest',
            side: netuidSide(7),
            amount: '1000000',
        });
        expect(state.amountInput).toBe('1000000');
    });

    it('flips the amounts with their tokens, and the typed field stays authoritative', () => {
        // Paying 5 TAO into Root: the 5 was typed into the pay field. Flipped, the trade
        // sells Root for TAO — the 5 travels with its token to the receive side, the
        // authority follows it, and the quote recomputes the new pay. The web swap and
        // the extension flip exactly this way.
        let state = createInitialSwapState();
        state = swapReducer(state, { type: 'setAmount', value: '5' });
        state = swapReducer(state, { type: 'setDestHotkey', hotkey: 'A' });
        state = swapReducer(state, { type: 'setSlippage', percent: 1 });
        state = withSnapshot(state);
        state = swapReducer(state, {
            type: 'flip',
            positions: [{ netuid: ROOT_NETUID, stake: 5 }],
            hasFreeTao: true,
        });
        expect(state.source).toEqual(netuidSide(ROOT_NETUID));
        expect(state.dest).toEqual(FREE_TAO_SIDE);
        expect(state.amountInput).toBe('');
        expect(state.outputInput).toBe('5');
        expect(state.lastEditedField).toBe('output');
        // The pair's own derivations still reset: validators and the review — while the
        // slippage preference, a taste rather than a pair's figure, rides along.
        expect(state.destHotkey).toBe('');
        expect(state.slippage).toBe(1);
        expect(state.snapshot).toBeNull();
    });

    it('flips a receive-side figure back into the pay field', () => {
        let state = createInitialSwapState();
        state = swapReducer(state, { type: 'setOutputAmount', value: '7' });
        state = swapReducer(state, {
            type: 'flip',
            positions: [{ netuid: ROOT_NETUID, stake: 5 }],
            hasFreeTao: true,
        });
        expect(state.amountInput).toBe('7');
        expect(state.outputInput).toBe('');
        expect(state.lastEditedField).toBe('input');
    });

    it('is a no-op on a same-subnet pair, whose flip is the same pair', () => {
        // SN5→SN5 flips into a value-equal pair of fresh objects; treated as a change it
        // would swap the amounts and drop the chosen validator under an unchanged screen.
        let state = createInitialSwapState({ source: netuidSide(5), dest: netuidSide(5) });
        state = swapReducer(state, { type: 'setAmount', value: '3' });
        state = swapReducer(state, { type: 'setDestHotkey', hotkey: 'B' });
        const after = swapReducer(state, {
            type: 'flip',
            positions: [{ netuid: 5, stake: 9 }],
            hasFreeTao: true,
        });
        expect(after).toBe(state);
    });

    it('is a no-op when no viable flip exists', () => {
        // No positions and no free TAO on the flipped side: smartFlip returns the same
        // sides, and the amounts must not swap into a form that did not change.
        let state = createInitialSwapState();
        state = swapReducer(state, { type: 'setAmount', value: '5' });
        const after = swapReducer(state, { type: 'flip', positions: [], hasFreeTao: false });
        expect(after).toBe(state);
    });

    it('keeps the percentage across a route change', () => {
        let state = createInitialSwapState();
        state = swapReducer(state, { type: 'setSlippage', percent: 1 });
        state = swapReducer(state, {
            type: 'setSide',
            which: 'dest',
            side: netuidSide(7),
            amount: '',
        });
        expect(state.slippage).toBe(1);
    });

    it('clears chosen validators when the route changes', () => {
        let state = createInitialSwapState();
        state = swapReducer(state, { type: 'setDestHotkey', hotkey: 'A' });
        state = swapReducer(state, { type: 'setSourceHotkey', hotkey: 'B' });
        state = swapReducer(state, {
            type: 'setSide',
            which: 'dest',
            side: netuidSide(7),
            amount: '',
        });
        expect(state.destHotkey).toBe('');
        expect(state.sourceHotkey).toBe('');
    });

    it('is a no-op when the chosen side is already selected', () => {
        const state = swapReducer(createInitialSwapState(), {
            type: 'setSide',
            which: 'source',
            side: FREE_TAO_SIDE,
            amount: '',
        });
        expect(state.source).toEqual(FREE_TAO_SIDE);
        expect(state.dest).toEqual(netuidSide(ROOT_NETUID));
    });

    it('flips through the liquidity-aware helper', () => {
        const state = swapReducer(createInitialSwapState(), {
            type: 'flip',
            positions: [{ netuid: ROOT_NETUID, stake: 5 }],
            hasFreeTao: true,
        });
        expect(state.source).toEqual(netuidSide(ROOT_NETUID));
        expect(state.dest).toEqual(FREE_TAO_SIDE);
    });
});

describe('amount entry', () => {
    it('remembers which field was typed in, and empties the one it computes', () => {
        let state = swapReducer(createInitialSwapState(), { type: 'setAmount', value: '1' });
        expect(state.lastEditedField).toBe('input');
        expect(state.outputInput).toBe('');
        state = swapReducer(state, { type: 'setOutputAmount', value: '2' });
        expect(state.lastEditedField).toBe('output');
        expect(state.amountInput).toBe('');
    });

    it('leaves nothing behind when the receive field is emptied', () => {
        // Type 123 to pay, move to the receive field, delete it to the last digit: with no
        // figure to compute from, the pay field has nothing to show and the trade is for
        // nothing. The old 123 must not come back from under the computed value.
        let state = swapReducer(createInitialSwapState(), { type: 'setAmount', value: '123' });
        state = swapReducer(state, { type: 'setOutputAmount', value: '4' });
        state = swapReducer(state, { type: 'setOutputAmount', value: '' });
        expect(state.amountInput).toBe('');
        expect(state.outputInput).toBe('');
        expect(editedAmount(state)).toBe('');
    });
});

describe('snapshot invalidation', () => {
    const mutations: Array<[string, Parameters<typeof swapReducer>[1]]> = [
        ['an amount', { type: 'setAmount', value: '2' }],
        ['an output amount', { type: 'setOutputAmount', value: '2' }],
        ['slippage', { type: 'setSlippage', percent: 5 }],
        ['MEV', { type: 'setMevMode', mode: 'off' }],
        ['allow partial', { type: 'setAllowPartial', enabled: true }],
        ['the validator preference', { type: 'setUseRecommendedValidator', enabled: false }],
        ['use all positions', { type: 'setUseAllPositions', enabled: true }],
        ['the destination validator', { type: 'setDestHotkey', hotkey: 'A' }],
        ['the source position', { type: 'setSourceHotkey', hotkey: 'B' }],
        ['a side', { type: 'setSide', which: 'dest', side: netuidSide(7), amount: '' }],
    ];

    it.each(mutations)('drops the frozen snapshot when %s changes', (_label, action) => {
        const state = swapReducer(withSnapshot(createInitialSwapState()), action);
        expect(state.snapshot).toBeNull();
    });

    it('keeps the snapshot until something actually changes', () => {
        expect(withSnapshot(createInitialSwapState()).snapshot).toBe(snapshot);
    });

    it('returns the same object when invalidating an already-empty snapshot', () => {
        const state = createInitialSwapState();
        expect(swapReducer(state, { type: 'invalidateSnapshot' })).toBe(state);
    });
});

describe('mutually exclusive choices', () => {
    it('drops a hand-picked validator when the recommendation is turned back on', () => {
        let state = swapReducer(createInitialSwapState(), {
            type: 'setUseRecommendedValidator',
            enabled: false,
        });
        state = swapReducer(state, { type: 'setDestHotkey', hotkey: 'A' });
        state = swapReducer(state, { type: 'setUseRecommendedValidator', enabled: true });
        expect(state.destHotkey).toBe('');
    });

    it('drops a chosen source position when every position is used instead', () => {
        let state = swapReducer(createInitialSwapState(), { type: 'setSourceHotkey', hotkey: 'B' });
        state = swapReducer(state, { type: 'setUseAllPositions', enabled: true });
        expect(state.sourceHotkey).toBe('');
    });
});

describe('reset', () => {
    it('returns to a clean form and keeps the stored slippage', () => {
        let state = swapReducer(createInitialSwapState(), { type: 'setAmount', value: '9' });
        state = swapReducer(state, { type: 'setSlippage', percent: 1 });
        state = swapReducer(state, { type: 'reset' });
        expect(state.amountInput).toBe('');
        expect(state.slippage).toBe(1);
    });

    it('starts the next trade on the slippage it is handed — the stored one', () => {
        let state = swapReducer(createInitialSwapState(), { type: 'setSlippage', percent: 5 });
        state = swapReducer(state, { type: 'reset', slippage: 1 });
        expect(state.slippage).toBe(1);
    });

    it('keeps the current slippage when the reset hands it nothing', () => {
        let state = swapReducer(createInitialSwapState(), { type: 'setSlippage', percent: 5 });
        state = swapReducer(state, { type: 'reset' });
        expect(state.slippage).toBe(5);
        expect(createInitialSwapState().slippage).toBe(DEFAULT_SLIPPAGE_PERCENT);
    });

    it('applies a new prefill', () => {
        const state = swapReducer(createInitialSwapState(), {
            type: 'reset',
            prefill: { source: netuidSide(3), dest: FREE_TAO_SIDE },
        });
        expect(state.source).toEqual(netuidSide(3));
        expect(state.hadPrefill).toBe(true);
    });
});

it('keeps opening MAX pending while source locks are unknown and drops it on failed reads', () => {
    const input = {
        fillMaxFor: 'a',
        address: 'a',
        tradeInFlight: false,
        balanceLive: true,
        minStakeKnown: true,
        availableRao: null,
    };
    expect(resolveFillMax({ ...input, lockAvailabilityStatus: 'checking' })).toBe('wait');
    expect(resolveFillMax({ ...input, lockAvailabilityStatus: 'failed' })).toBe('drop');
    expect(resolveFillMax({ ...input, availableRao: 7n, lockAvailabilityStatus: 'ready' })).toBe(
        'fill'
    );
    expect(resolveFillMax({ ...input, availableRao: 7n, lockAvailabilityStatus: 'off' })).toBe(
        'fill'
    );
});
