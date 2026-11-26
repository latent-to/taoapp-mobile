import {
    prefixAccountsOf,
    preferenceModeWords,
    removedReasonLine,
    sliderFaceOf,
} from '../route-face';

const base = {
    settling: false,
    routeCount: 3 as number | null,
    liveCount: 2,
    defaultValid: false,
    chosen: false,
    removed: null,
};

describe('sliderFaceOf: the one state machine of the slide control', () => {
    it('never signs past a kept default, even with one way left', () => {
        const one = { ...base, liveCount: 1 };
        expect(sliderFaceOf({ ...one, defaultBlocked: 'Staking proxy can’t send TAO.' })).toEqual({
            kind: 'choose',
            reason: 'Your default can’t sign this: Staking proxy can’t send TAO.',
        });
        expect(sliderFaceOf({ ...one, removed: { reason: 'gone', at: 1 } as never }).kind).toBe(
            'choose'
        );
        // A default that stops part of the way: the rest is picked each time.
        expect(sliderFaceOf({ ...one, defaultKept: true })).toEqual({
            kind: 'choose',
            reason: null,
        });
        expect(sliderFaceOf({ ...one, defaultKept: true, defaultValid: true })).toEqual({
            kind: 'slider',
            icon: false,
        });
    });

    it('settles silently while routes are read', () => {
        expect(sliderFaceOf({ ...base, settling: true })).toEqual({ kind: 'settling' });
        expect(sliderFaceOf({ ...base, routeCount: null })).toEqual({ kind: 'settling' });
    });

    it('is hidden with no branches, diagnostic with only dead ones', () => {
        expect(sliderFaceOf({ ...base, routeCount: 0, liveCount: 0 })).toEqual({
            kind: 'hidden',
        });
        expect(sliderFaceOf({ ...base, liveCount: 0 })).toEqual({ kind: 'unavailable' });
    });

    it('one live route is a plain slider; several need a choice or a default to arm', () => {
        expect(sliderFaceOf({ ...base, liveCount: 1 })).toEqual({
            kind: 'slider',
            icon: false,
        });
        expect(sliderFaceOf(base)).toEqual({ kind: 'choose', reason: null });
        expect(sliderFaceOf({ ...base, defaultBlocked: 'Staking proxy can’t send TAO.' })).toEqual({
            kind: 'choose',
            reason: 'Your default can’t sign this: Staking proxy can’t send TAO.',
        });
        // A removal says itself first.
        expect(
            sliderFaceOf({
                ...base,
                removed: { reason: 'gone', at: 1 } as never,
                defaultBlocked: 'Staking proxy can’t send TAO.',
            }).kind === 'choose' &&
                (
                    sliderFaceOf({
                        ...base,
                        removed: { reason: 'gone', at: 1 } as never,
                        defaultBlocked: 'x',
                    }) as { reason: string }
                ).reason.startsWith('Your default signer was removed')
        ).toBe(true);
        expect(sliderFaceOf({ ...base, chosen: true })).toEqual({ kind: 'slider', icon: true });
        expect(sliderFaceOf({ ...base, defaultValid: true })).toEqual({
            kind: 'slider',
            icon: true,
        });
    });

    it('says a kept default as recorded: the accounts it runs through and its face', () => {
        const target = `0x${'aa'.repeat(32)}`;
        const delegate = `0x${'bb'.repeat(32)}`;
        const signatory = `0x${'cc'.repeat(32)}`;
        expect(
            prefixAccountsOf(target, [
                { kind: 'proxy', real: target, delegate, proxyType: 'Any', delay: 0 },
                { kind: 'multisig', multisig: delegate, signatory },
            ])
        ).toEqual([target, delegate, signatory]);
        const base = { v: 2 as const, prefix: [], updatedAt: 1 };
        expect(preferenceModeWords({ ...base, mode: 'immediate' })).toBe('Signs now');
        expect(preferenceModeWords({ ...base, mode: 'collect' })).toBe('Waits for approvals');
        expect(preferenceModeWords({ ...base, mode: 'announce' })).toBe('Waits');
        // A migrated v1 recorded no face: no word is invented for it.
        expect(preferenceModeWords(base)).toBe('');
    });

    it('a removed default puts its reason on the button, by its kind', () => {
        const gone = sliderFaceOf({ ...base, removed: { reason: 'gone', at: 1 } });
        expect(gone.kind).toBe('choose');
        expect(gone.kind === 'choose' && gone.reason).toContain('gone from the chain');
        // The line says why by itself: no (?) stands beside it.
        expect(removedReasonLine({ reason: 'changed', at: 1 })).toBe(
            'Your default signer was removed: it now signs another way or charges another account.'
        );
    });
});
