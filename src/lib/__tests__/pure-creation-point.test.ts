import {
    creationFieldsFrom,
    creationFieldsOf,
    creationPointExport,
    creationVerdict,
    EMPTY_CREATION_FIELDS,
    findPureCreation,
    readBlockNumber,
    readCreationPointPaste,
    readExtrinsicId,
} from '../pure-creation-point';
import { derivePureAddress, validatePureMeta } from '../wallet-recovery';

const GENESIS = `0x${'2f'.repeat(32)}`;
const SPAWNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const STRANGER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const PURE = derivePureAddress({
    spawner: SPAWNER,
    proxyTypeIndex: 0,
    index: 0,
    height: 1_234_567,
    extIndex: 3,
});
const context = { proxyTypeIndex: (_: string, type: string) => (type === 'Any' ? 0 : null) };

const created = (pure: string, extrinsicIndex: number, spawner = SPAWNER) => ({
    extrinsicIndex,
    event: { section: 'proxy', method: 'PureCreated', data: [pure, spawner, 'Any', '0'] },
});
const success = (extrinsicIndex: number) => ({
    extrinsicIndex,
    event: { section: 'system', method: 'ExtrinsicSuccess', data: [] },
});

const chain = (
    events: ReturnType<typeof created | typeof success>[] | Error,
    hash = '0xblock'
) => ({
    blockHash: jest.fn(async () => hash),
    blockEvents: jest.fn(async () => {
        if (events instanceof Error) throw events;
        return events;
    }),
});

describe("a pure's creation point brought in by hand", () => {
    it("exports the extension's own JSON, which reads back as the same creation point", () => {
        const meta = {
            address: PURE,
            spawner: SPAWNER,
            proxyType: 'Any',
            index: 0,
            height: 1_234_567,
            extIndex: 3,
        };
        const text = creationPointExport(meta);
        expect(JSON.parse(text)).toEqual({
            address: PURE,
            spawner: SPAWNER,
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 1_234_567,
            creationExtrinsicIndex: 3,
        });
        const pasted = readCreationPointPaste(text, PURE);
        expect(pasted.status).toBe('read');
        if (pasted.status !== 'read') return;
        expect(validatePureMeta(pasted.raw, PURE, GENESIS, context)).toEqual({
            ...meta,
            status: 'verified',
        });
    });

    it("refuses another pure's creation point and text that is not one", () => {
        const other = creationPointExport({
            address: STRANGER,
            spawner: SPAWNER,
            proxyType: 'Any',
            index: 0,
            height: 1,
            extIndex: 0,
        });
        expect(readCreationPointPaste(other, PURE)).toEqual({
            status: 'other-address',
            address: STRANGER,
        });
        for (const text of ['', 'not json', '[1,2]', '"x"', '{"address":"nope"}']) {
            expect(readCreationPointPaste(text, PURE)).toEqual({ status: 'unreadable' });
        }
        expect(readCreationPointPaste('{"spawner":"x"}', PURE).status).toBe('read');
    });

    it('reads a block number and an extrinsic id as explorers write them', () => {
        expect(readBlockNumber('1234567')).toBe(1_234_567);
        expect(readBlockNumber(' 1,234,567 ')).toBe(1_234_567);
        for (const text of ['', '12,34', '1.5', '-1', '0x10', '4294967296']) {
            expect(readBlockNumber(text)).toBeNull();
        }
        expect(readExtrinsicId('1234567-3')).toEqual({ height: 1_234_567, extIndex: 3 });
        expect(readExtrinsicId('1,234,567-3')).toEqual({ height: 1_234_567, extIndex: 3 });
        for (const text of ['1234567', '1234567-', '-3', '1234567-x', '1-2-3']) {
            expect(readExtrinsicId(text)).toBeNull();
        }
    });
});

