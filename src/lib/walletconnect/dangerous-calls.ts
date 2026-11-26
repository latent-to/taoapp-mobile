/**
 * Calls that read plainly and still cost everything: they hand the account, or control of
 * it, or all of its TAO to someone else. A site can ask for one in good faith — a bot given
 * a proxy, a coldkey moved on purpose — so they are signable, but never quietly: each one
 * found anywhere in a request, nested calls included, is named on the review in red.
 */
import type { HelpTopicId } from '@/src/lib/help-topics';
import type { DecodedCall } from '@/src/lib/subtensor-call-decoder';

export interface CallDanger {
    /** One line on the review. */
    readonly text: string;
    readonly help: HelpTopicId;
}

const COLDKEY_SWAP: CallDanger = {
    text: 'Moves everything this account holds to another key',
    help: 'dapp-danger-coldkey-swap',
};
const CONTROL: CallDanger = {
    text: 'Gives another account control of this one',
    help: 'dapp-danger-control',
};
const SEND_ALL: CallDanger = {
    text: 'Sends all of this account’s free TAO',
    help: 'dapp-danger-send-all',
};
const KILL_PURE: CallDanger = {
    text: 'Destroys a pure proxy account, and all it holds',
    help: 'dapp-danger-kill-pure',
};
/** A call approved by its hash: what it does is not in the request, so it cannot be shown. */
const BLIND_APPROVAL: CallDanger = {
    text: 'Approves a call it does not show',
    help: 'dapp-danger-blind-approval',
};
const REMOVE_PROXIES: CallDanger = {
    text: 'Removes every proxy of this account',
    help: 'dapp-danger-remove-proxies',
};
const REMOVE_PROXY: CallDanger = {
    text: 'Removes a proxy of this account',
    help: 'dapp-danger-remove-proxy',
};
const FEE_CONSENT: CallDanger = {
    text: 'Changes who pays a proxy’s fees',
    help: 'dapp-danger-fee-consent',
};
const CANCEL_OPERATION: CallDanger = {
    text: 'Cancels a multisig operation',
    help: 'dapp-danger-cancel-operation',
};
const CONTRACT_CALL: CallDanger = {
    text: 'Runs a smart contract TAOApp cannot read',
    help: 'dapp-danger-contract-call',
};

const DANGEROUS: Record<string, CallDanger> = {
    'SubtensorModule.swap_coldkey': COLDKEY_SWAP,
    'SubtensorModule.schedule_swap_coldkey': COLDKEY_SWAP,
    'SubtensorModule.announce_coldkey_swap': COLDKEY_SWAP,
    'SubtensorModule.announce_coldkey_swap_v2': COLDKEY_SWAP,
    'SubtensorModule.swap_coldkey_announced': COLDKEY_SWAP,
    'Proxy.add_proxy': CONTROL,
    'Proxy.create_pure': CONTROL,
    'Proxy.kill_pure': KILL_PURE,
    'Proxy.announce': BLIND_APPROVAL,
    'Multisig.approve_as_multi': BLIND_APPROVAL,
    'Proxy.remove_proxies': REMOVE_PROXIES,
    'Proxy.remove_proxy': REMOVE_PROXY,
    'Proxy.set_real_pays_fee': FEE_CONSENT,
    'Multisig.cancel_as_multi': CANCEL_OPERATION,
    'EVM.call': CONTRACT_CALL,
    'EVM.create': CONTRACT_CALL,
    'EVM.create2': CONTRACT_CALL,
    'Utility.as_derivative': CONTROL,
    'Balances.transfer_all': SEND_ALL,
};

/** Every danger in a call and the calls it carries, each named once. */
export function dangersIn(call: DecodedCall): CallDanger[] {
    const found = new Set<CallDanger>();
    const visit = (each: DecodedCall) => {
        const danger = DANGEROUS[`${each.pallet}.${each.call}`];
        if (danger) found.add(danger);
        each.inner.forEach(visit);
    };
    visit(call);
    return [...found];
}
