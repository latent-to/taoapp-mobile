import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { hexToU8a } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import type { PinnedStateReader, PublicKeyHex } from '../proxy-relations';
import { readPureHoldings } from '../pure-holdings';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { key } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const metadata = subtensorMetadata479();
const storage = createSubtensorStorageCodec(metadata);
const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));
const ss58 = (publicKey: PublicKeyHex) => encodeAddress(hexToU8a(publicKey), 42);

const PURE = key('holdings pure');
const OTHER = key('holdings other');

type Entry = [pallet: string, item: string, args: unknown[], value: unknown];

function readerOf(entries: Entry[]): PinnedStateReader {
    const values = new Map<string, string>();
    for (const [pallet, item, args, value] of entries) {
        values.set(
            storage.key(pallet, item, ...args),
            builder.buildStorage(pallet, item).value.enc(value) as unknown as string
        );
    }
    return {
        genesisHash: `0x${'2f'.repeat(32)}`,
        blockHash: `0x${'ab'.repeat(32)}`,
        specVersion: 479,
        blockNumber: 9_000_000,
        storage,
        getStorageBatch: async keys =>
            new Map(keys.map(entry => [entry, values.get(entry) ?? null])),
        getKeysPaged: async (prefix, count, start) =>
            [...values.keys()]
                .filter(entry => entry.startsWith(prefix) && entry > start)
                .sort()
                .slice(0, count),
    };
}

const account = (free: bigint, reserved = 0n): Entry => [
    'System',
    'Account',
    [ss58(PURE)],
    {
        nonce: 0,
        consumers: 0,
        providers: 1,
        sufficients: 0,
        data: { free, reserved, frozen: 0n, flags: 0n },
    },
];
const lease = (id: number, beneficiary: PublicKeyHex, coldkey: PublicKeyHex): Entry => [
    'SubtensorModule',
    'SubnetLeases',
    [id],
    {
        beneficiary: ss58(beneficiary),
        coldkey: ss58(coldkey),
        hotkey: ss58(OTHER),
        emissions_share: 10,
        end_block: undefined,
        netuid: 7,
        cost: 1_000n,
    },
];
const crowdloan = (id: number, creator: PublicKeyHex): Entry => [
    'Crowdloan',
    'Crowdloans',
    [id],
    {
        creator: ss58(creator),
        deposit: 1n,
        min_contribution: 1n,
        end: 100,
        cap: 10n,
        funds_account: ss58(OTHER),
        raised: 0n,
        target_address: undefined,
        call: undefined,
        finalized: false,
        contributors_count: 0,
    },
];

describe('what a pure still holds, on one pinned block', () => {
    it('nothing: no balance, no stake, nothing owned, leased or lent', async () => {
        const reader = readerOf([
            ['SubtensorModule', 'SubnetOwner', [1], ss58(OTHER)],
            lease(0, OTHER, OTHER),
            crowdloan(0, OTHER),
        ]);
        await expect(readPureHoldings(reader, PURE)).resolves.toEqual([]);
    });

    it('each holding on its own', async () => {
        const cases: [Entry[], string][] = [
            [[account(501n)], 'balance'],
            [[account(0n, 5n)], 'balance'],
            [[['SubtensorModule', 'StakingHotkeys', [ss58(PURE)], [ss58(OTHER)]]], 'stake'],
            [[['SubtensorModule', 'OwnedHotkeys', [ss58(PURE)], [ss58(OTHER)]]], 'hotkeys'],
            [[['SubtensorModule', 'SubnetOwner', [3], ss58(PURE)]], 'subnet'],
            [[lease(4, PURE, OTHER)], 'lease'],
            [[lease(4, OTHER, PURE)], 'lease'],
            [
                [
                    lease(4, OTHER, OTHER),
                    ['SubtensorModule', 'SubnetLeaseShares', [4, ss58(PURE)], 1n],
                ],
                'lease',
            ],
            [[crowdloan(2, PURE)], 'crowdloan'],
            [
                [crowdloan(2, OTHER), ['Crowdloan', 'Contributions', [2, ss58(PURE)], 5n]],
                'crowdloan',
            ],
        ];
        for (const [entries, holding] of cases) {
            expect([holding, await readPureHoldings(readerOf(entries), PURE)]).toEqual([
                holding,
                [holding],
            ]);
        }
    });

    it('the 500 rao a keep-alive withdrawal must leave do not stop the kill', async () => {
        await expect(readPureHoldings(readerOf([account(500n)]), PURE)).resolves.toEqual([]);
    });

    it('anything above that minimum, or reserved, still does', async () => {
        await expect(readPureHoldings(readerOf([account(501n)]), PURE)).resolves.toEqual([
            'balance',
        ]);
        await expect(readPureHoldings(readerOf([account(500n, 1n)]), PURE)).resolves.toEqual([
            'balance',
        ]);
    });

    it('an empty list of hotkeys holds nothing', async () => {
        const reader = readerOf([['SubtensorModule', 'StakingHotkeys', [ss58(PURE)], []]]);
        await expect(readPureHoldings(reader, PURE)).resolves.toEqual([]);
    });
});
