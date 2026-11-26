import type { TransactionMethod } from '@/src/types/wallet';
import { COLDKEY_PAYS, resolveFeePayer, type FeePayerFacts } from '../fee-payer';
import type { PublicKeyHex } from '../proxy-relations';
import { allCalls, key, read } from './fixtures/proxy-test-kit';

// The cases of runtime/src/transaction_payment_wrapper.rs (extract_real_fee_payer and its tests).
const SIGNER = key('signer');
const A = key('real a');
const B = key('real b');
const C = key('real c');
const D = key('real d');
const HOTKEY_OWNER = key('coldkey');

const remark: TransactionMethod = {
    moduleName: 'System',
    callName: 'remark',
    args: { remark: '0x01' },
};
const proxy = (real: PublicKeyHex, call: TransactionMethod): TransactionMethod => ({
    moduleName: 'Proxy',
    callName: 'proxy',
    args: { real, force_proxy_type: null, call },
});
const batch = (callName: string, calls: TransactionMethod[]): TransactionMethod => ({
    moduleName: 'Utility',
    callName,
    args: { calls },
});
const setWeights: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'set_weights',
    args: { netuid: 1, dests: [0], weights: [1], version_key: '0' },
};

function facts(consents: [PublicKeyHex, PublicKeyHex][], owner?: PublicKeyHex | null) {
    const set = new Set(consents.map(([real, delegate]) => `${real}:${delegate}`));
    return {
        consents: (real: PublicKeyHex, delegate: PublicKeyHex) => set.has(`${real}:${delegate}`),
        hotkeyOwner: owner === undefined ? undefined : () => owner,
    } satisfies FeePayerFacts;
}

const payer = (call: TransactionMethod, f: FeePayerFacts) => resolveFeePayer(read(call), SIGNER, f);

describe('who pays: the fee payer wrapper', () => {
    it('the signer pays by default and keeps its tip', () => {
        expect(payer(remark, facts([]))).toEqual({
            payer: SIGNER,
            tipDropped: false,
            rule: 'signer',
        });
        expect(payer(proxy(A, remark), facts([]))).toMatchObject({ payer: SIGNER });
    });

    it('case 1: a consenting real pays for its delegate, tip dropped', () => {
        expect(payer(proxy(A, remark), facts([[A, SIGNER]]))).toEqual({
            payer: A,
            tipDropped: true,
            rule: 'real-consent',
        });
    });

    it('consent is per pair: the real consenting for someone else does not pay', () => {
        expect(payer(proxy(A, remark), facts([[A, B]]))).toMatchObject({ payer: SIGNER });
    });

    it('case 2: the inner real pays when it consented for the outer real; else the outer pays', () => {
        const nested = proxy(B, proxy(A, remark));
        expect(
            payer(
                nested,
                facts([
                    [B, SIGNER],
                    [A, B],
                ])
            )
        ).toEqual({
            payer: A,
            tipDropped: true,
            rule: 'nested-real-consent',
        });
        expect(payer(nested, facts([[B, SIGNER]]))).toMatchObject({
            payer: B,
            rule: 'real-consent',
        });
        // The inner consent alone moves nothing: the outer has to consent first.
        expect(payer(nested, facts([[A, B]]))).toMatchObject({ payer: SIGNER });
    });

    it('three levels at most: the third real pays, a fourth is never looked at (spec 482)', () => {
        const three: [PublicKeyHex, PublicKeyHex][] = [
            [C, SIGNER],
            [B, C],
            [A, B],
        ];
        expect(payer(proxy(C, proxy(B, proxy(A, remark))), facts(three))).toEqual({
            payer: A,
            tipDropped: true,
            rule: 'nested-real-consent',
        });
        expect(
            payer(proxy(C, proxy(B, proxy(A, proxy(D, remark)))), facts([...three, [D, A]]))
        ).toMatchObject({ payer: A, rule: 'nested-real-consent' });
        // A consent missing at the third level stops at the second.
        expect(
            payer(
                proxy(C, proxy(B, proxy(A, remark))),
                facts([
                    [C, SIGNER],
                    [B, C],
                ])
            )
        ).toMatchObject({ payer: B, rule: 'nested-real-consent' });
    });

    it('a batch of proxies under two proxy levels pays; after three, no batch is looked at', () => {
        const batched = proxy(
            C,
            proxy(B, batch('batch_all', [proxy(A, remark), proxy(A, remark)]))
        );
        const consents: [PublicKeyHex, PublicKeyHex][] = [
            [C, SIGNER],
            [B, C],
            [A, B],
        ];
        expect(payer(batched, facts(consents))).toEqual({
            payer: A,
            tipDropped: true,
            rule: 'batch-real-consent',
        });
        expect(
            payer(
                proxy(C, proxy(B, proxy(A, batch('batch', [proxy(D, remark)])))),
                facts([...consents, [D, A]])
            )
        ).toMatchObject({ payer: A, rule: 'nested-real-consent' });
    });

    it.each(['batch', 'batch_all', 'force_batch'])(
        'case 3 (%s): one consenting real behind every item pays',
        callName => {
            const uniform = proxy(B, batch(callName, [proxy(A, remark), proxy(A, remark)]));
            expect(
                payer(
                    uniform,
                    facts([
                        [B, SIGNER],
                        [A, B],
                    ])
                )
            ).toEqual({
                payer: A,
                tipDropped: true,
                rule: 'batch-real-consent',
            });
        }
    );

    it('case 3 falls back to the outer real: mixed reals, a non-proxy item, an empty batch', () => {
        const both: [PublicKeyHex, PublicKeyHex][] = [
            [B, SIGNER],
            [A, B],
            [C, B],
        ];
        expect(
            payer(proxy(B, batch('batch', [proxy(A, remark), proxy(C, remark)])), facts(both))
        ).toMatchObject({ payer: B, rule: 'real-consent' });
        expect(
            payer(proxy(B, batch('batch', [proxy(A, remark), remark])), facts(both))
        ).toMatchObject({ payer: B, rule: 'real-consent' });
        expect(payer(proxy(B, batch('batch', [])), facts(both))).toMatchObject({
            payer: B,
            rule: 'real-consent',
        });
    });

    it('proxy_announced is never redirected, whatever the consents', () => {
        const announced: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: SIGNER, real: A, force_proxy_type: null, call: remark },
        };
        expect(payer(announced, facts([[A, SIGNER]]))).toMatchObject({ payer: SIGNER });
    });

    it('the envelope, a one-item batch: the leaf pays even with the real consenting', () => {
        // As `envelopedStage` builds it (`route-calls.ts`), and as batch_all.
        for (const kind of ['batch', 'batch_all'] as const) {
            expect(payer(batch(kind, [proxy(A, remark)]), facts([[A, SIGNER]]))).toEqual({
                payer: SIGNER,
                tipDropped: false,
                rule: 'signer',
            });
        }
    });

    it('a multisig at the top is paid by the signatory that submits it', () => {
        const multi: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [B], call: proxy(A, remark) },
        };
        expect(payer(multi, facts([[A, SIGNER]]))).toMatchObject({ payer: SIGNER });
    });

    it("a coldkey-pays call signed by a hotkey is paid by the hotkey's owner, tip dropped", () => {
        expect(payer(setWeights, facts([], HOTKEY_OWNER))).toEqual({
            payer: HOTKEY_OWNER,
            tipDropped: true,
            rule: 'coldkey-owner',
        });
        expect(payer(setWeights, facts([], null))).toMatchObject({ payer: SIGNER });
        // Its owner not read: refused, never guessed.
        expect(payer(setWeights, facts([]))).toEqual({ payer: null, rule: 'payer-unknown' });
        // Only at the top: under a proxy, the proxy rule decides.
        expect(payer(proxy(A, setWeights), facts([]))).toMatchObject({ payer: SIGNER });
    });

    it('a real-consent proxy takes precedence and needs no owner read', () => {
        expect(payer(proxy(A, setWeights), facts([[A, SIGNER]]))).toMatchObject({ payer: A });
    });
});

