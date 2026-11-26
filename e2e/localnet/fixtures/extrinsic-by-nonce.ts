import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { fromHex } from '@polkadot-api/utils';
import { blake2AsHex, decodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { expect } from '@playwright/test';
import type { ChainExtrinsicMatch, ChainHarness } from './chain';
import { E2E_UI_SETTLE_TIMEOUT_MS } from './config';

export interface ExtrinsicBeforeStep {
    signer: string;
    nonce: number;
    firstBlock: number;
}

/** Capture before the UI can sign. Only that signer may submit until the step is read. */
export async function captureExtrinsicBeforeStep(chain: ChainHarness, signer: string): Promise<ExtrinsicBeforeStep> {
    // Start after a finalized block, including any unfinalized block at capture time.
    const firstBlock = (await chain.finalizedBlockNumber()) + 1;
    return { signer, nonce: await chain.accountNonce(signer), firstBlock };
}

/**
 * INTENDED DIFFERENCE: the phone has no receipt. Attribute the step by the signed
 * extrinsic's account id AND the nonce captured before signing, never by a similar event.
 * Read canonical finalized blocks through ChainHarness, then keep the source's scoped
 * event/fee/deposit assertions. No new submission or chain mutation happens here.
 */
export async function extrinsicByNonce(
    chain: ChainHarness,
    before: ExtrinsicBeforeStep,
    timeoutMs = E2E_UI_SETTLE_TIMEOUT_MS,
): Promise<ChainExtrinsicMatch & { txHash: string; call: unknown }> {
    const client = await chain.connect();
    const metadata = (await client.request('state_getMetadata', [])) as `0x${string}`;
    const decode = getExtrinsicDecoder(fromHex(metadata));
    const signerKey = u8aToHex(decodeAddress(before.signer));
    const matches: Array<ChainExtrinsicMatch & { txHash: string; call: unknown }> = [];
    let nextBlock = before.firstBlock;
    await expect
        .poll(
            async () => {
                const lastBlock = await chain.finalizedBlockNumber();
                for (; nextBlock <= lastBlock; nextBlock += 1) {
                    const blockHash = (await client.request('chain_getBlockHash', [nextBlock])) as string | null;
                    if (!blockHash) throw new Error(`No finalized block hash at ${nextBlock}.`);
                    const extrinsics = await chain.blockExtrinsics(blockHash);
                    for (let extrinsicIndex = 0; extrinsicIndex < extrinsics.length; extrinsicIndex += 1) {
                        const encoded = extrinsics[extrinsicIndex];
                        const tx = decode(fromHex(encoded as `0x${string}`));
                        if (tx.type === 'bare') continue;
                        if (tx.type !== 'signed') throw new Error('Expected localnet signed v4 extrinsics.');
                        // AccountId32, directly or inside MultiAddress::Id, is decoded as ss58.
                        const address =
                            typeof tx.address === 'string'
                                ? tx.address
                                : tx.address?.type === 'Id'
                                  ? tx.address.value
                                  : undefined;
                        if (typeof address !== 'string') throw new Error('Unsupported extrinsic signer address.');
                        if (u8aToHex(decodeAddress(address)) !== signerKey) continue;
                        const nonce: unknown = tx.extra.CheckNonce;
                        if (typeof nonce !== 'number' && typeof nonce !== 'bigint')
                            throw new Error('Missing CheckNonce in signed extrinsic.');
                        if (BigInt(nonce) !== BigInt(before.nonce)) continue;
                        matches.push({
                            blockHash,
                            blockNumber: nextBlock,
                            extrinsicIndex,
                            events: await chain.extrinsicEvents(blockHash, extrinsicIndex),
                            txHash: blake2AsHex(encoded, 256),
                            call: tx.call,
                        });
                    }
                }
                return matches.length;
            },
            { timeout: timeoutMs, message: `Finalized extrinsic by ${before.signer} at nonce ${before.nonce}` },
        )
        .toBe(1);
    return matches[0];
}
