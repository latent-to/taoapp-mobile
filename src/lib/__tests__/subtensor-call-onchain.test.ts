import { u8aToHex } from '@polkadot/util';
import type { TransactionMethod } from '@/src/types/wallet';
import { createSubtensorCallDecoder } from '../subtensor-call-decoder';
import { createSubtensorCallEncoder } from '../subtensor-call-encoder';
import onchain from './fixtures/onchain-wrapper-calls-479.json';
import onchain482 from './fixtures/onchain-wrapper-calls-482.json';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

type OnchainRecord = {
    name: string;
    method: TransactionMethod;
    callHex: string;
    block: number;
    extIndex: number;
};

/**
 * Every proxy and multisig call the wallet builds, as it was actually included on Testnet
 * (spec 479, metadata identical to the fixture): the bytes are read back from their blocks, so
 * these are calls the runtime accepted and dispatched, not bytes another encoder agrees with.
 */
const records = onchain.records as unknown as OnchainRecord[];

/**
 * A multisig opening that wraps a proxy call, and its cancel, included on Testnet under spec 482.
 * Every type they touch is laid out as in 479 (482 only appends ProxyType variants 19 and 20), so
 * the fixture runtime must still produce the exact bytes the live runtime accepted.
 */
const records482 = onchain482.records as unknown as OnchainRecord[];

const metadata = subtensorMetadata479();
const encoder = createSubtensorCallEncoder(metadata);
const decoder = createSubtensorCallDecoder(metadata);

const labelled = (record: OnchainRecord): [string, OnchainRecord] => [
    `${record.name} (#${record.block}-${record.extIndex})`,
    record,
];

describe('on-chain proxy and multisig calls', () => {
    it('was captured on Testnet against the fixture runtime', () => {
        expect(onchain.network).toBe('testnet');
        expect(onchain.spec).toBe(479);
        expect(records.length).toBeGreaterThan(0);
        expect(onchain482.network).toBe('testnet');
        expect(onchain482.genesis).toBe(onchain.genesis);
        expect(onchain482.spec).toBe(482);
        expect(records482.length).toBeGreaterThan(0);
    });

    it.each([...records, ...records482].map(labelled))(
        '%s encodes to the included bytes and reads back',
        (_label, record) => {
            const { method, callHex } = record;
            expect(u8aToHex(encoder.encodeCall(method))).toBe(callHex);
            const read = decoder.readCall(callHex);
            expect(read.status).toBe('read');
            if (read.status === 'read') {
                expect(read.call.pallet).toBe(method.moduleName);
                expect(read.call.call).toBe(method.callName);
            }
        }
    );
});
