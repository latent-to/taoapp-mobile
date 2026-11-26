/**
 * Unit tests for subtensor-dispatch-errors (decode, lookup, format, parse).
 */

import type { DispatchError } from '@polkadot/types/interfaces/system';

import type { SubtensorErrorEntry } from '@/src/types';

let mockNetworkScope = {
    generation: 1,
    genesisHash: 'finney-genesis',
    backendIdentity: 'finney-api',
};

const mockFetchSubtensorErrors = jest.fn();
jest.mock('../tao-api-service', () => ({
    fetchSubtensorErrors: (...args: unknown[]) => mockFetchSubtensorErrors(...args),
}));

import {
    decodePalletErrorIndex,
    formatDispatchErrorForUser,
    loadSubtensorErrorsFromApiResponse,
    lookupSubtensorErrorDescription,
    lookupSubtensorErrorName,
    parseSubtensorErrorFromMessage,
    prefetchSubtensorErrors,
    setActiveSubtensorErrorScope,
} from '../subtensor-dispatch-errors';

/** Minimal API-shaped rows for tests (no bundled JSON; mirrors API / ClickHouse). */
const TEST_ROWS: SubtensorErrorEntry[] = [
    {
        index: 9,
        error: 'NotEnoughStakeToWithdraw',
        description: 'Not enough staked balance to withdraw.',
    },
];

const ENTRY_9 = TEST_ROWS.find(r => r.index === 9)!;

beforeAll(() => {
    setActiveSubtensorErrorScope(mockNetworkScope);
    loadSubtensorErrorsFromApiResponse(TEST_ROWS);
});

function mockModuleDispatchError(palletIndex: number, errorU8a: Uint8Array): DispatchError {
    return {
        isModule: true,
        isToken: false,
        isArithmetic: false,
        asModule: {
            index: palletIndex,
            error: { toU8a: () => errorU8a },
        },
        toString: () => 'DispatchError(Module)',
    } as unknown as DispatchError;
}

function mockNonModuleDispatchError(
    message: string,
    flags: { token?: boolean; arithmetic?: boolean }
) {
    return {
        isModule: false,
        isToken: flags.token ?? false,
        isArithmetic: flags.arithmetic ?? false,
        toString: () => message,
    } as unknown as DispatchError;
}

describe('decodePalletErrorIndex', () => {
    it('returns 0 for empty bytes', () => {
        expect(decodePalletErrorIndex(new Uint8Array(0))).toBe(0);
    });

    it('uses u32 little-endian when 4+ bytes and index exists in the error map', () => {
        const bytes = new Uint8Array([9, 0, 0, 0]);
        expect(decodePalletErrorIndex(bytes)).toBe(9);
    });

    it('falls back to first byte when shorter than 4 bytes', () => {
        expect(decodePalletErrorIndex(new Uint8Array([9]))).toBe(9);
        expect(decodePalletErrorIndex(new Uint8Array([10, 0]))).toBe(10);
    });
});

describe('lookupSubtensorErrorDescription / lookupSubtensorErrorName', () => {
    it('returns description and name for a known index', () => {
        expect(lookupSubtensorErrorDescription(9)).toBe(ENTRY_9.description);
        expect(lookupSubtensorErrorName(9)).toBe(ENTRY_9.error);
    });

    it('returns null for unknown indices', () => {
        expect(lookupSubtensorErrorDescription(999_999)).toBeNull();
        expect(lookupSubtensorErrorName(999_999)).toBeNull();
    });
});

describe('parseSubtensorErrorFromMessage', () => {
    it('returns matching description when error name appears in the message', () => {
        const msg = `RPC error: ${ENTRY_9.error}: Execution failed (some context)`;
        expect(parseSubtensorErrorFromMessage(msg)).toBe(ENTRY_9.description);
    });

    it('returns null when no known error name is present', () => {
        expect(parseSubtensorErrorFromMessage('Unknown failure')).toBeNull();
    });
});

