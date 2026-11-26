import { compactFromU8a, hexToU8a, u8aEq, u8aToHex } from '@polkadot/util';
import type { TransactionMethod, TransactionPayload } from '@/src/types/wallet';
import { buildStakeIntoBasketMethod } from '../basket-buy';
import { buildClaimRootAllMethod, buildClaimRootWithHotkeyMethod } from '../root-claim';
import { buildSetIdentityMethod, buildSetSubnetIdentityMethod } from '../subnet-admin';
import { createSubtensorCallEncoder } from '../subtensor-call-encoder';
import {
    assembleSubtensorExtrinsic,
    buildSubtensorSigningData,
    SUBTENSOR_SIGNED_EXTENSIONS,
} from '../subtensor-signed-extensions';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { A, B, C, H, WRAPPER_VECTORS } from './fixtures/call-vectors';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const encoder = createSubtensorCallEncoder(subtensorMetadata479());
const hex = (method: TransactionMethod) => u8aToHex(encoder.encodeCall(method));

const HOT = '5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6';
const HOT2 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
// The method builders do not touch `this`; calling them off the prototype runs the shipped
// code without a connection.
const client = SubtensorWSClient.prototype as unknown as Record<
    string,
    (params: unknown) => TransactionMethod
>;
const built = (name: string, params: unknown) => client[name].call({}, params);

describe('existing calls encode exactly as before the wrapper shapes were added', () => {
    // Bytes recorded through these same builders on the encoder as it stood on main b296d6c3,
    // each also decoded and re-encoded byte-identically by @polkadot/types.
    const cases: [string, () => TransactionMethod, string][] = [
        [
            'add_stake',
            () => built('buildStakeMethod', { hotkey: HOT, netuid: 0, amount: '1000000000' }),
            '0x070244966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826000000ca9a3b00000000',
        ],
        [
            'add_stake_limit',
            () =>
                built('buildStakeMethod', {
                    hotkey: HOT,
                    netuid: 7,
                    amount: '1000000000',
                    limitPrice: '12345',
                    allowPartial: true,
                }),
            '0x075844966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826070000ca9a3b00000000393000000000000001',
        ],
        [
            'remove_stake',
            () => built('buildUnstakeMethod', { hotkey: HOT, netuid: 0, amount: '5' }),
            '0x070344966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f82600000500000000000000',
        ],
        [
            'remove_stake_limit',
            () =>
                built('buildUnstakeMethod', {
                    hotkey: HOT,
                    netuid: 64,
                    amount: '18446744073709551615',
                    limitPrice: 1,
                    allowPartial: false,
                }),
            '0x075944966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f8264000ffffffffffffffff010000000000000000',
        ],
        [
            'swap_stake_limit',
            () =>
                built('buildSwapStakeLimitMethod', {
                    hotkey: HOT,
                    originNetuid: 1,
                    destinationNetuid: 2,
                    amount: '77',
                    limitPrice: '9',
                }),
            '0x075a44966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826010002004d00000000000000090000000000000000',
        ],
        [
            'move_stake_limit',
            () =>
                built('buildMoveStakeLimitMethod', {
                    originHotkey: HOT,
                    destinationHotkey: HOT2,
                    originNetuid: 3,
                    destinationNetuid: 4,
                    amount: '88',
                    limitPrice: '10',
                    allowPartial: true,
                }),
            '0x079544966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d0300040058000000000000000a0000000000000001',
        ],
        [
            'move_stake',
            () =>
                built('buildMoveStakeMethod', {
                    originHotkey: HOT,
                    destinationHotkey: HOT2,
                    originNetuid: 5,
                    destinationNetuid: 6,
                    amount: '99',
                }),
            '0x075544966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d050006006300000000000000',
        ],
        [
            'remove_stake_full_limit with a limit',
            () =>
                built('buildRemoveStakeFullLimitMethod', {
                    hotkey: HOT,
                    netuid: 8,
                    limitPrice: '11',
                }),
            '0x076744966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f8260800010b00000000000000',
        ],
        [
            'remove_stake_full_limit without a limit',
            () => built('buildRemoveStakeFullLimitMethod', { hotkey: HOT, netuid: 8 }),
            '0x076744966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826080000',
        ],
        [
            'transfer_keep_alive',
            () => built('buildTransferMethod', { dest: HOT2, amount: 123456789n }),
            '0x050300d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d56346f1d',
        ],
        [
            'batch_all',
            () =>
                client.buildBatchAllMethod.call({}, [
                    built('buildTransferMethod', { dest: HOT2, amount: 1n }),
                    built('buildStakeMethod', { hotkey: HOT, netuid: 0, amount: '2' }),
                ] as never),
            '0x0b0208050300d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d04070244966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f82600000200000000000000',
        ],
        [
            'submit_encrypted',
            () => client.buildShieldWrapperMethod.call({}, `0x${'ab'.repeat(40)}` as never),
            `0x1e01a0${'ab'.repeat(40)}`,
        ],
        [
            'stake_into_basket',
            () => buildStakeIntoBasketMethod(HOT, 500n),
            '0x079344966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826f401000000000000',
        ],
        [
            'claim_root_with_hotkey',
            () => buildClaimRootWithHotkeyMethod(HOT),
            '0x079444966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826',
        ],
        ['claim_root', () => buildClaimRootAllMethod(), '0x077900'],
        [
            'set_subnet_identity',
            () =>
                buildSetSubnetIdentityMethod(
                    12,
                    {
                        subnetName: 'n',
                        githubRepo: 'g',
                        subnetContact: 'c',
                        subnetUrl: 'u',
                        discord: 'd',
                        description: 'x',
                        logoUrl: 'l',
                    } as never,
                    '0x01'
                ),
            '0x074e0c00046e04670463047504640478046c0401',
        ],
        [
            'set_identity',
            () =>
                buildSetIdentityMethod(
                    {
                        name: 'n',
                        url: 'u',
                        githubRepo: 'g',
                        image: 'i',
                        discord: 'd',
                        description: 'x',
                    } as never,
                    '0x'
                ),
            '0x0744046e0475046704690464047800',
        ],
    ];

    it.each(cases)('%s', (_name, method, expected) => {
        expect(hex(method())).toBe(expected);
    });
});

