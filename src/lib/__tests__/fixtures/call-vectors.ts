import type { TransactionMethod } from '@/src/types/wallet';

/** Public keys: the relay.md testnet account, then Alice and Bob. */
export const A = '0x44966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f826';
export const B = '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';
export const C = '0x8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48';
export const H = `0x${'11'.repeat(32)}`;

export const remark: TransactionMethod = {
    moduleName: 'System',
    callName: 'remark',
    args: { remark: '0x6869' },
};
export const stake: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: { hotkey: A, netuid: '3', amount_staked: '1000' },
};
export const proxyStake: TransactionMethod = {
    moduleName: 'Proxy',
    callName: 'proxy',
    args: { real: B, force_proxy_type: 'Staking', call: stake },
};

/**
 * The proxy and multisig calls, in the wallet's own argument shape. Every expected value was
 * produced independently by @polkadot/types on the same spec-479 metadata.
 */
export const WRAPPER_VECTORS: [string, TransactionMethod, string][] = [
    [
        'Proxy.proxy',
        proxyStake,
        '0x100000d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d0108070244966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f8260300e803000000000000',
    ],
    [
        'Proxy.proxy without a forced type',
        {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: B, force_proxy_type: null, call: remark },
        },
        '0x100000d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d000000086869',
    ],
    [
        'Proxy.add_proxy',
        {
            moduleName: 'Proxy',
            callName: 'add_proxy',
            args: { delegate: B, proxy_type: 'NonTransfer', delay: '7200' },
        },
        '0x100100d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d03201c0000',
    ],
    [
        'Proxy.remove_proxy',
        {
            moduleName: 'Proxy',
            callName: 'remove_proxy',
            args: { delegate: B, proxy_type: 'Any', delay: 0 },
        },
        '0x100200d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d0000000000',
    ],
    [
        'Proxy.remove_proxies',
        { moduleName: 'Proxy', callName: 'remove_proxies', args: {} },
        '0x1003',
    ],
    [
        'Proxy.create_pure',
        {
            moduleName: 'Proxy',
            callName: 'create_pure',
            args: { proxy_type: 'Any', delay: '0', index: 0 },
        },
        '0x100400000000000000',
    ],
    [
        'Proxy.kill_pure',
        {
            moduleName: 'Proxy',
            callName: 'kill_pure',
            args: { spawner: A, proxy_type: 'Any', index: 0, height: '7858022', ext_index: 3 },
        },
        '0x10050044966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f8260000009a9ddf010c',
    ],
    [
        'Proxy.announce',
        { moduleName: 'Proxy', callName: 'announce', args: { real: B, call_hash: H } },
        `0x100600d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d${'11'.repeat(32)}`,
    ],
    [
        'Proxy.remove_announcement',
        { moduleName: 'Proxy', callName: 'remove_announcement', args: { real: B, call_hash: H } },
        `0x100700d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d${'11'.repeat(32)}`,
    ],
    [
        'Proxy.reject_announcement',
        {
            moduleName: 'Proxy',
            callName: 'reject_announcement',
            args: { delegate: C, call_hash: H },
        },
        `0x1008008eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48${'11'.repeat(32)}`,
    ],
    [
        'Proxy.proxy_announced',
        {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: C, real: B, force_proxy_type: 'Transfer', call: remark },
        },
        '0x1009008eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a4800d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010a0000086869',
    ],
    [
        'Proxy.set_real_pays_fee',
        {
            moduleName: 'Proxy',
            callName: 'set_real_pays_fee',
            args: { delegate: C, pays_fee: true },
        },
        '0x100b008eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a4801',
    ],
    ['Proxy.poke_deposit', { moduleName: 'Proxy', callName: 'poke_deposit', args: {} }, '0x100a'],
    [
        'Multisig.as_multi_threshold_1',
        {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [B, C], call: remark },
        },
        '0x0d0008d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a480000086869',
    ],
    [
        'Multisig.as_multi opening, wrapping a proxy call',
        {
            moduleName: 'Multisig',
            callName: 'as_multi',
            args: {
                threshold: 2,
                other_signatories: [B, C],
                maybe_timepoint: null,
                call: proxyStake,
                max_weight: { ref_time: '0', proof_size: '0' },
            },
        },
        '0x0d01020008d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a4800100000d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d0108070244966882fa674dce62ce21923a21deded6a6173bfc8aad154d53c4ef8b27f8260300e8030000000000000000',
    ],
    [
        'Multisig.as_multi executing',
        {
            moduleName: 'Multisig',
            callName: 'as_multi',
            args: {
                threshold: 2,
                other_signatories: [B, C],
                maybe_timepoint: { height: '7858022', index: 6 },
                call: remark,
                max_weight: { ref_time: '2000000000', proof_size: '65536' },
            },
        },
        '0x0d01020008d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a480166e77700060000000000086869030094357702000400',
    ],
    [
        'Multisig.approve_as_multi',
        {
            moduleName: 'Multisig',
            callName: 'approve_as_multi',
            args: {
                threshold: 3,
                other_signatories: [B, C],
                maybe_timepoint: { height: 100, index: 1 },
                call_hash: H,
                max_weight: { ref_time: '0', proof_size: '0' },
            },
        },
        `0x0d02030008d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48016400000001000000${'11'.repeat(32)}0000`,
    ],
    [
        'Multisig.cancel_as_multi',
        {
            moduleName: 'Multisig',
            callName: 'cancel_as_multi',
            args: {
                threshold: 2,
                other_signatories: [B, C],
                timepoint: { height: 100, index: 1 },
                call_hash: H,
            },
        },
        `0x0d03020008d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a486400000001000000${'11'.repeat(32)}`,
    ],
    [
        'Multisig.poke_deposit',
        {
            moduleName: 'Multisig',
            callName: 'poke_deposit',
            args: { threshold: 2, other_signatories: [B, C], call_hash: H },
        },
        `0x0d04020008d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48${'11'.repeat(32)}`,
    ],
];