describe('formatDispatchErrorForUser', () => {
    const SUBTENSOR_PALLET = 7;

    it('maps SubtensorModule dispatch error to description and name', () => {
        const err = mockModuleDispatchError(SUBTENSOR_PALLET, new Uint8Array([9, 0, 0, 0]));
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toBe(ENTRY_9.description);
        expect(out.errorName).toBe(ENTRY_9.error);
    });

    it('uses generic message when pallet index does not match', () => {
        const err = mockModuleDispatchError(3, new Uint8Array([9, 0, 0, 0]));
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toBe('The chain refused this transaction.');
        expect(out.errorName).toBeUndefined();
    });

    it('uses generic message when error index is not in the map but pallet matches', () => {
        const err = mockModuleDispatchError(SUBTENSOR_PALLET, new Uint8Array([200]));
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toBe('The chain refused this transaction.');
        expect(out.errorName).toBeUndefined();
    });

    it('names any pallet error with the runtime metadata docs when no curated copy exists', () => {
        const err = {
            ...(mockModuleDispatchError(3, new Uint8Array([9, 0, 0, 0])) as unknown as object),
            registry: {
                findMetaError: () => ({
                    section: 'balances',
                    name: 'FundsUnavailable',
                    docs: ['Funds are unavailable'],
                }),
            },
        } as unknown as DispatchError;
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toBe('Funds are unavailable.');
        expect(out.errorName).toBe('Balances.FundsUnavailable');
    });

    it('formats Token errors', () => {
        const err = mockNonModuleDispatchError('Token: FundsUnavailable', { token: true });
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toContain('Transaction failed:');
        expect(out.message).toContain('Token');
    });

    it('formats Arithmetic errors', () => {
        const err = mockNonModuleDispatchError('Arithmetic: Underflow', { arithmetic: true });
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toContain('Transaction failed:');
        expect(out.message).toContain('Arithmetic');
    });

    it('falls back to toString for other variants', () => {
        const err = mockNonModuleDispatchError('CannotLookup', {});
        const out = formatDispatchErrorForUser(err, SUBTENSOR_PALLET);
        expect(out.message).toBe('CannotLookup');
    });
});

describe('network-scoped dispatch error data', () => {
    const SUBTENSOR_PALLET = 7;

    it('uses numeric Testnet errors and restores the Finney table on return', () => {
        mockNetworkScope = {
            generation: 20,
            genesisHash: 'testnet-genesis',
            backendIdentity: 'none',
        };
        setActiveSubtensorErrorScope(mockNetworkScope);
        const err = mockModuleDispatchError(SUBTENSOR_PALLET, new Uint8Array([9, 0, 0, 0]));
        expect(formatDispatchErrorForUser(err, SUBTENSOR_PALLET)).toEqual({
            message: 'The chain refused this transaction.',
        });
        expect(parseSubtensorErrorFromMessage(`RPC: ${ENTRY_9.error}`)).toBeNull();

        mockNetworkScope = {
            generation: 21,
            genesisHash: 'finney-genesis',
            backendIdentity: 'finney-api',
        };
        setActiveSubtensorErrorScope(mockNetworkScope);
        expect(formatDispatchErrorForUser(err, SUBTENSOR_PALLET)).toEqual({
            message: ENTRY_9.description,
            errorName: ENTRY_9.error,
        });
    });

    it('does not publish a deferred Finney table after switching to Testnet', async () => {
        let resolveFetch!: (rows: SubtensorErrorEntry[]) => void;
        mockNetworkScope = {
            generation: 30,
            genesisHash: 'finney-genesis',
            backendIdentity: 'second-finney-api',
        };
        setActiveSubtensorErrorScope(mockNetworkScope);
        mockFetchSubtensorErrors.mockReturnValueOnce(
            new Promise<SubtensorErrorEntry[]>(resolve => {
                resolveFetch = resolve;
            })
        );
        const prefetch = prefetchSubtensorErrors({ api: true });
        await Promise.resolve();
        mockNetworkScope = {
            generation: 31,
            genesisHash: 'testnet-genesis',
            backendIdentity: 'none',
        };
        setActiveSubtensorErrorScope(mockNetworkScope);
        resolveFetch([
            { index: 77, error: 'FinneyOnlyError', description: 'Finney-only description' },
        ]);
        await prefetch;

        mockNetworkScope = {
            generation: 32,
            genesisHash: 'finney-genesis',
            backendIdentity: 'second-finney-api',
        };
        setActiveSubtensorErrorScope(mockNetworkScope);
        expect(lookupSubtensorErrorDescription(77)).toBeNull();
        expect(parseSubtensorErrorFromMessage('FinneyOnlyError')).toBeNull();
    });
});
