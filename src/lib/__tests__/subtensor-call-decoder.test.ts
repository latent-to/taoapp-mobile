import { u8aToHex } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import type { TransactionArg, TransactionMethod } from '@/src/types/wallet';
import { callAt, summarizeCall } from '../call-summary';
import {
    callsIn,
    createSubtensorCallDecoder,
    type CallStructure,
    type CallValue,
} from '../subtensor-call-decoder';
import { createSubtensorCallEncoder } from '../subtensor-call-encoder';
import { A, B, C, H, WRAPPER_VECTORS } from './fixtures/call-vectors';
import onchain from './fixtures/onchain-wrapper-calls-479.json';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

import { callHashOf } from '../call-hash';
const metadata = subtensorMetadata479();
const decoder = createSubtensorCallDecoder(metadata);
const encoder = createSubtensorCallEncoder(metadata);

function readOk(hex: string) {
    const result = decoder.readCall(hex);
    if (result.status !== 'read') throw new Error(`not read: ${result.reason}`);
    return result.call;
}

const vector = (prefix: string) => WRAPPER_VECTORS.find(([name]) => name.startsWith(prefix))![2];

function arg(call: { args: readonly { name: string; value: CallValue }[] }, name: string) {
    const found = call.args.find(entry => entry.name === name);
    if (!found) throw new Error(`no argument ${name}`);
    return found.value;
}

describe('readCall: a call read by type', () => {
    it.each(WRAPPER_VECTORS)(
        'reads %s, and the display decoder still decodes it',
        (_n, _m, hex) => {
            expect(decoder.readCall(hex).status).toBe('read');
            expect(decoder.decodeCall(hex).status).toBe('decoded');
        }
    );

    it('names a proxy call by pallet and call indices, its type as a variant, its call by type', () => {
        const proxy = readOk(vector('Proxy.proxy'));
        expect(proxy).toMatchObject({
            pallet: 'Proxy',
            palletIndex: 16,
            call: 'proxy',
            callIndex: 0,
        });
        expect(arg(proxy, 'real')).toEqual({
            kind: 'variant',
            name: 'Id',
            index: 0,
            value: { kind: 'account', publicKey: B },
        });
        expect(arg(proxy, 'force_proxy_type')).toEqual({
            kind: 'some',
            value: { kind: 'variant', name: 'Staking', index: 8, value: null },
        });
        const inner = arg(proxy, 'call');
        if (inner.kind !== 'call') throw new Error('call expected');
        expect(inner.call).toMatchObject({
            pallet: 'SubtensorModule',
            palletIndex: 7,
            call: 'add_stake',
            callIndex: 2,
        });
        expect(arg(inner.call, 'hotkey')).toEqual({ kind: 'account', publicKey: A });
        expect(arg(inner.call, 'amount_staked')).toEqual({ kind: 'int', value: 1000n });
    });

    it('tells an absent option apart from a present one', () => {
        expect(arg(readOk(vector('Proxy.proxy without')), 'force_proxy_type')).toEqual({
            kind: 'none',
        });
    });

    it('reads a multisig opening three calls deep, with its weight as exact integers', () => {
        const opening = readOk(vector('Multisig.as_multi opening'));
        expect(opening).toMatchObject({ palletIndex: 13, callIndex: 1 });
        expect(arg(opening, 'threshold')).toEqual({ kind: 'int', value: 2n });
        expect(arg(opening, 'other_signatories')).toEqual({
            kind: 'list',
            items: [
                { kind: 'account', publicKey: B },
                { kind: 'account', publicKey: C },
            ],
        });
        expect(arg(opening, 'maybe_timepoint')).toEqual({ kind: 'none' });
        expect(arg(opening, 'max_weight')).toEqual({
            kind: 'struct',
            fields: {
                ref_time: { kind: 'int', value: 0n },
                proof_size: { kind: 'int', value: 0n },
            },
        });
        const proxy = arg(opening, 'call');
        if (proxy.kind !== 'call') throw new Error('call expected');
        const stake = arg(proxy.call, 'call');
        if (stake.kind !== 'call') throw new Error('call expected');
        expect(stake.call.call).toBe('add_stake');
    });

    it('keeps a timepoint as a struct and a call hash as its exact bytes', () => {
        const approve = readOk(vector('Multisig.approve_as_multi'));
        expect(arg(approve, 'maybe_timepoint')).toEqual({
            kind: 'some',
            value: {
                kind: 'struct',
                fields: { height: { kind: 'int', value: 100n }, index: { kind: 'int', value: 1n } },
            },
        });
        expect(arg(approve, 'call_hash')).toEqual({ kind: 'bytes', hex: H });
    });

    it('reads a large weight without passing through a float', () => {
        const big = encoder.encodeCall({
            moduleName: 'Multisig',
            callName: 'approve_as_multi',
            args: {
                threshold: 2,
                other_signatories: [B, C],
                maybe_timepoint: null,
                call_hash: H,
                max_weight: { ref_time: '18446744073709551615', proof_size: '9007199254740993' },
            },
        });
        expect(arg(readOk(u8aToHex(big)), 'max_weight')).toEqual({
            kind: 'struct',
            fields: {
                ref_time: { kind: 'int', value: 18446744073709551615n },
                proof_size: { kind: 'int', value: 9007199254740993n },
            },
        });
    });

    it('refuses on exactly the bytes the display decoder refuses', () => {
        const inputs = ['0x', '0xff00', '0x10ff', `${vector('Proxy.remove_proxies')}00`];
        for (const input of inputs) {
            const read = decoder.readCall(input);
            const shown = decoder.decodeCall(input);
            expect(read.status).toBe('undecodable');
            expect(shown.status).toBe('undecodable');
            expect(read).toEqual(shown);
        }
    });

    // The two cases on runtime 479 that are declared as a reference to `()` rather than bare.
    it.each([
        ['MultiAddress::Index', '0x05000114', 'dest', 'Index', 1],
        ['Commitments Data::Raw0', '0x120001000401', 'info', 'Raw0', 1],
    ])(
        'reads a case carrying `()` (%s) where the display decoder does',
        (_n, hex, name, variant, index) => {
            expect(decoder.decodeCall(hex).status).toBe('decoded');
            const read = readOk(hex);
            const firstVariant = (value: CallValue): CallValue | undefined => {
                if (value.kind === 'variant') return value;
                if (value.kind === 'list') return value.items.map(firstVariant).find(Boolean);
                if (value.kind === 'struct') {
                    return Object.values(value.fields).map(firstVariant).find(Boolean);
                }
                return undefined;
            };
            expect(firstVariant(arg(read, name))).toEqual({
                kind: 'variant',
                name: variant,
                index,
                value: null,
            });
        }
    );
});

