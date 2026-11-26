import { TransactionActivityRegistry } from '../transaction-activity';

const ALICE = '5Alice';
const BOB = '5Bob';

describe('TransactionActivityRegistry', () => {
    it('tracks a lock through its steps independently of swaps and other accounts', () => {
        const registry = new TransactionActivityRegistry();
        const lock = registry.begin('lock', ALICE, { summary: '1 α on Chutes' });
        const swap = registry.begin('swap', ALICE);
        const otherLock = registry.begin('lock', BOB);
        registry.update(lock, { step: 'accepted', extrinsicHash: '0xlock' });

        expect(registry.latestFor('lock', ALICE)).toEqual({
            kind: 'lock',
            address: ALICE,
            summary: '1 α on Chutes',
            step: 'accepted',
            extrinsicHash: '0xlock',
        });
        expect(registry.latestFor('swap', ALICE)?.step).toBeUndefined();
        expect(registry.latestFor('lock', BOB)?.step).toBeUndefined();
        expect(registry.isWatching('0xlock')).toBe(true);
        expect(registry.finish(lock)).toMatchObject({ kind: 'lock', address: ALICE });
        expect(registry.latestFor('lock', ALICE)).toBeNull();
        expect(registry.isWatching('0xlock')).toBe(false);
        expect(registry.activeCount).toBe(2);
        registry.finish(swap);
        registry.finish(otherLock);
        expect(registry.hasActiveTransactions()).toBe(false);
    });

    it('tracks overlapping transactions independently', () => {
        const registry = new TransactionActivityRegistry();
        const send = registry.begin('send', ALICE);
        const swap = registry.begin('swap', ALICE);

        expect(registry.activeCount).toBe(2);
        expect(registry.hasActiveTransactions()).toBe(true);

        registry.finish(send);
        expect(registry.activeCount).toBe(1);

        registry.finish(swap);
        expect(registry.activeCount).toBe(0);
        expect(registry.hasActiveTransactions()).toBe(false);
    });

    it('finishes a token idempotently', () => {
        const registry = new TransactionActivityRegistry();
        const token = registry.begin('send', ALICE);

        // The first finish says what ended — its account's history is read again from it.
        expect(registry.finish(token)).toMatchObject({ kind: 'send', address: ALICE });
        expect(registry.finish(token)).toBeNull();

        expect(registry.activeCount).toBe(0);
    });

    it('notifies subscribers only when the active set changes', () => {
        const registry = new TransactionActivityRegistry();
        const listener = jest.fn();
        const unsubscribe = registry.subscribe(listener);
        const token = registry.begin('send', ALICE);
        registry.finish(token);
        registry.finish(token);
        expect(listener).toHaveBeenCalledTimes(2);

        unsubscribe();
        registry.begin('swap', ALICE);
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('keeps each account to its own transaction, step by step', () => {
        const registry = new TransactionActivityRegistry();
        const alice = registry.begin('swap', ALICE, { summary: 'Available TAO → Cacheon' });
        registry.begin('swap', BOB);

        const before = registry.latestFor('swap', ALICE);
        registry.update(alice, { step: 'accepted' });
        const after = registry.latestFor('swap', ALICE);

        // Replaced, not mutated: a reader holding the old object sees the step change.
        expect(after).not.toBe(before);
        expect(after).toEqual({
            kind: 'swap',
            address: ALICE,
            summary: 'Available TAO → Cacheon',
            step: 'accepted',
        });
        expect(registry.latestFor('swap', BOB)?.step).toBeUndefined();
        expect(registry.latestFor('send', ALICE)).toBeNull();
    });

    it('knows which hashes a live transaction is watching, until it finishes', () => {
        const registry = new TransactionActivityRegistry();
        const token = registry.begin('swap', ALICE);
        registry.update(token, { extrinsicHash: '0xtrade' });

        expect(registry.isWatching('0xtrade')).toBe(true);
        expect(registry.isWatching('0xother')).toBe(false);

        registry.finish(token);
        expect(registry.isWatching('0xtrade')).toBe(false);
    });
});
