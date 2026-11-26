jest.mock('@/src/lib/network-boundaries', () => ({ getActiveNetworkScope: () => null }));

import {
    recordPlacesOf,
    writeRefusalOf,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import { NotKeptError, withFullOutcome } from '@/src/lib/wallet-recovery-store';

const session = {
    genesisHash: '0xaa',
    persistence: 'memory-only',
    customSessionId: 'custom-s',
} as unknown as NetworkCacheScope;
const durableScope = { ...session, persistence: 'persistent', customSessionId: null };

const places = (overrides: Partial<Parameters<typeof recordPlacesOf>[0]>) =>
    recordPlacesOf({
        sessionRow: false,
        storedLeft: false,
        sessionLeft: false,
        devLeft: false,
        scope: durableScope as NetworkCacheScope,
        ...overrides,
    });

describe('where an account’s records go when a row of it leaves', () => {
    it('takes a stored row’s from the stored networks, and from the session in view', () => {
        expect(places({})).toEqual(['durable']);
        expect(places({ scope: session })).toEqual(['durable', session]);
    });

    it('takes a session row’s from its session alone', () => {
        expect(places({ sessionRow: true, scope: session })).toEqual([session]);
        expect(places({ sessionRow: true })).toEqual([]);
    });

    it('leaves them while a stored row or a dev account switched on keeps the address', () => {
        expect(places({ storedLeft: true, scope: session })).toEqual([]);
        expect(places({ devLeft: true, scope: session })).toEqual([]);
        expect(places({ sessionRow: true, storedLeft: true, scope: session })).toEqual([]);
    });

    it('leaves the session’s while a session row of the address is left', () => {
        expect(places({ sessionLeft: true, scope: session })).toEqual(['durable']);
    });
});

describe('why a write to a network’s records is refused', () => {
    const verified = (yes: boolean) => ({
        isScopeActive: () => true,
        isScopeVerified: () => yes,
    });

    it('says the network changed once it left view, for any write', () => {
        const left = { isScopeActive: () => false, isScopeVerified: () => true };
        expect(writeRefusalOf(durableScope as NetworkCacheScope, 'changes', left)).toBe(
            'network-changed'
        );
        expect(writeRefusalOf(session, 'adds', left)).toBe('network-changed');
    });

    it('lets an addition wait on a confirmed network, a change or a session’s never', () => {
        const scope = durableScope as NetworkCacheScope;
        expect(writeRefusalOf(scope, 'adds', verified(false))).toBe('network-unconfirmed');
        expect(writeRefusalOf(scope, 'adds', verified(true))).toBeNull();
        expect(writeRefusalOf(scope, 'changes', verified(false))).toBeNull();
        expect(writeRefusalOf(session, 'adds', verified(false))).toBeNull();
    });

    it('says the refusal in its own words, and what it means only where a signature waits', async () => {
        const refused = new NotKeptError('this', 'network-changed');
        expect(refused.message).toBe('The network changed.');
        expect(new NotKeptError('the call').message).toBe('Could not keep the call on this phone.');
        await expect(
            withFullOutcome('Nothing was signed.', async () => {
                throw refused;
            })
        ).rejects.toMatchObject({
            message: 'The network changed. Nothing was signed.',
            refusal: 'network-changed',
        });
    });
});
