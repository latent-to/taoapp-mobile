/**
 * A route acting on a step already on chain builds exactly the bytes the chain took for that
 * step on Testnet 479 (`onchain-wrapper-calls-479.json`): an operation executed or cancelled,
 * an announcement executed.
 */
import { publicKeyOf } from '../proxy-relations';
import { executionMaxWeight, routeStages, type ExistingStep } from '../route-calls';
import type { RouteHop } from '../route-preferences';
import { encodedCall } from '../subtensor-call-encoder';
import { deriveMultisigAddress } from '../wallet-recovery';
import onchain from './fixtures/onchain-wrapper-calls-479.json';
import { encode, hashOf, read } from './fixtures/proxy-test-kit';
import type { TransactionMethod } from '@/src/types/wallet';

const record = (name: string) => {
    const found = onchain.records.find(entry => entry.name === name);
    if (!found) throw new Error(`No record ${name}`);
    return found as unknown as { method: TransactionMethod; callHex: string };
};

const A = '0x346cb54591d32f36e0cc56ee7d7dbda39eeebe67399fdab4e20d12f09c331821';
const B = '0x44966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826';
const C = '0xd678c7f4978966c19136581a6b6f499914775b1143b746d7747c0c456250db1a';
const MULTISIG = publicKeyOf(deriveMultisigAddress([A, B, C], 2));
const multisigs = new Map([[MULTISIG, { signatories: [A, B, C], threshold: 2 }]]);
const remark = (hex: string): TransactionMethod => ({
    moduleName: 'System',
    callName: 'remark',
    args: { remark: hex },
});

const stagesFor = (input: {
    intent: TransactionMethod;
    hops: RouteHop[];
    leaf: string;
    existing: ExistingStep;
}) => routeStages({ ...input, multisigs, hashOf });

describe('a route acting on a step already on chain', () => {
    it('executes an open operation with its timepoint and weight, as the chain took it', () => {
        const intent = remark('0x7431206d73206f6e65');
        const [stage, ...rest] = stagesFor({
            intent,
            hops: [{ kind: 'multisig', multisig: MULTISIG, signatory: C }],
            leaf: C,
            existing: {
                kind: 'multisig-execute',
                multisig: MULTISIG,
                callHash: hashOf(intent),
                timepoint: { height: 8_224_699, index: 7 },
                maxWeight: { ref_time: '123368560', proof_size: '8396' },
            },
        });
        expect(rest).toEqual([]);
        expect(encode(stage.method)).toBe(record('Multisig.as_multi executing').callHex);
        expect(stage).toMatchObject({ kind: 'submit', layers: ['multisig'], signer: C });
    });

    it('cancels an open operation by its hash, as the chain took it', () => {
        const callHash = '0x111661a25cc68799ab2271c43748fb1ea22dd1a57bc93ed51b7ceb0d9aa0e216';
        const [stage] = stagesFor({
            intent: remark('0x'),
            hops: [{ kind: 'multisig', multisig: MULTISIG, signatory: B }],
            leaf: B,
            existing: {
                kind: 'multisig-cancel',
                multisig: MULTISIG,
                callHash,
                timepoint: { height: 8_224_701, index: 6 },
                callKnown: false,
            },
        });
        expect(encode(stage.method)).toBe(record('Multisig.cancel_as_multi').callHex);
        expect(stage).toMatchObject({ kind: 'submit', layers: ['multisig-cancel'] });
    });

    it('casts a step through a signatory multisig: its own operation opens around it', () => {
        const INNER = publicKeyOf(deriveMultisigAddress([A, B], 2));
        const OUTER = publicKeyOf(deriveMultisigAddress([INNER, C], 2));
        const both = new Map([
            [INNER, { signatories: [A, B], threshold: 2 }],
            [OUTER, { signatories: [INNER, C], threshold: 2 }],
        ]);
        const intent = remark('0x7431206d73206f6e65');
        const step = (kind: 'multisig-approve' | 'multisig-cancel') => ({
            kind,
            multisig: OUTER,
            callHash: hashOf(intent),
            timepoint: { height: 8_224_699, index: 7 },
            callKnown: kind === 'multisig-approve',
        });
        for (const [kind, inside, layer] of [
            ['multisig-approve', 'approve_as_multi', 'multisig-approve'],
            ['multisig-cancel', 'cancel_as_multi', 'multisig-cancel'],
        ] as const) {
            const [stage, ...rest] = routeStages({
                intent,
                hops: [
                    { kind: 'multisig', multisig: OUTER, signatory: INNER },
                    { kind: 'multisig', multisig: INNER, signatory: A },
                ],
                leaf: A,
                multisigs: both,
                hashOf,
                existing: step(kind),
            });
            expect(rest).toEqual([]);
            // One signature, two operations: the inner multisig's opens, the step rides in it.
            expect(stage).toMatchObject({
                kind: 'open-step',
                signer: A,
                layers: ['multisig-open', layer],
            });
            expect(stage.method).toMatchObject({
                moduleName: 'Multisig',
                callName: 'as_multi',
                args: {
                    threshold: 2,
                    call: { moduleName: 'Multisig', callName: inside },
                },
            });
        }
    });

    it('approves by hash with the timepoint, running nothing below it', () => {
        const callHash = '0x111661a25cc68799ab2271c43748fb1ea22dd1a57bc93ed51b7ceb0d9aa0e216';
        const [stage] = stagesFor({
            intent: remark('0x'),
            hops: [{ kind: 'multisig', multisig: MULTISIG, signatory: A }],
            leaf: A,
            existing: {
                kind: 'multisig-approve',
                multisig: MULTISIG,
                callHash,
                timepoint: { height: 8_224_701, index: 6 },
                callKnown: false,
            },
        });
        expect(stage).toMatchObject({ kind: 'approve-multisig', layers: ['multisig-approve'] });
        const call = read(stage.method);
        expect(`${call.pallet}.${call.call}`).toBe('Multisig.approve_as_multi');
        expect(encode(stage.method)).toMatch(/^0x0d02/);
    });

    it('an announcement executed changes no stage: its proxy_announced is the intent itself', () => {
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: A, real: B, force_proxy_type: 'Any', call: remark('0x7431207a') },
        };
        const stages = stagesFor({
            intent,
            hops: [],
            leaf: A,
            existing: {
                kind: 'announced',
                real: B,
                delegate: A,
                callHash: hashOf(remark('0x7431207a')),
            },
        });
        expect(stages).toHaveLength(1);
        expect(encode(stages[0].method)).toBe(record('Proxy.proxy_announced').callHex);
        // Its own ProxyExecuted is its verdict: proxy_announced is Ok whatever its call did.
        expect(stages[0].layers).toEqual(['proxy']);
    });

    it('refuses a call that is not the one the step holds, or a route not reaching it', () => {
        const executing = (callHash: string): ExistingStep => ({
            kind: 'multisig-execute',
            multisig: MULTISIG,
            callHash,
            timepoint: { height: 1, index: 0 },
            maxWeight: { ref_time: '1', proof_size: '1' },
        });
        const hop: RouteHop = { kind: 'multisig', multisig: MULTISIG, signatory: C };
        expect(() =>
            stagesFor({
                intent: remark('0x01'),
                hops: [hop],
                leaf: C,
                existing: executing(hashOf(remark('0x02'))),
            })
        ).toThrow('not the one the step holds');
        // An approval by hash names no call: no hash to compare.
        expect(() =>
            stagesFor({
                intent: remark('0x01'),
                hops: [hop],
                leaf: C,
                existing: {
                    kind: 'multisig-approve',
                    multisig: MULTISIG,
                    callHash: hashOf(remark('0x02')),
                    timepoint: { height: 1, index: 0 },
                    callKnown: true,
                },
            })
        ).toThrow('not the one the step holds');
        expect(() =>
            stagesFor({
                intent: remark('0x01'),
                hops: [{ kind: 'proxy', real: MULTISIG, delegate: C, proxyType: 'Any', delay: 0 }],
                leaf: C,
                existing: executing(hashOf(remark('0x01'))),
            })
        ).toThrow('does not reach the step');
    });
});

