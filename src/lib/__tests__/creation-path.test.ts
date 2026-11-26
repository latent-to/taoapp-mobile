/**
 * Where a signed call creates pure proxies, read from the call's own bytes by the 479 runtime's
 * types (the polkadot.js tree a signature is read with, and the decoder every rule uses): the
 * hash each wait is followed by must be the very hash the chain stores — `blake2_256` of the call
 * under it — or a creation is followed into nothing.
 */
import { Metadata, TypeRegistry } from '@polkadot/types';
import { u8aToHex } from '@polkadot/util';
import type { TransactionMethod } from '@/src/types/wallet';
import { creationsIn } from '../creation-path';
import { callNodeOf } from '../opening-call';
import { publicKeyOf } from '../proxy-relations';
import { createSubtensorCallDecoder } from '../subtensor-call-decoder';
import { deriveMultisigAddress } from '../wallet-recovery';
import { encode, hashOf, key, ss58 } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const registry = new TypeRegistry();
registry.setMetadata(new Metadata(registry, u8aToHex(subtensorMetadata479())));
const decoder = createSubtensorCallDecoder(subtensorMetadata479());

const SIGNER = key('creation signer');
const REAL = key('creation real');
const OTHER = key('creation other');

const create = (index = 0, proxyType = 'Any'): TransactionMethod => ({
    moduleName: 'Proxy',
    callName: 'create_pure',
    args: { proxy_type: proxyType, delay: 0, index },
});
const asMulti = (
    _signatory: string,
    others: string[],
    call: TransactionMethod,
    threshold = 2
): TransactionMethod =>
    threshold === 1
        ? {
              moduleName: 'Multisig',
              callName: 'as_multi_threshold_1',
              args: { other_signatories: [...others].sort(), call },
          }
        : {
              moduleName: 'Multisig',
              callName: 'as_multi',
              args: {
                  threshold,
                  other_signatories: [...others].sort(),
                  maybe_timepoint: null,
                  call,
                  max_weight: { ref_time: '0', proof_size: '0' },
              },
          };
const multisigOf = (signatory: string, others: string[], threshold = 2) =>
    publicKeyOf(deriveMultisigAddress([signatory, ...others], threshold));

const walk = (
    method: TransactionMethod,
    origin = SIGNER,
    announced: Record<string, TransactionMethod> = {}
) =>
    creationsIn({
        root: callNodeOf(registry, encode(method)),
        origin: ss58(origin),
        read: async hex => {
            const read = decoder.readCall(hex);
            return read.status === 'read' ? read.call : null;
        },
        announced: hash => {
            const call = announced[hash];
            return call ? callNodeOf(registry, encode(call)) : null;
        },
    });

describe('the pure proxies a signed call creates', () => {
    it('a creation signed as it is: its signer spawns it, nothing waits before it', async () => {
        await expect(walk(create(3, 'Staking'))).resolves.toEqual([
            { spawner: SIGNER, proxyType: 'Staking', index: 3, path: [] },
        ]);
    });

    it('through a proxy it runs as the real, at once', async () => {
        const proxied = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: ss58(REAL), force_proxy_type: null, call: create() },
        };
        await expect(walk(proxied)).resolves.toEqual([
            { spawner: REAL, proxyType: 'Any', index: 0, path: [] },
        ]);
    });

    it('a multisig of two holds it, by the hash the chain stores for the call under it', async () => {
        const multisig = multisigOf(SIGNER, [OTHER]);
        await expect(walk(asMulti(SIGNER, [OTHER], create()))).resolves.toEqual([
            {
                spawner: multisig,
                proxyType: 'Any',
                index: 0,
                path: [{ kind: 'multisig', multisig, callHash: hashOf(create()) }],
            },
        ]);
        // A multisig of one runs it at once: nothing is held.
        const single = multisigOf(SIGNER, [OTHER], 1);
        await expect(walk(asMulti(SIGNER, [OTHER], create(), 1))).resolves.toEqual([
            { spawner: single, proxyType: 'Any', index: 0, path: [] },
        ]);
    });

    it('a multisig inside a multisig: each held by its own operation, outermost first', async () => {
        const inner = multisigOf(REAL, [OTHER]);
        const innerCall = asMulti(REAL, [OTHER], create());
        const outer = multisigOf(SIGNER, [OTHER]);
        // The outer multisig is the inner one's signatory: its operation runs the inner opening.
        const outerCall = asMulti(SIGNER, [OTHER], {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: ss58(REAL), force_proxy_type: null, call: innerCall },
        });
        await expect(walk(outerCall)).resolves.toEqual([
            {
                spawner: inner,
                proxyType: 'Any',
                index: 0,
                path: [
                    {
                        kind: 'multisig',
                        multisig: outer,
                        callHash: hashOf({
                            moduleName: 'Proxy',
                            callName: 'proxy',
                            args: { real: ss58(REAL), force_proxy_type: null, call: innerCall },
                        }),
                    },
                    { kind: 'multisig', multisig: inner, callHash: hashOf(create()) },
                ],
            },
        ]);
    });

    it('every creation of a batch is its own, each found by its index', async () => {
        const batch = {
            moduleName: 'Utility',
            callName: 'batch',
            args: { calls: [create(0), create(1)] },
        };
        await expect(walk(batch)).resolves.toEqual([
            { spawner: SIGNER, proxyType: 'Any', index: 0, path: [] },
            { spawner: SIGNER, proxyType: 'Any', index: 1, path: [] },
        ]);
    });

    it('behind an announcement only where this phone holds the call it announces', async () => {
        const announce = {
            moduleName: 'Proxy',
            callName: 'announce',
            args: { real: ss58(REAL), call_hash: hashOf(create()) },
        };
        await expect(walk(announce, SIGNER, { [hashOf(create())]: create() })).resolves.toEqual([
            {
                spawner: REAL,
                proxyType: 'Any',
                index: 0,
                path: [
                    { kind: 'announce', real: REAL, delegate: SIGNER, callHash: hashOf(create()) },
                ],
            },
        ]);
        // Only its hash is signed: a site's announcement creates nothing this phone can see.
        await expect(walk(announce)).resolves.toEqual([]);
    });

    it('a call that creates none says so', async () => {
        const remark = { moduleName: 'System', callName: 'remark', args: { remark: '0x00' } };
        await expect(walk(remark)).resolves.toEqual([]);
    });
});
