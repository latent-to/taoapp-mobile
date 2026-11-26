import type { DecodedCall } from '@/src/lib/subtensor-call-decoder';
import { dangersIn } from '../dangerous-calls';

const call = (pallet: string, name: string, inner: DecodedCall[] = []): DecodedCall => ({
    pallet,
    call: name,
    args: [],
    inner,
});

describe('dangersIn', () => {
    it('finds nothing in an everyday call', () => {
        expect(dangersIn(call('SubtensorModule', 'add_stake'))).toEqual([]);
        expect(dangersIn(call('Balances', 'transfer_keep_alive'))).toEqual([]);
    });

    it('names a coldkey swap, a proxy and a send-everything', () => {
        expect(dangersIn(call('SubtensorModule', 'swap_coldkey')).map(d => d.help)).toEqual([
            'dapp-danger-coldkey-swap',
        ]);
        expect(dangersIn(call('Proxy', 'add_proxy')).map(d => d.help)).toEqual([
            'dapp-danger-control',
        ]);
        expect(dangersIn(call('Balances', 'transfer_all')).map(d => d.help)).toEqual([
            'dapp-danger-send-all',
        ]);
    });

    it('names a coldkey swap announced to a plain address (spec 482)', () => {
        expect(
            dangersIn(call('SubtensorModule', 'announce_coldkey_swap_v2')).map(d => d.help)
        ).toEqual(['dapp-danger-coldkey-swap']);
    });

    it('finds one hidden deep inside batches and proxies, each kind once', () => {
        const hidden = call('Utility', 'batch_all', [
            call('SubtensorModule', 'add_stake'),
            call('Proxy', 'proxy', [
                call('Utility', 'batch', [
                    call('Balances', 'transfer_all'),
                    call('Balances', 'transfer_all'),
                ]),
            ]),
        ]);
        expect(dangersIn(hidden).map(d => d.help)).toEqual(['dapp-danger-send-all']);
    });

    it('names a call approved by its hash alone, unseen', () => {
        for (const [pallet, name] of [
            ['Multisig', 'approve_as_multi'],
            ['Proxy', 'announce'],
        ]) {
            expect(dangersIn(call(pallet, name)).map(d => d.help)).toEqual([
                'dapp-danger-blind-approval',
            ]);
        }
    });

    it('names a pure proxy killed, and an opaque contract call', () => {
        const [killPure] = dangersIn(call('Proxy', 'kill_pure'));
        expect(killPure.help).toBe('dapp-danger-kill-pure');
        expect(killPure.text).toBe('Destroys a pure proxy account, and all it holds');
        for (const name of ['call', 'create', 'create2']) {
            expect(dangersIn(call('EVM', name)).map(d => d.help)).toEqual([
                'dapp-danger-contract-call',
            ]);
        }
    });

    it('finds the new ones nested, too', () => {
        const nested = call('Utility', 'batch', [
            call('Multisig', 'as_multi', [call('EVM', 'call')]),
            call('Proxy', 'proxy', [call('Multisig', 'approve_as_multi')]),
        ]);
        expect(dangersIn(nested).map(d => d.help)).toEqual([
            'dapp-danger-contract-call',
            'dapp-danger-blind-approval',
        ]);
    });

    it('names one proxy removed, through a key or wrapped around a pure', () => {
        const [removed] = dangersIn(call('Proxy', 'remove_proxy'));
        expect(removed.help).toBe('dapp-danger-remove-proxy');
        expect(removed.text).toBe('Removes a proxy of this account');
        const wrapped = call('Proxy', 'proxy', [call('Proxy', 'remove_proxy')]);
        expect(dangersIn(wrapped).map(d => d.help)).toEqual(['dapp-danger-remove-proxy']);
    });

    it('names every proxy removed, a fee consent and a cancelled operation, nested too', () => {
        const nested = call('Utility', 'batch_all', [
            call('Proxy', 'proxy', [call('Proxy', 'remove_proxies')]),
            call('Proxy', 'set_real_pays_fee'),
            call('Multisig', 'as_multi', [call('Multisig', 'cancel_as_multi')]),
        ]);
        expect(dangersIn(nested).map(d => d.help)).toEqual([
            'dapp-danger-remove-proxies',
            'dapp-danger-fee-consent',
            'dapp-danger-cancel-operation',
        ]);
    });
});
