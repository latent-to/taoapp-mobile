/**
 * A pure a site's transaction creates is kept as an intent before it is signed, its signature
 * before the site is given it, and let go when nothing went out (§10.7).
 */
import { Metadata, TypeRegistry } from '@polkadot/types';
import { u8aToHex } from '@polkadot/util';
import { callNodeOf } from '../opening-call';
import { createSubtensorCallDecoder } from '../subtensor-call-decoder';
import { encode, hashOf, key, ss58 } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

let mockKept: Record<string, Record<string, unknown>> = {};
jest.mock('../wallet-recovery-store', () => ({
    recordIntent: jest.fn(async (_scope: unknown, intent: { id: string }) => {
        mockKept[intent.id] = { ...intent };
    }),
    updateIntent: jest.fn(async (_scope: { genesisHash: string }, id: string, patch: object) => {
        mockKept[id] = { ...mockKept[id], ...patch };
    }),
    readIntents: jest.fn(async () => Object.values(mockKept)),
    withFullOutcome: (_outcome: string, write: () => Promise<unknown>) => write(),
}));
jest.mock('../network-cache-scope', () => ({
    ...jest.requireActual('../network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: '0xg', generation: 1 }),
}));

const { dropSiteCreations, keepSiteCreations, signSiteCreations } =
    require('../site-creations') as typeof import('../site-creations');

const registry = new TypeRegistry();
registry.setMetadata(new Metadata(registry, u8aToHex(subtensorMetadata479())));
const decoder = createSubtensorCallDecoder(subtensorMetadata479());
const chain = {
    callTreeOf: async (hex: string) => callNodeOf(registry, hex),
    readCallHex: async (hex: string) => decoder.readCall(hex),
};
const SIGNER = key('site creation signer');
const create = (index: number) => ({
    moduleName: 'Proxy',
    callName: 'create_pure',
    args: { proxy_type: 'Any', delay: 0, index },
});
const validity = { version: 1 as const, firstValidBlock: 10, lastValidBlock: 73 };

beforeEach(() => {
    mockKept = {};
});

describe('pure proxies a site creates', () => {
    it('keeps one intent per creation of the call, before anything is signed', async () => {
        const batch = {
            moduleName: 'Utility',
            callName: 'batch',
            args: { calls: [create(0), create(2)] },
        };
        const kept = await keepSiteCreations(chain, {
            callHex: encode(batch),
            origin: ss58(SIGNER),
        });
        expect(kept.ids).toHaveLength(2);
        expect(
            Object.values(mockKept).map(intent => [intent.state, intent.index, intent.spawner])
        ).toEqual([
            ['signing', 0, ss58(SIGNER)],
            ['signing', 2, ss58(SIGNER)],
        ]);
        await signSiteCreations(kept, { extrinsicHash: '0xsigned', signedValidity: validity });
        // Moved on under the network it was kept for, by its scope.
        const { updateIntent } = jest.requireMock('../wallet-recovery-store');
        expect(updateIntent.mock.calls.every(([scope]: [unknown]) => scope === kept.scope)).toBe(
            true
        );
        expect(Object.values(mockKept).map(intent => [intent.state, intent.extrinsicHash])).toEqual(
            [
                ['submitted', '0xsigned'],
                ['submitted', '0xsigned'],
            ]
        );
    });

    it('keeps nothing for a call that creates none', async () => {
        const remark = { moduleName: 'System', callName: 'remark', args: { remark: '0x00' } };
        const kept = await keepSiteCreations(chain, {
            callHex: encode(remark),
            origin: ss58(SIGNER),
        });
        expect(kept.ids).toEqual([]);
        expect(mockKept).toEqual({});
    });

    it('keeps all of them or none: one that could not be kept lets the others go', async () => {
        const { recordIntent } = jest.requireMock('../wallet-recovery-store');
        recordIntent
            .mockImplementationOnce(async (_scope: unknown, intent: { id: string }) => {
                mockKept[intent.id] = { ...intent };
            })
            .mockRejectedValueOnce(new Error('disk full'));
        const batch = {
            moduleName: 'Utility',
            callName: 'batch',
            args: { calls: [create(0), create(1)] },
        };
        await expect(
            keepSiteCreations(chain, { callHex: encode(batch), origin: ss58(SIGNER) })
        ).rejects.toThrow('disk full');
        expect(Object.values(mockKept).map(intent => intent.state)).toEqual(['absent']);
    });

    it('a creation the leaf announces is kept with the wait its route makes', async () => {
        const REAL = key('site creation real');
        const announce = {
            moduleName: 'Proxy',
            callName: 'announce',
            args: { real: ss58(REAL), call_hash: hashOf(create(4)) },
        };
        const kept = await keepSiteCreations(chain, {
            callHex: encode(announce),
            origin: ss58(SIGNER),
            announced: [{ callHash: hashOf(create(4)), callHex: encode(create(4)) }],
        });
        expect(kept.ids).toHaveLength(1);
        expect(Object.values(mockKept)[0]).toMatchObject({
            state: 'signing',
            spawner: ss58(REAL),
            index: 4,
            path: [
                {
                    kind: 'announce',
                    real: REAL,
                    delegate: SIGNER,
                    callHash: hashOf(create(4)),
                },
            ],
        });
    });

    it('lets them go when nothing went to the site', async () => {
        const kept = await keepSiteCreations(chain, {
            callHex: encode(create(0)),
            origin: ss58(SIGNER),
        });
        await dropSiteCreations(kept);
        expect(Object.values(mockKept).map(intent => intent.state)).toEqual(['absent']);
    });

    it('gives nothing to the site when a signature could not be kept', async () => {
        const kept = await keepSiteCreations(chain, {
            callHex: encode(create(0)),
            origin: ss58(SIGNER),
        });
        const { readIntents } = jest.requireMock('../wallet-recovery-store');
        readIntents.mockResolvedValueOnce([]);
        await expect(
            signSiteCreations(kept, { extrinsicHash: '0xsigned', signedValidity: validity })
        ).rejects.toThrow('Nothing was given to the site');
    });
});