describe('the weight an executing approval allows', () => {
    it('is the call’s own weight doubled, exactly, in both dimensions', () => {
        expect(executionMaxWeight({ refTime: 61_684_280n, proofSize: 4_198n })).toEqual({
            ref_time: '123368560',
            proof_size: '8396',
        });
        // Past what a u64 holds it stays at the most a u64 holds, never wraps.
        const big = (1n << 63n) + 5n;
        expect(executionMaxWeight({ refTime: big, proofSize: 0n })).toEqual({
            ref_time: ((1n << 64n) - 1n).toString(),
            proof_size: '0',
        });
        expect(() => executionMaxWeight({ refTime: -1n, proofSize: 0n })).toThrow();
    });
});

describe('a call carried by its bytes', () => {
    it('wraps exactly as its parts would, and is refused when this runtime does not read it', () => {
        const intent = remark('0x7431206d73206f6e65');
        const bytes = encode(intent);
        expect(encode(encodedCall(bytes))).toBe(bytes);
        expect(hashOf(encodedCall(bytes))).toBe(hashOf(intent));
        const [stage] = stagesFor({
            intent: encodedCall(bytes),
            hops: [{ kind: 'multisig', multisig: MULTISIG, signatory: C }],
            leaf: C,
            existing: {
                kind: 'multisig-execute',
                multisig: MULTISIG,
                callHash: hashOf(intent),
                timepoint: { height: 8_224_699, index: 7 },
                maxWeight: { ref_time: '123368560', proof_size: '8396' },
            },
        });
        expect(encode(stage.method)).toBe(record('Multisig.as_multi executing').callHex);
        // Read back as the call it is, for the filters.
        expect(read(encodedCall(bytes))).toMatchObject({ pallet: 'System', call: 'remark' });
        for (const bad of ['0x', '0xff00', `${bytes}00`, 'not hex']) {
            expect(() => encode(encodedCall(bad))).toThrow();
        }
    });
});
