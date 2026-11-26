/**
 * The relay's self-reported terms: fetched at launch, cached for a day, shipped
 * constants as the fallback — and one overlay so the fee shown is the fee signed.
 */
let mockAsyncStorageData: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockAsyncStorageData[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockAsyncStorageData[key] ?? null),
    },
    __esModule: true,
}));

import { loadRelayInfo, relayInfoUrl, resetRelayInfoMemo, withRelayInfo } from '../relay-client';

const SUBMIT_URL = 'https://api.tao.app/api/relay/submit';
const DAY = 24 * 60 * 60 * 1000;

const okBody = (fee: unknown, recipient: unknown = '5CGF') => ({
    ok: true,
    json: async () => ({ fee, fee_recipient: recipient }),
});

let fetchMock: jest.Mock;

beforeEach(() => {
    mockAsyncStorageData = {};
    resetRelayInfoMemo();
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
});

describe('relayInfoUrl', () => {
    it('describes itself one step up from submit', () => {
        expect(relayInfoUrl(SUBMIT_URL)).toBe('https://api.tao.app/api/relay/');
        expect(relayInfoUrl('http://localhost:8787/api/relay/submit/')).toBe(
            'http://localhost:8787/api/relay/'
        );
    });
});

describe('loadRelayInfo', () => {
    it('fetches, caches and reuses the answer within a day', async () => {
        fetchMock.mockResolvedValue(okBody(300_000));

        await expect(loadRelayInfo(SUBMIT_URL, 0)).resolves.toEqual({
            feeRao: 300_000n,
            feeAddress: '5CGF',
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // A second session an hour later reads the stored answer, not the network.
        resetRelayInfoMemo();
        await expect(loadRelayInfo(SUBMIT_URL, DAY - 1)).resolves.toEqual({
            feeRao: 300_000n,
            feeAddress: '5CGF',
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('re-fetches once the day is over', async () => {
        fetchMock.mockResolvedValueOnce(okBody(300_000)).mockResolvedValueOnce(okBody(400_000));

        await loadRelayInfo(SUBMIT_URL, 0);
        await expect(loadRelayInfo(SUBMIT_URL, DAY)).resolves.toEqual({
            feeRao: 400_000n,
            feeAddress: '5CGF',
        });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('answers null when the endpoint is down, and retries on the next ask', async () => {
        fetchMock
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(okBody(250_000));

        await expect(loadRelayInfo(SUBMIT_URL, 0)).resolves.toBeNull();
        // The outage is not cached for a day: the very next ask goes out again.
        await expect(loadRelayInfo(SUBMIT_URL, 1)).resolves.toEqual({
            feeRao: 250_000n,
            feeAddress: '5CGF',
        });
    });

    it('refuses a body that is not a price', async () => {
        for (const body of [
            okBody(-1),
            okBody(0.5),
            okBody('210000'),
            okBody(Number.MAX_SAFE_INTEGER + 2),
            // A positive price with nobody to pay it is not a price either.
            okBody(210_000, null),
            okBody(210_000, ''),
            { ok: true, json: async () => null },
            { ok: false, json: async () => ({}) },
        ]) {
            resetRelayInfoMemo();
            mockAsyncStorageData = {};
            fetchMock.mockResolvedValueOnce(body);
            await expect(loadRelayInfo(SUBMIT_URL, 0)).resolves.toBeNull();
        }
    });

    it('accepts a free relay', async () => {
        fetchMock.mockResolvedValueOnce(okBody(0, null));
        await expect(loadRelayInfo(SUBMIT_URL, 0)).resolves.toEqual({
            feeRao: 0n,
            feeAddress: null,
        });
    });

    it('ignores a corrupted stored entry and asks the endpoint', async () => {
        mockAsyncStorageData['relay_info:' + SUBMIT_URL] = JSON.stringify({ fee: 'garbage' });
        fetchMock.mockResolvedValueOnce(okBody(210_000));
        await expect(loadRelayInfo(SUBMIT_URL, 0)).resolves.toEqual({
            feeRao: 210_000n,
            feeAddress: '5CGF',
        });
    });
});

describe('withRelayInfo', () => {
    const profile = {
        relay: { url: SUBMIT_URL, feeRao: 210_000n, feeAddress: '5CGF' },
    };

    it('lays the answer over the shipped constants', () => {
        const next = withRelayInfo(profile, { feeRao: 300_000n, feeAddress: '5NEW' }, SUBMIT_URL);
        expect(next.relay).toEqual({ url: SUBMIT_URL, feeRao: 300_000n, feeAddress: '5NEW' });
    });

    it('keeps the shipped constants when there is no answer', () => {
        expect(withRelayInfo(profile, null, null)).toBe(profile);
    });

    it('never applies an answer fetched for another relay', () => {
        expect(
            withRelayInfo(
                profile,
                { feeRao: 1n, feeAddress: '5X' },
                'https://other/api/relay/submit'
            )
        ).toBe(profile);
    });

    it('keeps the profile identity when the answer matches the constants', () => {
        expect(withRelayInfo(profile, { feeRao: 210_000n, feeAddress: '5CGF' }, SUBMIT_URL)).toBe(
            profile
        );
    });

    it('does nothing on a network without a relay', () => {
        const bare = { relay: null };
        expect(withRelayInfo(bare, { feeRao: 1n, feeAddress: '5X' }, SUBMIT_URL)).toBe(bare);
    });
});