describe('a creation point found in its creation block', () => {
    it("takes its fields from the chain's event, which re-derive the address", async () => {
        const found = await findPureCreation(
            chain([success(1), created(STRANGER, 2, STRANGER), created(PURE, 3)]),
            { address: PURE, height: 1_234_567 }
        );
        expect(found).toEqual({
            status: 'found',
            point: { spawner: SPAWNER, proxyType: 'Any', index: 0, height: 1_234_567, extIndex: 3 },
        });
        if (found.status !== 'found') return;
        expect(validatePureMeta({ ...found.point }, PURE, GENESIS, context)).toMatchObject({
            status: 'verified',
        });
    });

    it('looks only at the extrinsic an id names', async () => {
        const events = [created(PURE, 3)];
        await expect(
            findPureCreation(chain(events), { address: PURE, height: 1_234_567, extIndex: 3 })
        ).resolves.toMatchObject({ status: 'found' });
        await expect(
            findPureCreation(chain(events), { address: PURE, height: 1_234_567, extIndex: 4 })
        ).resolves.toEqual({ status: 'not-created' });
    });

    it('keeps apart: not created there, no such block, not held by the node, not read', async () => {
        await expect(
            findPureCreation(chain([success(0), created(STRANGER, 1)]), {
                address: PURE,
                height: 5,
            })
        ).resolves.toEqual({ status: 'not-created' });
        const future = { blockHash: jest.fn(async () => null), blockEvents: jest.fn() };
        await expect(findPureCreation(future, { address: PURE, height: 5 })).resolves.toEqual({
            status: 'no-block',
        });
        expect(future.blockEvents).not.toHaveBeenCalled();
        const pruned = chain(
            new Error('Client error: UnknownBlock: State already discarded for 0xabc')
        );
        await expect(findPureCreation(pruned, { address: PURE, height: 5 })).resolves.toEqual({
            status: 'not-held',
        });
        await expect(
            findPureCreation(chain(new Error('socket closed')), { address: PURE, height: 5 })
        ).resolves.toEqual({ status: 'not-read' });
        const offline = {
            blockHash: jest.fn(async () => {
                throw new Error('socket closed');
            }),
            blockEvents: jest.fn(),
        };
        await expect(findPureCreation(offline, { address: PURE, height: 5 })).resolves.toEqual({
            status: 'not-read',
        });
    });

    it('never says "not created" beside a creation it could not read', async () => {
        const garbled = {
            extrinsicIndex: 2,
            event: {
                section: 'proxy',
                method: 'PureCreated',
                data: ['garbled', SPAWNER, 'Any', '0'],
            },
        };
        await expect(
            findPureCreation(chain([garbled]), { address: PURE, height: 5 })
        ).resolves.toEqual({ status: 'not-read' });
    });
});

describe('the creation point as it stands on the page', () => {
    const typeIndex = (type: string) => (type === 'Any' ? 0 : type === 'Staking' ? 5 : null);
    const fields = {
        spawner: SPAWNER,
        proxyType: 'Any',
        index: '0',
        height: '1,234,567',
        extIndex: '3',
    };

    it("reads the extension's export and this app's names into the same fields", () => {
        const fromExtension = creationFieldsOf({
            address: PURE,
            spawner: SPAWNER,
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 1_234_567,
            creationExtrinsicIndex: 3,
        });
        expect(fromExtension).toEqual({ ...fields, height: '1234567' });
        expect(
            creationFieldsOf({ spawner: SPAWNER, index: 0, height: 1_234_567, extIndex: 3 })
        ).toEqual(fromExtension);
        expect(creationFieldsOf({})).toEqual(EMPTY_CREATION_FIELDS);
        expect(
            creationFieldsFrom({
                spawner: SPAWNER,
                proxyType: 'Any',
                index: 0,
                height: 1_234_567,
                extIndex: 3,
            })
        ).toEqual(fromExtension);
    });

    it('proves the point that derives the address, as the package would keep it', () => {
        const verdict = creationVerdict(PURE, fields, GENESIS, typeIndex);
        expect(verdict).toEqual({
            status: 'proven',
            meta: {
                address: PURE,
                spawner: SPAWNER,
                proxyType: 'Any',
                index: 0,
                height: 1_234_567,
                extIndex: 3,
            },
        });
        expect(
            validatePureMeta(
                {
                    spawner: SPAWNER,
                    proxyType: 'Any',
                    spawnerIndex: 0,
                    creationHeight: 1_234_567,
                    creationExtrinsicIndex: 3,
                },
                PURE,
                GENESIS,
                context
            )
        ).toMatchObject({ status: 'verified' });
    });

    it('says the address a wrong field derives', () => {
        expect(creationVerdict(PURE, { ...fields, extIndex: '4' }, GENESIS, typeIndex)).toEqual({
            status: 'mismatch',
            derived: derivePureAddress({
                spawner: SPAWNER,
                proxyTypeIndex: 0,
                index: 0,
                height: 1_234_567,
                extIndex: 4,
            }),
        });
    });

    it('refuses another type, a missing field, and a type the runtime does not name', () => {
        expect(
            creationVerdict(PURE, { ...fields, proxyType: 'Staking' }, GENESIS, typeIndex)
        ).toEqual({ status: 'not-any' });
        for (const broken of [
            { spawner: '' },
            { spawner: 'not an address' },
            { index: '' },
            { index: '65536' },
            { height: '1.5' },
            { extIndex: '-1' },
        ]) {
            expect(creationVerdict(PURE, { ...fields, ...broken }, GENESIS, typeIndex)).toEqual({
                status: 'incomplete',
            });
        }
        expect(creationVerdict(PURE, fields, GENESIS, () => null)).toEqual({
            status: 'unchecked',
        });
    });
});
