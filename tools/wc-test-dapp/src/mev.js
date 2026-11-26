/**
 * MEV Shield, the way a site does it: the transaction is signed, encrypted to the key of the
 * block author two blocks ahead, and sent inside `MevShield.submit_encrypted` — by the user
 * (direct) or by a relay that wraps it and pays the wrapper (relay).
 *
 * The same algorithm as the app (`src/lib/mev-shield.ts`), the browser extension and
 * tao.app: ML-KEM-768 encapsulation to `MevShield.NextKey`, the shared secret as the
 * XChaCha20-Poly1305 key, and the layout
 *   twox128(pk) ‖ u16 LE len(kem_ct) ‖ kem_ct ‖ nonce(24) ‖ aead(plaintext)
 * where the plaintext is the whole signed inner extrinsic.
 */
import { createMlKem768 } from 'mlkem';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { u8aToHex } from '@polkadot/util';
import { xxhashAsU8a } from '@polkadot/util-crypto';

/**
 * The inner transaction must outlive the wrapper (held to 8 blocks by the runtime). Products
 * use 16 for a signer in the same app; a phone signs twice with a person in between, and an
 * inner transaction born before a slow first approval can die in the very block the wrapper
 * lands in — so 32, as the app itself uses for relay.
 */
const INNER_ERA = 32;
const WRAPPER_ERA = 8;
/** The inner transaction lands in the wrapper's block or right after it. */
const INNER_SCAN_BLOCKS = 3;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readNextKey(api) {
    const [key, expiresAt, header] = await Promise.all([
        api.query.mevShield.nextKey(),
        api.query.mevShield.nextKeyExpiresAt?.() ?? Promise.resolve(null),
        api.rpc.chain.getHeader(),
    ]);
    if (key.isNone) throw new Error('The chain publishes no MEV Shield key right now');
    const pk = key.unwrap().toU8a(true);
    if (pk.length !== 1184) throw new Error(`Unexpected MEV Shield key length ${pk.length}`);
    const head = header.number.toNumber();
    const expiry = expiresAt && !expiresAt.isNone ? Number(expiresAt.unwrap().toString()) : null;
    // A NextKey read at head H opens only in the block it was published for.
    const target = expiry !== null ? expiry - 1 : head + 2;
    return { pk, head, target };
}

export async function encryptForShield(pk, plaintext) {
    const kem = await createMlKem768();
    const [kemCt, sharedSecret] = kem.encap(pk);
    const nonce = crypto.getRandomValues(new Uint8Array(24));
    const sealed = xchacha20poly1305(sharedSecret, nonce, new Uint8Array(0)).encrypt(plaintext);
    const out = new Uint8Array(16 + 2 + kemCt.length + 24 + sealed.length);
    let at = 0;
    out.set(xxhashAsU8a(pk, 128), at);
    at += 16;
    out[at++] = kemCt.length & 0xff;
    out[at++] = kemCt.length >> 8;
    out.set(kemCt, at);
    at += kemCt.length;
    out.set(nonce, at);
    at += 24;
    out.set(sealed, at);
    return out;
}

/** Whether the inner transaction ran: found by its hash in `from` or the next few blocks. */
export async function findInner(api, innerHash, fromNumber) {
    for (let number = fromNumber; number <= fromNumber + INNER_SCAN_BLOCKS; number++) {
        let hash = null;
        for (let wait = 0; wait < 40; wait++) {
            const head = (await api.rpc.chain.getHeader()).number.toNumber();
            if (head >= number) {
                hash = await api.rpc.chain.getBlockHash(number);
                break;
            }
            await sleep(1000);
        }
        if (!hash) break;
        const block = await api.rpc.chain.getBlock(hash);
        const index = block.block.extrinsics.findIndex(ext => ext.hash.toHex() === innerHash);
        if (index < 0) continue;
        const events = await api.query.system.events.at(hash);
        const own = events.filter(
            ({ phase }) => phase.isApplyExtrinsic && phase.asApplyExtrinsic.toNumber() === index
        );
        const failed = own.find(({ event }) => api.events.system.ExtrinsicFailed.is(event));
        let error = null;
        if (failed) {
            const dispatchError = failed.event.data[0];
            if (dispatchError.isModule) {
                const meta = api.registry.findMetaError(dispatchError.asModule);
                error = `${meta.section}.${meta.name}`;
            } else {
                error = dispatchError.toString();
            }
        }
        return { found: true, block: number, index, ok: !failed, error };
    }
    return { found: false };
}

/**
 * Direct: the user signs the inner transaction (nonce n+1), then the wrapper (nonce n) that
 * carries it encrypted; the wrapper is sent so it lands in the block the key opens in.
 * `progress(text, rows)` reports each step to the page.
 */
