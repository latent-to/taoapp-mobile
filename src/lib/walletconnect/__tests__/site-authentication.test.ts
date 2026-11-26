import {
    SiteAuthenticationError,
    authenticateForSite,
    freshSiteLease,
    signingFailureText,
} from '../site-authentication';

const answer = (result: any) => async () => result;

describe('authenticateForSite', () => {
    it('lets a confirmed check through, and a phone with no screen lock', async () => {
        await expect(authenticateForSite(answer({ ok: true }), 'x')).resolves.toEqual({ ok: true });
        await expect(
            authenticateForSite(answer({ ok: false, reason: 'not-configured' }), 'x')
        ).resolves.toEqual({ ok: true });
    });

    it('stops on a cancel without a word, and says why otherwise', async () => {
        await expect(
            authenticateForSite(answer({ ok: false, reason: 'cancelled' }), 'x')
        ).resolves.toEqual({ ok: false, message: null });
        const lockout = await authenticateForSite(answer({ ok: false, reason: 'lockout' }), 'x');
        expect(lockout).toMatchObject({ ok: false, message: expect.stringContaining('attempts') });
    });
});

describe('freshSiteLease', () => {
    it('asks first and takes the lease right after the answer, with nothing between', async () => {
        const order: string[] = [];
        const require = jest.fn(async (prompt: string) => {
            order.push(`ask:${prompt}`);
            return { ok: true } as const;
        });
        const lease = await freshSiteLease(require, () => (order.push('lease'), 'L'), 'Sign for x');
        expect(lease).toBe('L');
        expect(order).toEqual(['ask:Sign for x', 'lease']);
    });

    it('signs on a phone with no screen lock, as the swipe alone always has', async () => {
        await expect(
            freshSiteLease(answer({ ok: false, reason: 'not-configured' }), () => 'L', 'x')
        ).resolves.toBe('L');
    });

    it('asks nothing when the rule does not confirm (a Ledger, or Confirm transactions off)', async () => {
        const require = jest.fn(async () => ({ ok: true }) as const);
        await expect(freshSiteLease(require, () => 'L', 'x', false)).resolves.toBe('L');
        expect(require).not.toHaveBeenCalled();
        // A locked session still refuses the lease: no prompt is no bypass.
        const locked = () => {
            throw new Error('locked');
        };
        await expect(freshSiteLease(require, locked, 'x', false)).rejects.toThrow('locked');
        expect(require).not.toHaveBeenCalled();
    });

    it('takes no lease when the check fails or is cancelled', async () => {
        const acquire = jest.fn(() => 'L');
        await expect(
            freshSiteLease(answer({ ok: false, reason: 'cancelled' }), acquire, 'x')
        ).rejects.toBeInstanceOf(SiteAuthenticationError);
        await expect(
            freshSiteLease(answer({ ok: false, reason: 'failed' }), acquire, 'x')
        ).rejects.toThrow('Not recognised. Try again.');
        expect(acquire).not.toHaveBeenCalled();
    });
});

describe('signingFailureText', () => {
    it('is silent on a cancel and says what went wrong otherwise', async () => {
        const cancelled = await freshSiteLease(
            answer({ ok: false, reason: 'cancelled' }),
            () => 'L',
            'x'
        ).catch(error => error);
        expect(signingFailureText(cancelled)).toBeNull();
        const lockout = await freshSiteLease(
            answer({ ok: false, reason: 'lockout' }),
            () => 'L',
            'x'
        ).catch(error => error);
        expect(signingFailureText(lockout)).toContain('attempts');
        expect(signingFailureText(new Error('Key gone'))).toBe('Key gone');
        expect(signingFailureText('weird')).toBe('Could not sign');
    });
});