/**
 * The read put back into the wallet's method shape. Encoding that again must give the very
 * bytes that were read: nothing a call carries is lost or reshaped by reading it.
 */
function toMethod(call: {
    pallet: string;
    call: string;
    args: readonly { name: string; value: CallValue }[];
}): TransactionMethod {
    const back = (value: CallValue): TransactionArg => {
        switch (value.kind) {
            case 'int':
                return value.value.toString();
            case 'bool':
                return value.value;
            case 'text':
                return value.value;
            case 'bytes':
                return value.hex;
            case 'account':
                return value.publicKey;
            case 'variant':
                // MultiAddress is written as its account alone; any other case by its name.
                if (value.name === 'Id' && value.value?.kind === 'account') {
                    return value.value.publicKey;
                }
                if (value.value !== null) throw new Error(`case ${value.name} carries a value`);
                return value.name;
            case 'none':
                return null;
            case 'some':
                return back(value.value);
            case 'list':
                return value.items.map(back);
            case 'struct':
                return Object.fromEntries(
                    Object.entries(value.fields).map(([field, inner]) => [field, back(inner)])
                );
            case 'call':
                return toMethod(value.call);
            case 'unit':
                throw new Error('unit is not a wallet argument');
        }
    };
    return {
        moduleName: call.pallet,
        callName: call.call,
        args: Object.fromEntries(call.args.map(({ name, value }) => [name, back(value)])),
    };
}

describe('readCall loses nothing: read, put back, encoded again to the same bytes', () => {
    const inputs = [
        ...WRAPPER_VECTORS.map(([name, , hex]) => [name, hex] as const),
        ...(onchain.records as unknown as { name: string; callHex: string }[]).map(
            record => [`on-chain ${record.name}`, record.callHex] as const
        ),
    ];

    it.each(inputs)('%s', (_name, hex) => {
        const call = readOk(hex);
        expect(call.callHash).toBe(callHashOf(hex));
        expect(u8aToHex(encoder.encodeCall(toMethod(call)))).toBe(hex);
        const verifyNested = (parent: CallStructure) => {
            for (const child of parent.args.flatMap(arg => callsIn(arg.value))) {
                expect(child.callHash).toBe(
                    callHashOf(u8aToHex(encoder.encodeCall(toMethod(child))))
                );
                verifyNested(child);
            }
        };
        verifyNested(call);
    });
});

