/**
 * Who the chain charges for a transaction, exactly as `ChargeTransactionPaymentWrapper` decides
 * (subtensor main, runtime/src/transaction_payment_wrapper.rs). Pure.
 *
 * - Only a top-level `Proxy.proxy` can move the fee off the signer, and only when its real has
 *   consented for that signer (`RealPaysFeeConsentV1(real, signer)`). Then the real pays — or,
 *   down at most three `proxy` levels in all, the real of each inner proxy that consented for
 *   the one above it; a level that is not a proxy may be a batch made only of proxy calls with
 *   one real, which pays if it consented. Never deeper, and never `proxy_announced`.
 * - Otherwise, a call from the coldkey-pays list signed by a hotkey with an owner is paid by
 *   that coldkey.
 * - Whenever someone other than the signer pays, the signer's tip is dropped.
 * - There is no fallback: a payer that cannot pay makes the transaction invalid, whoever signed.
 *
 * A fact this needs and was not given — a consent not read, a hotkey's owner not read — makes
 * the payer unknown, never guessed. The rules are those of spec 482, applied on every
 * runtime (2026-10-15): a later change shows as the chain's own answer after submission.
 */
import type { CallStructure } from './subtensor-call-decoder';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import { argOf } from './call-dispatch';

export type FeePayerRule =
    'signer' | 'real-consent' | 'nested-real-consent' | 'batch-real-consent' | 'coldkey-owner';

export type FeePayer =
    | {
          readonly payer: PublicKeyHex;
          readonly tipDropped: boolean;
          readonly rule: FeePayerRule;
      }
    /** A coldkey-pays call whose hotkey's owner was not read: refused, never guessed. */
    | { readonly payer: null; readonly rule: 'payer-unknown' };

export interface FeePayerFacts {
    /**
     * Whether `RealPaysFeeConsentV1(real, delegate)` is set at the pinned block; undefined when
     * that pair was not read.
     */
    readonly consents: (real: PublicKeyHex, delegate: PublicKeyHex) => boolean | undefined;
    /**
     * A hotkey's owning coldkey: null when it has none, undefined when not read. Only asked for
     * the coldkey-pays calls.
     */
    readonly hotkeyOwner?: (hotkey: PublicKeyHex) => PublicKeyHex | null | undefined;
}

/** `ColdkeyPaysFeeCalls` (runtime/src/fee_filters.rs 14-35) as of specs 478 to 482. */
export const COLDKEY_PAYS: ReadonlySet<string> = new Set([
    'SubtensorModule.set_weights',
    'SubtensorModule.set_mechanism_weights',
    'SubtensorModule.batch_set_weights',
    'SubtensorModule.commit_weights',
    'SubtensorModule.commit_mechanism_weights',
    'SubtensorModule.batch_commit_weights',
    'SubtensorModule.commit_crv3_mechanism_weights',
    'SubtensorModule.commit_timelocked_weights',
    'SubtensorModule.commit_timelocked_mechanism_weights',
    'SubtensorModule.reveal_weights',
    'SubtensorModule.reveal_mechanism_weights',
    'SubtensorModule.batch_reveal_weights',
    'SubtensorModule.serve_axon',
    'SubtensorModule.serve_axon_tls',
    'SubtensorModule.serve_prometheus',
    'SubtensorModule.associate_evm_key',
    'Commitments.set_commitment',
]);

const BATCHES = new Set(['batch', 'batch_all', 'force_batch']);

/** `MAX_REAL_PAYS_FEE_PROXY_DEPTH`: the `proxy` levels the wrapper follows, the top one included. */
const PROXY_FEE_DEPTH = 3;

function isProxy(call: CallStructure): boolean {
    return call.pallet === 'Proxy' && call.call === 'proxy';
}

/** A `proxy` call's real, as the account its `MultiAddress::Id` names. */
function realOf(call: CallStructure): PublicKeyHex | null {
    const value = argOf(call, 'real');
    if (value?.kind === 'variant' && value.name === 'Id' && value.value?.kind === 'account') {
        return value.value.publicKey;
    }
    return null;
}

function innerOf(call: CallStructure): CallStructure | null {
    const value = argOf(call, 'call');
    return value?.kind === 'call' ? value.call : null;
}

/** The one real of a non-empty batch made only of `proxy` calls, or null. */
function uniformBatchReal(call: CallStructure): PublicKeyHex | null {
    if (call.pallet !== 'Utility' || !BATCHES.has(call.call)) return null;
    const calls = argOf(call, 'calls');
    if (calls?.kind !== 'list' || calls.items.length === 0) return null;
    let real: PublicKeyHex | null = null;
    for (const item of calls.items) {
        if (item.kind !== 'call' || !isProxy(item.call)) return null;
        const itemReal = realOf(item.call);
        if (!itemReal || (real !== null && itemReal !== real)) return null;
        real = itemReal;
    }
    return real;
}

const UNKNOWN: FeePayer = { payer: null, rule: 'payer-unknown' };

/** Who pays for `top`, a transaction's own call, signed by `signer`. */
export function resolveFeePayer(
    top: CallStructure,
    signerKey: string,
    facts: FeePayerFacts
): FeePayer {
    const signer = publicKeyOf(signerKey);
    if (isProxy(top)) {
        const outerReal = realOf(top);
        const outer = outerReal ? facts.consents(outerReal, signer) : false;
        if (outer === undefined) return UNKNOWN;
        if (outerReal && outer) {
            // `resolve_real_fee_payer`: the nearest real that consented pays, one level at a time.
            let payer = outerReal;
            let rule: FeePayerRule = 'real-consent';
            let inner = innerOf(top);
            for (let level = 1; level < PROXY_FEE_DEPTH; level++) {
                if (!inner || !isProxy(inner)) {
                    const batchReal = inner ? uniformBatchReal(inner) : null;
                    const batched = batchReal ? facts.consents(batchReal, payer) : false;
                    if (batched === undefined) return UNKNOWN;
                    if (batchReal && batched) {
                        return { payer: batchReal, tipDropped: true, rule: 'batch-real-consent' };
                    }
                    break;
                }
                const innerReal = realOf(inner);
                const nested = innerReal ? facts.consents(innerReal, payer) : false;
                if (nested === undefined) return UNKNOWN;
                if (!innerReal || !nested) break;
                payer = innerReal;
                rule = 'nested-real-consent';
                inner = innerOf(inner);
            }
            return { payer, tipDropped: true, rule };
        }
    }
    if (COLDKEY_PAYS.has(`${top.pallet}.${top.call}`)) {
        const owner = facts.hotkeyOwner?.(signer);
        if (owner === undefined) return UNKNOWN;
        if (owner !== null) return { payer: owner, tipDropped: true, rule: 'coldkey-owner' };
    }
    return { payer: signer, tipDropped: false, rule: 'signer' };
}