describe('proxy and multisig calls encode to the independently produced bytes', () => {
    it.each(WRAPPER_VECTORS)('%s', (_name, method, expected) => {
        expect(hex(method)).toBe(expected);
    });
});

describe('a value the type cannot hold exactly is refused by name, never written', () => {
    const announce = (call_hash: string): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'announce',
        args: { real: B, call_hash },
    });
    const addProxy = (args: Record<string, unknown>): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'add_proxy',
        args: { delegate: B, proxy_type: 'Staking', delay: 0, ...args } as never,
    });
    const cancel = (timepoint: unknown): TransactionMethod => ({
        moduleName: 'Multisig',
        callName: 'cancel_as_multi',
        args: { threshold: 2, other_signatories: [B, C], timepoint, call_hash: H } as never,
    });
    const approve = (max_weight: unknown, threshold: unknown = 2): TransactionMethod => ({
        moduleName: 'Multisig',
        callName: 'approve_as_multi',
        args: {
            threshold,
            other_signatories: [B, C],
            maybe_timepoint: null,
            call_hash: H,
            max_weight,
        } as never,
    });

    it.each([
        ['a 31-byte hash', () => announce(`0x${'11'.repeat(31)}`), /exactly 32 bytes/],
        ['a 33-byte hash', () => announce(`0x${'11'.repeat(33)}`), /exactly 32 bytes/],
        ['odd-length hex', () => announce(`0x${'1'.repeat(63)}`), /Expected hex bytes/],
        ['an unknown proxy type', () => addProxy({ proxy_type: 'Everything' }), /Unknown variant/],
        [
            'a threshold over u16',
            () => approve({ ref_time: '0', proof_size: '0' }, 65536),
            /range of u16/,
        ],
        ['a fractional delay', () => addProxy({ delay: '1.5' }), /Expected an integer/],
        ['a negative delay', () => addProxy({ delay: -1 }), /range of u32/],
        ['an unsafe float delay', () => addProxy({ delay: 2 ** 53 }), /Expected an integer/],
        ['a missing struct field', () => cancel({ height: 1 }), /Missing field "index"/],
        [
            'an unknown struct field',
            () => cancel({ height: 1, index: 0, idx: 0 }),
            /Unknown field "idx"/,
        ],
        [
            'a misspelt Weight field',
            () => approve({ refTime: '0', proof_size: '0' }),
            /Unknown field "refTime"/,
        ],
        [
            'a compact weight over u64',
            () => approve({ ref_time: '18446744073709551616', proof_size: '0' }),
            /range of u64/,
        ],
        [
            'a string for a boolean',
            () =>
                ({
                    moduleName: 'Proxy',
                    callName: 'set_real_pays_fee',
                    args: { delegate: C, pays_fee: 'false' },
                }) as TransactionMethod,
            /Expected a boolean/,
        ],
        [
            'an argument the call does not take',
            () => addProxy({ force_proxy_type: 'Any' }),
            /Unknown argument "force_proxy_type"/,
        ],
        [
            'a non-call where a call goes',
            () =>
                ({
                    moduleName: 'Proxy',
                    callName: 'proxy',
                    args: { real: B, force_proxy_type: null, call: { remark: '0x' } },
                }) as TransactionMethod,
            /Expected a call/,
        ],
    ])('%s', (_name, method, error) => {
        expect(() => encoder.encodeCall(method())).toThrow(error);
    });
});

describe('the fee probe carries a wrapped call through the real encoder', () => {
    const multisigOverProxy = WRAPPER_VECTORS.find(([name]) =>
        name.startsWith('Multisig.as_multi opening')
    )![1];

    it('assembles the unsigned probe with the nested call as its last bytes', () => {
        const method = hex(multisigOverProxy);
        const payload: TransactionPayload = {
            address: HOT,
            blockHash: `0x${'22'.repeat(32)}`,
            blockNumber: '0x01',
            era: '0x1122',
            genesisHash: `0x${'11'.repeat(32)}`,
            method,
            nonce: '0x05',
            specVersion: '0x000001df',
            tip: '0x00',
            transactionVersion: '0x00000001',
            signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
            version: 4,
            withSignedTransaction: false,
        };
        const probe = (
            SubtensorWSClient.prototype as unknown as {
                buildProbeExtrinsic(signer: string, payload: TransactionPayload): Uint8Array;
            }
        ).buildProbeExtrinsic.call({}, HOT, payload);

        const [offset, length] = compactFromU8a(probe);
        expect(probe.length - offset).toBe(length.toNumber());
        const call = hexToU8a(method);
        expect(u8aEq(probe.slice(probe.length - call.length), call)).toBe(true);
        expect(
            u8aEq(
                probe,
                assembleSubtensorExtrinsic(
                    buildSubtensorSigningData(payload),
                    hexToU8a(A),
                    new Uint8Array(64),
                    1
                )
            )
        ).toBe(true);
    });
});