describe('who pays: what was not read is never guessed', () => {
    const partial = (known: Record<string, boolean>): FeePayerFacts => ({
        consents: (real, delegate) => known[`${real}:${delegate}`],
    });

    it('an unread consent makes the payer unknown, at every level the wrapper looks', () => {
        expect(payer(proxy(A, remark), partial({}))).toEqual({
            payer: null,
            rule: 'payer-unknown',
        });
        expect(payer(proxy(B, proxy(A, remark)), partial({ [`${B}:${SIGNER}`]: true }))).toEqual({
            payer: null,
            rule: 'payer-unknown',
        });
        expect(
            payer(
                proxy(B, batch('batch', [proxy(A, remark)])),
                partial({ [`${B}:${SIGNER}`]: true })
            )
        ).toEqual({ payer: null, rule: 'payer-unknown' });
        // At the third level too, a proxy's and a batch's.
        const twoKnown = { [`${C}:${SIGNER}`]: true, [`${B}:${C}`]: true };
        expect(payer(proxy(C, proxy(B, proxy(A, remark))), partial(twoKnown))).toEqual({
            payer: null,
            rule: 'payer-unknown',
        });
        expect(
            payer(proxy(C, proxy(B, batch('batch', [proxy(A, remark)]))), partial(twoKnown))
        ).toEqual({ payer: null, rule: 'payer-unknown' });
        // Without the outer consent, nothing below is looked at.
        expect(
            payer(proxy(B, proxy(A, remark)), partial({ [`${B}:${SIGNER}`]: false }))
        ).toMatchObject({ payer: SIGNER, rule: 'signer' });
    });

    it('every coldkey-pays call names a call of the 479 runtime', () => {
        const names = new Set(allCalls().map(call => `${call.pallet}.${call.call}`));
        expect(COLDKEY_PAYS.size).toBe(17);
        for (const name of COLDKEY_PAYS) expect([name, names.has(name)]).toEqual([name, true]);
    });

    it('a real named by anything but its account id never redirects the fee', () => {
        // The wallet's encoder writes only `Id`; a call from elsewhere may name `Index`.
        const byId = read(proxy(A, remark));
        const byIndex = {
            ...byId,
            args: byId.args.map(arg =>
                arg.name === 'real'
                    ? {
                          ...arg,
                          value: {
                              kind: 'variant' as const,
                              name: 'Index',
                              index: 1,
                              value: { kind: 'int' as const, value: 7n },
                          },
                      }
                    : arg
            ),
        };
        expect(resolveFeePayer(byIndex, SIGNER, facts([[A, SIGNER]]))).toMatchObject({
            payer: SIGNER,
        });
    });
});
