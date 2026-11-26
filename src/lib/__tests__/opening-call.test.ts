import { Metadata, TypeRegistry } from '@polkadot/types';
import { u8aToHex } from '@polkadot/util';
import type { TransactionMethod } from '@/src/types/wallet';
import { callHashOf } from '../call-hash';
import { callNodeOf, openingCallOf } from '../opening-call';
import onchain from './fixtures/onchain-wrapper-calls-479.json';
import onchain482 from './fixtures/onchain-wrapper-calls-482.json';
import { encode, key } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const registry = new TypeRegistry();
registry.setMetadata(new Metadata(registry, u8aToHex(subtensorMetadata479())));

const remark = (hex: string): TransactionMethod => ({
    moduleName: 'System',
    callName: 'remark',
    args: { remark: hex },
});
const others = [key('opening b'), key('opening c')].sort();
const opening = (call: TransactionMethod): TransactionMethod => ({
    moduleName: 'Multisig',
    callName: 'as_multi',
    args: {
        threshold: 2,
        other_signatories: others,
        maybe_timepoint: null,
        call,
        max_weight: { ref_time: '0', proof_size: '0' },
    },
});
const walk = (method: TransactionMethod, hash: string) =>
    openingCallOf(callNodeOf(registry, encode(method)), hash);

describe('the call an open operation holds, read from its opening extrinsic', () => {
    it('reads the opening the chain took on Testnet 479', () => {
        const record = onchain.records.find(entry => entry.name === 'Multisig.as_multi opening')!;
        const call = remark('0x7431206d73206f6e65');
        expect(
            openingCallOf(callNodeOf(registry, record.callHex), callHashOf(encode(call)))
        ).toEqual({ status: 'found', callHex: encode(call) });
    });

    it.each([
        ['Proxy.proxy wrapping a Multisig.as_multi opening', 's0 proxied opening'],
        ['Utility.batch_all wrapping a proxied Multisig.as_multi opening', 's0 batched opening'],
    ])('reads the opening the chain took on Testnet 482: %s', (name, text) => {
        const record = onchain482.records.find(entry => entry.name === name)!;
        const call = remark(`0x${Buffer.from(text).toString('hex')}`);
        // The whole signed extrinsic as its block holds it, read as `readOpeningCall` reads it.
        const method = registry.createType('Extrinsic', record.extrinsic!).method.toHex();
        expect(method).toBe(record.callHex);
        expect(openingCallOf(callNodeOf(registry, method), callHashOf(encode(call)))).toEqual({
            status: 'found',
            callHex: encode(call),
        });
    });

    it('through the wrappers a route puts around it: proxy, batches, a threshold-1 multisig', () => {
        const call = remark('0x0102');
        const hash = callHashOf(encode(call));
        const proxied: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: key('opening real'), force_proxy_type: 'Any', call: opening(call) },
        };
        const batched: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch_all',
            args: { calls: [remark('0x09'), proxied] },
        };
        for (const method of [opening(call), proxied, batched]) {
            expect(walk(method, hash)).toEqual({ status: 'found', callHex: encode(call) });
        }
    });

    it('takes a call only by its hash; an approval by hash says only a share can bring it', () => {
        const call = remark('0x0102');
        expect(walk(opening(call), callHashOf(encode(remark('0x0103'))))).toEqual({
            status: 'not-found',
        });
        const hash = callHashOf(encode(call));
        const approval: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'approve_as_multi',
            args: {
                threshold: 2,
                other_signatories: others,
                maybe_timepoint: null,
                call_hash: hash,
                max_weight: { ref_time: '0', proof_size: '0' },
            },
        };
        expect(walk(approval, hash)).toEqual({ status: 'share-only' });
        // A call that is no wrapper is never looked into.
        expect(walk(remark('0x01'), hash)).toEqual({ status: 'not-found' });
    });
});