export async function shieldDirect({ api, address, signer, call, progress, trace = () => {} }) {
    const nonce = (await api.rpc.system.accountNextIndex(address)).toNumber();
    progress('Sign the inner transaction in TAOApp (1 of 2)…');
    const inner = await call.signAsync(address, {
        signer,
        nonce: nonce + 1,
        era: INNER_ERA,
        withSignedTransaction: true,
    });
    const innerHash = inner.hash.toHex();

    for (let attempt = 1; attempt <= 3; attempt++) {
        const { pk, target } = await readNextKey(api);
        const ciphertext = await encryptForShield(pk, inner.toU8a());
        const wrapper = api.tx.mevShield.submitEncrypted(u8aToHex(ciphertext));
        progress(`Sign the encrypted wrapper in TAOApp (2 of 2, try ${attempt})…`, [
            ['Inner tx', innerHash],
            ['Key opens in block', String(target)],
        ]);
        await wrapper.signAsync(address, {
            signer,
            nonce,
            era: WRAPPER_ERA,
            withSignedTransaction: true,
        });
        trace('wrapper signed', { attempt, target, wrapperHash: wrapper.hash.toHex() });

        // Held until the block before the one the key opens in; past it, the wrapper would
        // land with its fee paid and the inner transaction unopenable — sign it again.
        let late = false;
        for (let poll = 0; poll < 90; poll++) {
            const head = (await api.rpc.chain.getHeader()).number.toNumber();
            if (poll === 0) trace('hold', { head, target });
            if (head >= target) {
                late = true;
                break;
            }
            if (head >= target - 1) break;
            await sleep(400);
        }
        if (late) {
            progress(`The key moved on before the wrapper was signed (try ${attempt}); again…`);
            continue;
        }

        trace('sending wrapper', { head: (await api.rpc.chain.getHeader()).number.toNumber() });
        const included = await new Promise((resolve, reject) => {
            wrapper
                .send(({ status, dispatchError }) => {
                    trace('wrapper status', status.type);
                    if (dispatchError) reject(new Error(`Wrapper failed: ${dispatchError}`));
                    else if (status.isInBlock) resolve(status.asInBlock);
                    else if (status.isDropped || status.isInvalid || status.isUsurped)
                        reject(new Error(`Wrapper ${status.type}`));
                })
                .catch(reject);
        });
        const blockNumber = (await api.rpc.chain.getHeader(included)).number.toNumber();
        progress('Wrapper included; looking for the inner transaction…');
        const outcome = await findInner(api, innerHash, blockNumber);
        return {
            mode: 'direct',
            wrapperBlock: blockNumber,
            wrapperHash: wrapper.hash.toHex(),
            innerHash,
            ...outcome,
        };
    }
    throw new Error('The key moved on three times before the wrapper was signed in time');
}

/**
 * Relay: the user signs one transaction (the call, with the relay's fee in a batch when it
 * charges one); the page encrypts it and posts only the ciphertext; the relay wraps it,
 * signs and pays the wrapper.
 */
export async function shieldViaRelay({ api, address, signer, call, relayBase, progress }) {
    const config = await (await fetch(`${relayBase}/api/relay/`)).json();
    const tx =
        config.fee > 0 && config.fee_recipient
            ? api.tx.utility.batchAll([
                  api.tx.balances.transferKeepAlive(config.fee_recipient, config.fee),
                  call,
              ])
            : call;
    const nonce = (await api.rpc.system.accountNextIndex(address)).toNumber();
    progress('Sign the transaction in TAOApp…', [
        ['Relay', relayBase],
        ['Relay fee', `${config.fee} rao to ${config.fee_recipient ?? '—'}`],
    ]);
    const inner = await tx.signAsync(address, {
        signer,
        nonce,
        era: INNER_ERA,
        withSignedTransaction: true,
    });
    const innerHash = inner.hash.toHex();
    const { pk } = await readNextKey(api);
    const ciphertext = await encryptForShield(pk, inner.toU8a());
    progress('Sent to the relay; waiting for the wrapper…', [['Inner tx', innerHash]]);
    const response = await fetch(`${relayBase}/api/relay/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: address, ciphertext: u8aToHex(ciphertext) }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Relay ${response.status}: ${body.detail ?? 'refused'}`);
    const blockNumber =
        body.included_in_block ||
        (await api.rpc.chain.getHeader(body.block_hash)).number.toNumber();
    progress('Wrapper included by the relay; looking for the inner transaction…');
    const outcome = await findInner(api, innerHash, blockNumber);
    return {
        mode: 'relay',
        wrapperBlock: blockNumber,
        submissionId: body.submission_id,
        innerHash,
        ...outcome,
    };
}
