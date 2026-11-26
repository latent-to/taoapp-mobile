/**
 * The booking that keeps a second transaction off the nonce an encrypted trade holds.
 *
 * Read from the payload the ws client actually builds, so the booking is proven against
 * the era that is signed and not against a copy of the arithmetic.
 */
let mockStored: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            await Promise.resolve();
            mockStored[key] = value;
        }),
        getItem: jest.fn(async (key: string) => {
            await Promise.resolve();
            return mockStored[key] ?? null;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStored[key];
        }),
    },
}));

jest.mock('../network-cache-scope', () => ({
    ...jest.requireActual('../network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: 'genesis', generation: 0 }),
    genesisCacheKey: (_scope: unknown, ...parts: unknown[]) => parts.join(':'),
}));

import { SubtensorWSClient } from '../subtensor-ws-client';
import {
    AccountSettlingError,
    blocksUntilAccountSettles,
    entriesToResume,
    isNonceReserved,
    readNonceReservations,
    releaseNonce,
    reservationFromPayload,
    reserveNonce,
} from '../pending-transactions';

const ACCOUNT = '5GTZtWVdLT8CQB2nidJszn6THFMDcnNf9udta4mrNJnDpkuX';

function eraFor(blockNumber: number, period: number): string {
    const ws = new SubtensorWSClient({
        endpoints: ['ws://127.0.0.1:9944'],
        expectedGenesisHash: null,
        metadataPersistence: 'memory-only',
        redactEndpointLogs: true,
    });
    return (ws as any).calculateMortalEra(blockNumber, period);
}

const hex = (value: number) => `0x${value.toString(16)}`;

beforeEach(() => {
    mockStored = {};
});

describe('a booking read from a signed payload', () => {
    it.each([
        ['a directly shielded trade', 16],
        ['a trade sent through the relay', 32],
    ])('lasts exactly as long as %s is valid', (_label, period) => {
        const signedAt = 9_126_045;
        const booking = reservationFromPayload(ACCOUNT, {
            nonce: hex(337),
            blockNumber: hex(signedAt),
            era: eraFor(signedAt, period),
        });
        expect(booking).toEqual({
            address: ACCOUNT,
            nonce: 337,
            lastValidBlock: signedAt + period - 1,
        });
    });
});

describe('when a booking stops holding', () => {
    const booking = { address: ACCOUNT, nonce: 337, lastValidBlock: 9_126_060 };

    it('holds while the account has not moved past the number and the trade can still land', () => {
        expect(isNonceReserved(booking, 337, 9_126_050)).toBe(true);
        // The courier took 336 and is in; the trade's own 337 is still unseen.
        expect(isNonceReserved(booking, 337, 9_126_060)).toBe(true);
    });

    it('lets go once the account has moved past it — the trade, or something else, took it', () => {
        expect(isNonceReserved(booking, 338, 9_126_050)).toBe(false);
    });

    it('lets go once the trade can no longer be included anywhere', () => {
        expect(isNonceReserved(booking, 337, 9_126_061)).toBe(false);
    });
});

describe('asking whether an account may sign', () => {
    const chainAt = (accountNonce: number, head: number) => ({
        accountNonce: jest.fn(async () => accountNonce),
        headBlockNumber: jest.fn(async () => head),
    });

    it('does not ask the chain for an account with nothing booked', async () => {
        const chain = chainAt(0, 0);
        expect(await blocksUntilAccountSettles(ACCOUNT, chain)).toBe(0);
        expect(chain.accountNonce).not.toHaveBeenCalled();
    });

    it('counts the blocks left while a booking holds', async () => {
        await reserveNonce({ address: ACCOUNT, nonce: 337, lastValidBlock: 9_126_060 });
        expect(await blocksUntilAccountSettles(ACCOUNT, chainAt(337, 9_126_050))).toBe(11);
        expect(await readNonceReservations()).toHaveLength(1);
    });

    it('clears a booking the chain has settled, and frees the account', async () => {
        await reserveNonce({ address: ACCOUNT, nonce: 337, lastValidBlock: 9_126_060 });
        expect(await blocksUntilAccountSettles(ACCOUNT, chainAt(338, 9_126_050))).toBe(0);
        expect(await readNonceReservations()).toEqual([]);
    });

    it('never holds another account', async () => {
        await reserveNonce({ address: ACCOUNT, nonce: 337, lastValidBlock: 9_126_060 });
        expect(await blocksUntilAccountSettles('5Other', chainAt(0, 9_126_050))).toBe(0);
    });

    it('drops a booking for a trade that never left the device', async () => {
        await reserveNonce({ address: ACCOUNT, nonce: 337, lastValidBlock: 9_126_060 });
        await releaseNonce(ACCOUNT, 337);
        expect(await readNonceReservations()).toEqual([]);
    });
});

describe('saying why an account waits', () => {
    it('names the account that is held, and roughly for how long', () => {
        expect(new AccountSettlingError(4).message).toBe(
            'The last transaction from this account is still being checked on chain. Try again in about 48 s.'
        );
        expect(new AccountSettlingError(15, 'relay').message).toBe(
            'The last transaction from the relay account is still being checked on chain. Try again in about 3 min.'
        );
    });
});

describe('what a resume pass chases', () => {
    const entry = (hash: string) => ({
        id: hash,
        kind: 'swap' as const,
        address: ACCOUNT,
        extrinsicHash: hash,
        blockNumberAtSubmit: 1,
        submittedAt: 1,
        summary: {
            operation: 'stake',
            sourceLabel: 'Available TAO',
            destLabel: 'Cacheon',
            amountRao: '1',
            outputRao: null,
        },
    });

    it('leaves a trade to the live transaction already watching it', () => {
        const watched = new Set(['0xlive']);
        expect(
            entriesToResume([entry('0xlive'), entry('0xold')], hash => watched.has(hash)).map(
                item => item.extrinsicHash
            )
        ).toEqual(['0xold']);
    });
});