describe('a carried call says which argument carries it', () => {
    const remark = (text: string): TransactionMethod => ({
        moduleName: 'System',
        callName: 'remark',
        args: { remark: u8aToHex(new TextEncoder().encode(text)) },
    });
    it('if_else: its main call and its fallback are told apart', () => {
        const hex = u8aToHex(
            encoder.encodeCall({
                moduleName: 'Utility',
                callName: 'if_else',
                args: { main: remark('main'), fallback: remark('otherwise') },
            })
        );
        const shown = decoder.decodeCall(hex);
        expect(shown.status).toBe('decoded');
        if (shown.status !== 'decoded') return;
        expect(shown.call.inner.map(call => call.via)).toEqual(['main', 'fallback']);
    });

    it('a batch: each of its calls by `calls`', () => {
        const hex = u8aToHex(
            encoder.encodeCall({
                moduleName: 'Utility',
                callName: 'batch_all',
                args: { calls: [remark('a'), remark('b')] },
            })
        );
        const shown = decoder.decodeCall(hex);
        if (shown.status !== 'decoded') throw new Error('not decoded');
        expect(shown.call.inner.map(call => call.via)).toEqual(['calls', 'calls']);
    });
});

describe('an argument that is one account says so', () => {
    const KEY = encodeAddress(new Uint8Array(32).fill(7), 42);
    it('a MultiAddress::Id and a bare account are marked; numbers and lists are not', () => {
        const transfer = u8aToHex(
            encoder.encodeCall({
                moduleName: 'Balances',
                callName: 'transfer_keep_alive',
                args: { dest: KEY, value: '5' },
            } as TransactionMethod)
        );
        const shown = decoder.decodeCall(transfer);
        if (shown.status !== 'decoded') throw new Error('not decoded');
        const dest = shown.call.args.find(arg => arg.name === 'dest')!;
        expect(dest.account).toBe(dest.value);
        expect(shown.call.args.find(arg => arg.name === 'value')!.account).toBeUndefined();
        const stake = u8aToHex(
            encoder.encodeCall({
                moduleName: 'SubtensorModule',
                callName: 'add_stake',
                args: { hotkey: KEY, netuid: 1, amount_staked: '5' },
            } as TransactionMethod)
        );
        const staked = decoder.decodeCall(stake);
        if (staked.status !== 'decoded') throw new Error('not decoded');
        expect(staked.call.args.find(arg => arg.name === 'hotkey')!.account).toBe(KEY);
    });

    it('a hash is no account, though it is 32 bytes', () => {
        const hex = u8aToHex(
            encoder.encodeCall({
                moduleName: 'Proxy',
                callName: 'announce',
                args: { real: KEY, call_hash: `0x${'11'.repeat(32)}` },
            } as TransactionMethod)
        );
        const shown = decoder.decodeCall(hex);
        if (shown.status !== 'decoded') throw new Error('not decoded');
        expect(shown.call.args.find(arg => arg.name === 'real')!.account).toBe(KEY);
        expect(shown.call.args.find(arg => arg.name === 'call_hash')!.account).toBeUndefined();
    });
});

describe('the body a summary leads to, in the decoded tree', () => {
    // The typed walk sets the trail; the text tree is what the sheet draws. Both read the same
    // bytes, so the trail must land on the same call in each.
    const structureAt = (call: CallStructure, trail: readonly number[]): CallStructure => {
        let node = call;
        for (const at of trail) {
            const inner = node.args
                .map(entry => entry.value)
                .filter(
                    (value): value is Extract<CallValue, { kind: 'call' }> => value.kind === 'call'
                );
            node = inner[at].call;
        }
        return node;
    };

    it.each(WRAPPER_VECTORS)('%s', (_n, _m, hex) => {
        const structure = readOk(hex);
        const decoded = decoder.decodeCall(hex);
        if (decoded.status !== 'decoded') throw new Error('not decoded');
        const summary = summarizeCall(structure, A);
        const body = callAt(decoded.call, summary.bodyTrail);
        const expected = structureAt(structure, summary.bodyTrail);
        expect([body.pallet, body.call]).toEqual([expected.pallet, expected.call]);
    });
});
