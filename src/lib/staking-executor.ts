import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import { ExtrinsicSubmissionUncertainError, ReviewMovedError } from '@/src/types/ledger';
import type { LedgerTransactionTracking, LedgerTransactionRequest } from '@/src/types/ledger';
import type { LedgerOperationOptions, TransactionPublicationGuard } from '@/src/types/ledger';
import { LedgerOperationError } from '@/src/types/ledger';
import {
    reservationFromPayload,
    transactionValidityFromPayload,
    type TransactionSettlement,
    type TransactionValidity,
    type NonceReservation,
} from './pending-transactions';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import type { InclusionReceipt } from './subtensor-ws-client';
import type {
    ExtrinsicMonitorOutcome,
    TransactionToastAbout,
} from '@/src/contexts/TransactionMonitorContext';
import type { RelaySubmissionResult } from './relay-client';
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import {
    SHIELD_INNER_SCAN_BLOCKS,
    SHIELD_WRAPPER_BLOCK_MARGIN,
    SHIELD_WRAPPER_BLOCK_WINDOW,
    resolveShieldOutcome,
    type ShieldOutcome,
    type WatchedLookup,
} from '@/src/lib/swap/shield-outcome';
import { buildRelayedMethod } from '@/src/lib/swap/fee';
import { getMevModeSupport, isMevModeSupported, type SwapMevMode } from '@/src/lib/swap/mev-mode';
import {
    describeShieldOutcome,
    relayRefusedSentence,
    shieldVerdict,
    type TransactionStory,
} from '@/src/lib/transaction-copy';
import {
    payloadSpecVersion,
    type TransactionMethod,
    type TransactionPayload,
} from '@/src/types/wallet';
import type { RouteLayer } from './route-calls';
import { hasTaoAppRelay } from '@/src/backendless/features';

export type PreparedStakingStatus =
    | 'signing'
    | 'submitting'
    | 'relay_encrypting'
    | 'relay_submitting'
    /** Second signature of the on-chain shield: the wrapper carrying the ciphertext. */
    | 'signing_wrapper'
    /** The node took it into its pool: it is out of our hands and on its way to a block. */
    | 'accepted'
    /** Checking a known transaction whose chain outcome is still unresolved. */
    | 'verifying';

/**
 * `inner` is where the trade itself landed — in an encrypted submission, the decrypted
 * extrinsic, not its courier — so what it did can be read back from its events. Absent
 * only when the lookup that found it could not say where.
 */
export type PreparedStakingOutcome =
    | { status: 'included'; relay: false; extrinsicHash: string; inner?: InclusionReceipt }
    | {
          status: 'included';
          relay: true;
          submissionId: string;
          blockHash: string;
          inner?: InclusionReceipt;
      }
    /**
     * `landed` when the chain included the trade and rejected it: a verdict, and the
     * journal can close. Without it the failure came before any block saw the trade.
     */
    /**
     * `message` and `errorName` are the chain's own words, when it said no; `landedAt` where
     * the refused trade sits, when the watch saw its block.
     */
    | {
          status: 'failed';
          landed?: true;
          refused?: true;
          message?: string;
          errorName?: string;
          landedAt?: LandedAt;
      }
    | { status: 'timeout' }
    /**
     * The encrypted trade did not happen. Which of the two ways it did not happen decides
     * whether the user paid anything, so the outcome is carried rather than flattened.
     */
    | { status: 'shield_missed'; outcome: ShieldOutcome };

export interface PreparedStakingDependencies {
    buildTransactionPayload(
        address: string,
        method: TransactionMethod
    ): Promise<TransactionPayload>;
    buildMevRelayTransactionPayload(
        address: string,
        method: TransactionMethod
    ): Promise<TransactionPayload>;
    buildTransferMethod(params: { dest: string; amount: bigint }): TransactionMethod;
    buildBatchAllMethod(calls: TransactionMethod[]): TransactionMethod;
    /**
     * The only way this executor signs. One intent per execution: the
     * "Confirm transactions" prompt runs once, before the first signature,
     * and the MEV wrapper with its block-window retries rides the same
     * consent — a prompt inside the wrapper's timing race would burn the
     * window and ask again on every retry. `deviceConfirmed` for Ledger:
     * the device's buttons are the consent.
     */
    createTransactionIntent(input: { deviceConfirmed: boolean }): {
        signTransaction(
            payload: TransactionPayload,
            options?: LedgerOperationOptions
        ): Promise<string>;
        /** Signs as another local account — the personal relay, never the trader. */
        signTransactionAs(walletId: string, payload: TransactionPayload): Promise<string>;
        /** Signs as a routed trade's in-app leaf for the account in view (`input.leaf`). */
        signAsLeaf?(
            route: { readonly leaf: string; readonly target: string },
            payload: TransactionPayload
        ): Promise<string>;
    };
    submitSignedExtrinsic(
        signedExtrinsic: string,
        guard?: TransactionPublicationGuard
    ): Promise<string>;
    confirmAfterSubmit(params: {
        extrinsicHash: string;
        tracking?: LedgerTransactionTracking;
        story: TransactionStory;
        fromBlockNumber?: number;
    }): Promise<ExtrinsicMonitorOutcome>;
    /**
     * Looks for one extrinsic without announcing anything.
     *
     * An encrypted submission needs two lookups to produce one verdict, and a monitor that
     * toasts on each would narrate the courier's journey instead of the trade's outcome.
     */
    watchExtrinsic(params: {
        tracking?: LedgerTransactionTracking;
        extrinsicHash: string;
        fromBlockNumber?: number;
        blockWindow: number;
        /** A routed trade's layers: its verdict is the call it carried, not the wrapper's. */
        route?: readonly RouteLayer[];
    }): Promise<WatchedLookup>;
    /** Says the trade is being confirmed, while the two lookups run. */
    showConfirming(story: TransactionStory, about?: TransactionToastAbout): void;
    /** Says how it went, once, after both lookups have settled. */
    reportShieldOutcome(
        outcome: ShieldOutcome,
        story: TransactionStory,
        about?: TransactionToastAbout
    ): void;
    /** Signs the trade itself; never broadcast, only encrypted into the wrapper. */
    buildShieldInnerPayload(
        address: string,
        method: TransactionMethod,
        nonce: number
    ): Promise<TransactionPayload>;
    /** Signs `MevShield.submit_encrypted`; the runtime caps its era at 8 blocks. */
    buildShieldWrapperPayload(
        address: string,
        method: TransactionMethod,
        nonce?: number
    ): Promise<TransactionPayload>;
    buildShieldWrapperMethod(ciphertextHex: string): TransactionMethod;
    getAccountNonce(address: string): Promise<number>;
    /** blake2-256 of a signed extrinsic, which is how a block is searched for it. */
    hashExtrinsic(signedExtrinsic: string): string;
    getBlockNumber(): Promise<number>;
    /**
     * The number of the block a hash names, or null when the chain has no such block.
     * A relay receipt always carries the block hash and only sometimes the number.
     */
    getBlockNumberForHash(blockHash: string): Promise<number | null>;
    /** The key two blocks out: what every shield path encrypts with (see `send`). */
    getMevShieldNextKey(): Promise<Uint8Array>;
    /** The block that key stops opening; null when the chain has not published one. */
    getMevShieldNextKeyExpiry(): Promise<number | null>;
    /** Injectable clock for the submission hold; tests replace it. */
    pause?(ms: number): Promise<void>;
    /**
     * Books the nonce an encrypted trade holds out of the pool's sight, so this account
     * signs nothing that could take it (see `NonceReservation`). Awaited before anything
     * leaves the device: a booking that could not be written stops the send.
     */
    reserveNonce(reservation: NonceReservation, scope?: NetworkCacheScope): Promise<void>;
    /** Only for a trade that provably never left the device. */
    releaseNonce(address: string, nonce: number, scope?: NetworkCacheScope): Promise<void>;
    encryptForMevShield(publicKey: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array>;
    submitViaRelay(
        input: { author: string; ciphertext: string },
        relay: TaoNetworkRelay
    ): Promise<RelaySubmissionResult>;
    /** Acceptance is not yet success: the verdict is left to `reportShieldOutcome`. */
    runSubmitWithConfirmingToast(params: {
        tracking?: LedgerTransactionTracking;
        submit: () => Promise<void>;
        story: TransactionStory;
        activity?: string;
    }): Promise<void>;
}

export interface ExecutePreparedStakingInput {
    signingProfile?: 'standard' | 'ledger';
    ledger?: LedgerTransactionRequest;
    address: string;
    method: TransactionMethod;
    /**
     * How the trade reaches the chain. Comes off the frozen snapshot, so what executes is
     * the mode that was reviewed — the point of the whole arrangement.
     */
    mode: SwapMevMode;
    /**
     * The relay to submit through, required by `external` and ignored otherwise.
     *
     * The fee address and price come with it rather than being constants here: a relay is
     * something we deploy per network, and its price is the relay's to set.
     */
    relay: TaoNetworkRelay | null;
    /** The user's own account that signs and pays for the wrapper in `personal` mode. */
    personalRelay: { walletId: string; address: string } | null;
    /**
     * The trading account signs without leaving the app. An encrypted wrapper is only
     * openable in one block (~12 s): a signer that needs a round trip to another app
     * cannot make that window twice, so a missed window is retried only when signing
     * is local. A personal relay always signs locally, whatever the trader uses.
     */
    localWrapperSigner: boolean;
    /** What is being sent, for every word said about it (see `transaction-copy`). */
    story: TransactionStory;
    /**
     * A trade signed through a route: `address` is its in-app leaf and `method` the
     * route's own `proxy(…)`, which the leaf signs for the account in view — the trade and,
     * directly, its wrapper — inside the one consent. The shield goes around the route, never
     * inside it. `methodHex` is the stage as judged: anything else is not signed.
     */
    leaf?: {
        readonly walletId: string;
        readonly target: string;
        readonly methodHex: string;
        /** The chain and runtime the route was judged on: a payload for another is not signed. */
        readonly genesisHash: string;
        readonly specVersion: number;
        /** The stage's layers: whether the trade ran is read from them. */
        readonly layers: readonly RouteLayer[];
    };
    onStatus(status: PreparedStakingStatus): void;
    /**
     * Fired as soon as the node accepts the extrinsic, before confirmation.
     * This is the only moment a pending-transaction journal can record a hash that is
     * already in flight — after this point the transaction outlives the app.
     */
    onSubmitted?(record: {
        extrinsicHash: string;
        wrapperHash?: string;
        blockNumberAtSubmit?: number;
        shielded?: boolean;
        signedValidity?: TransactionValidity;
        /** The nonce the trade booked, so a verdict reached after a restart can free it. */
        bookedNonce?: number;
    }): void;
    /**
     * Fired when a relay explicitly refused the envelope after `onSubmitted` already
     * announced the hash. The trade never left the device, so whatever was written down
     * on `onSubmitted` must be taken back — otherwise it resurfaces later as a failure.
     * Only for a trade that reached no verdict: one that did (the relay said no, the wrapper
     * never landed) is returned as an outcome, and the caller settles it (`stakingSettlement`).
     */
    onRejected?(record: { extrinsicHash: string }): void;
    /**
     * Awaited before the bytes can leave the device, once per attempt, on every way an in-app
     * key sends: the journal entry this writes is what holds the account when the trade's fate
     * is not known, past a kill, an account switch or a dropped review. A failed write stops
     * the send: nothing goes out that the app could not find again.
     */
    onBeforeSubmit?(record: {
        extrinsicHash: string;
        blockNumberAtSubmit: number;
        wrapperHash?: string;
        shielded?: boolean;
        signedValidity?: TransactionValidity;
        bookedNonce?: number;
    }): Promise<void>;
    /**
     * The point of no return, fired at the instant the signed bytes are handed to the
     * network — to the node for a direct or shielded trade, to the relay for an external
     * one — and never earlier. Past it the trade may land without us, so a failure is a
     * failure to *confirm*. Status changes are not this signal: the shield announces
     * `submitting` while it still holds the envelope for its block, and a connection lost
     * in that hold sends nothing at all.
     */
    onHandedOff?(): void;
}

/**
 * The node answered and turned the extrinsic down — as opposed to an answer that never
 * came. The client raises a node's own error as `RPC Error: <message> (<code>)`. The one
 * code that is not a refusal is 1013, "already imported": that transaction is in the pool.
 */
export function nodeRefused(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const code = /^RPC Error: .*\((-?\d+)\)$/.exec(message)?.[1];
    return code !== undefined && Number(code) !== 1013;
}

/** How often the submission hold re-reads the head while waiting out a block. */
const SHIELD_SUBMIT_POLL_MS = 400;
/** ≈36 s — three block times: a head this quiet is a stalled node, not a slow one. */
const SHIELD_SUBMIT_MAX_POLLS = 90;

/**
 * The block a wrapper encrypted with a given key can be opened in.
 *
 * Exactly one. The chain announces a key and records when it stops being usable; it is
 * the author of the block *before* that who holds it. `NextKeyExpiresAt` is set three
 * blocks ahead, so its key opens the block after next.
 */
function shieldTargetBlock(expiresAt: number): number {
    return expiresAt - 1;
}

async function executeOnChainShield(
    input: ExecutePreparedStakingInput,
    dependencies: PreparedStakingDependencies,
    signers: ReturnType<PreparedStakingDependencies['createTransactionIntent']>
): Promise<PreparedStakingOutcome> {
    if (input.mode === 'personal' && !input.personalRelay) {
        throw new Error('No relay account is configured');
    }
    // A relay account that IS the trading account is not a second account at all: the
    // wrapper and the trade come from one account, so they are signed exactly as `direct`
    // signs them — wrapper on the current nonce, the trade on the next. Treated as a
    // separate relay, both would take the same nonce and the chain would refuse one.
    const personalRelay =
        input.mode === 'personal' && input.personalRelay?.address !== input.address
            ? input.personalRelay
            : null;

    const nonce = await dependencies.getAccountNonce(input.address);

    // The trade itself, signed but never broadcast: it reaches the chain only as ciphertext.
    // Signing the wrapper from this same account is what forces the bump — the author
    // includes the decrypted inner *after* the wrapper, in the same block. A separate relay
    // account carries its own nonce, so the trade keeps the current one.
    const innerPayload = await dependencies.buildShieldInnerPayload(
        input.address,
        input.method,
        personalRelay ? nonce : nonce + 1
    );
    if (
        input.leaf &&
        (innerPayload.method.toLowerCase() !== input.leaf.methodHex.toLowerCase() ||
            innerPayload.address !== input.address ||
            innerPayload.genesisHash?.toLowerCase() !== input.leaf.genesisHash.toLowerCase() ||
            payloadSpecVersion(innerPayload) !== input.leaf.specVersion)
    ) {
        throw new Error('The transaction to sign is not the one that was checked');
    }
    input.onStatus('signing');
    const signedInner = input.ledger
        ? await input.ledger.sign(innerPayload, signers.signTransaction)
        : await signTrader(input, signers, innerPayload);
    const booking = reservationFromPayload(input.address, innerPayload);
    await dependencies.reserveNonce(
        booking,
        ...(input.ledger ? [input.ledger.tracking.scope] : [])
    );

    // Known before anything is sent: the journal and the activity name the trade by it.
    const innerHash = dependencies.hashExtrinsic(signedInner);

    // Until the wrapper is handed to the node nothing has left the device, and the booking
    // goes with any failure on the way. From the hand-off on it stays — the node may have
    // taken the wrapper even when the call does not say so, and only the chain can tell —
    // unless the node itself said no: then there is nothing of ours in its pool.
    // Whether this device's journal holds the trade yet (`onBeforeSubmit`): a Ledger's owner
    // writes its own only as it hands over, and a toast opens only a row that exists.
    let recorded = false;
    let handedOff = false;
    const linked = () =>
        recorded || (input.ledger !== undefined && handedOff) ? { activity: innerHash } : {};
    /**
     * A wrapper is openable in exactly one block: `NextKey` read at head H belongs to the
     * author of H+2, and only that author holds its secret. Everything here serves one
     * sentence: *the wrapper must reach the pool after H+1 is sealed and before H+2 is
     * built.* Earlier, and the author of H+1 includes what it cannot open — the fee is
     * spent, the trade silently is not (proven on-chain: our sub-second sends were burned
     * one block before their window, 9126997/9127192). Later, and the wrapper reaches the
     * window's author mid-block, last in line, and the trade inside is dropped at the
     * block's deadline (9126938/9127600 — both wrappers dead last in their block).
     *
     * So the envelope is prepared against H's key, held, and released the moment H+1
     * appears: nothing can include it before H+2, and it is ready the moment the window's
     * author starts pulling. The published expiry guards both ends — a key whose window
     * has passed costs a re-encryption, never a fee. The inner signature survives every
     * retry: only the envelope is rebuilt.
     */
    const prepare = <T>(action: () => Promise<T>): Promise<T> =>
        input.ledger ? input.ledger.prepare(innerPayload, action) : action();
    const send = async () => {
        const attempts = personalRelay !== null || input.localWrapperSigner ? 3 : 1;
        const pause =
            dependencies.pause ?? ((ms: number) => new Promise(done => setTimeout(done, ms)));
        for (let attempt = 0; attempt < attempts; attempt++) {
            input.onStatus('relay_encrypting');
            const [publicKey, expiresAt, blockNumber] = await prepare(() =>
                Promise.all([
                    dependencies.getMevShieldNextKey(),
                    dependencies.getMevShieldNextKeyExpiry(),
                    dependencies.getBlockNumber(),
                ])
            );
            const target = expiresAt !== null ? shieldTargetBlock(expiresAt) : blockNumber + 2;
            // The window's block is already being produced or gone: the chain rotated
            // under the read. The next read gets the fresh key; nothing has been spent.
            if (blockNumber >= target) continue;
            const ciphertext = await prepare(() =>
                dependencies.encryptForMevShield(publicKey, hexToU8a(signedInner))
            );

            const wrapperMethod = dependencies.buildShieldWrapperMethod(u8aToHex(ciphertext));
            const wrapperPayload = await prepare(() =>
                dependencies.buildShieldWrapperPayload(
                    personalRelay ? personalRelay.address : input.address,
                    wrapperMethod,
                    personalRelay ? undefined : nonce
                )
            );
            input.onStatus('signing_wrapper');
            const signedWrapper = await prepare(() =>
                personalRelay
                    ? signers.signTransactionAs(personalRelay.walletId, wrapperPayload)
                    : signTrader(input, signers, wrapperPayload)
            );

            // Written down before it can be sent, and rewritten per attempt: a retry's
            // envelope is a different extrinsic in a later block, and a scan anchored to
            // a stale attempt would look where the real one cannot be.
            const publicationRecord = {
                extrinsicHash: innerHash,
                wrapperHash: String(dependencies.hashExtrinsic(signedWrapper)),
                bookedNonce: booking.nonce,
                blockNumberAtSubmit: blockNumber,
                shielded: true,
            };
            if (!input.ledger && input.onBeforeSubmit) {
                await input.onBeforeSubmit(publicationRecord);
                recorded = true;
            }

            // The hold: wait out the block whose author must not see the wrapper, then
            // release it into the gap before the window's author starts building.
            input.onStatus('submitting');
            let head = await prepare(() => dependencies.getBlockNumber());
            // Bounded: a head that stops advancing (a stalled node) must not hold the
            // trade hostage — past the ceiling this attempt is treated as a missed
            // window, which retries or ends with nothing spent.
            let polls = 0;
            while (head < target - 1) {
                if (polls++ >= SHIELD_SUBMIT_MAX_POLLS) break;
                await prepare(() => pause(SHIELD_SUBMIT_POLL_MS));
                head = await prepare(() => dependencies.getBlockNumber());
            }
            if (head < target - 1) continue;
            // Signing or the hold overran the window (a confirmation on a hardware
            // wallet, a stalled connection): this envelope can only be included unopenable now.
            // Not sending it costs nothing; sending it costs its fee.
            if (head >= target) continue;

            const handOff = () => {
                handedOff = true;
                input.onHandedOff?.();
            };
            if (input.ledger) {
                const submission = await input.ledger.submit(
                    innerPayload,
                    signedWrapper,
                    dependencies.submitSignedExtrinsic,
                    {
                        onHandedOff: handOff,
                        record: publicationRecord,
                        checkConditions: async () => {
                            const wrapperNonce = await dependencies.getAccountNonce(
                                wrapperPayload.address
                            );
                            const currentHead = await dependencies.getBlockNumber();
                            if (
                                BigInt(wrapperNonce) !== BigInt(wrapperPayload.nonce) ||
                                currentHead >= target ||
                                currentHead < target - 1
                            )
                                throw new ReviewMovedError(
                                    'relay-window',
                                    'The relay window or nonce changed. Review again.'
                                );
                        },
                    }
                );
                return {
                    wrapperHash: submission.extrinsicHash,
                    blockNumber,
                    uncertain: submission.status === 'uncertain',
                };
            }
            handOff();
            return {
                wrapperHash: String(await dependencies.submitSignedExtrinsic(signedWrapper)),
                blockNumber,
                uncertain: false,
            };
        }
        // Every attempt found its window already closed. Nothing left the device.
        return null;
    };
    let sent: Awaited<ReturnType<typeof send>>;
    try {
        sent = await send();
    } catch (error) {
        if (!handedOff || nodeRefused(error)) {
            input.onRejected?.({ extrinsicHash: innerHash });
            await freeBooking(booking, dependencies, input.ledger?.tracking.scope);
        }
        throw error;
    }
    if (sent === null) {
        const outcome: ShieldOutcome = { status: 'wrapper_never_landed' };
        dependencies.reportShieldOutcome(outcome, input.story, {
            ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
            ...linked(),
        });
        // Nothing left the device: the booking goes now, and the caller settles the
        // pre-written entry with this verdict (`stakingSettlement`), so Activity keeps it.
        await freeBooking(booking, dependencies, input.ledger?.tracking.scope);
        return { status: 'shield_missed', outcome };
    }
    const { wrapperHash, blockNumber } = sent;
    input.onStatus(sent.uncertain ? 'verifying' : 'accepted');

    // Confirms and refreshes what `onBeforeSubmit` already wrote: the accepted attempt's
    // envelope, with the journal's scan anchor read again at acceptance time.
    input.onSubmitted?.({
        extrinsicHash: innerHash,
        wrapperHash,
        bookedNonce: booking.nonce,
        ...(input.ledger ? { blockNumberAtSubmit: blockNumber } : {}),
    });
    // Said as the other deliveries say it; the verdict below replaces it on every path.
    dependencies.showConfirming(input.story, {
        ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
        ...linked(),
    });

    return await watchShieldedPair(input, dependencies, {
        wrapperHash,
        innerHash,
        ...linked(),
        fromBlockNumber: blockNumber,
        booking,
    });
}

/** The trader's own signature: the account in view's, or a routed trade's leaf for it. */
function signTrader(
    input: ExecutePreparedStakingInput,
    signers: ReturnType<PreparedStakingDependencies['createTransactionIntent']>,
    payload: TransactionPayload
): Promise<string> {
    if (!input.leaf) return signers.signTransaction(payload);
    if (!signers.signAsLeaf) throw new Error('This device cannot sign through a route');
    return signers.signAsLeaf({ leaf: input.leaf.walletId, target: input.leaf.target }, payload);
}

/**
 * A verdict frees the trade's number: once the chain has said the trade ran, was refused,
 * or never ran, there is nothing left that could take it. "Undetermined" is no verdict —
 * the trade may still land — so the booking stays until the chain settles it.
 */
async function releaseOnVerdict(
    outcome: ShieldOutcome,
    booking: NonceReservation,
    dependencies: PreparedStakingDependencies,
    scope?: NetworkCacheScope
): Promise<void> {
    if (outcome.status === 'undetermined') return;
    await freeBooking(booking, dependencies, scope);
}

/**
 * Early, and only ever early: a booking that could not be cleared still lapses on the
 * chain's own facts. So a failure here is swallowed — it must never stand in for the
 * verdict or the error the user is actually owed.
 */
async function freeBooking(
    booking: NonceReservation,
    dependencies: PreparedStakingDependencies,
    scope?: NetworkCacheScope
): Promise<void> {
    await dependencies
        .releaseNonce(booking.address, booking.nonce, ...(scope ? [scope] : []))
        .catch(() => undefined);
}

/** Where a found extrinsic sits, when the lookup said; undefined otherwise. */
/** Where a transaction sits on the chain, as far as its watch saw. */
type LandedAt = { blockNumber?: number; extrinsicIndex?: number };

function landedAtOf(at: { blockNumber?: number; extrinsicIndex?: number } | undefined): {
    landedAt?: LandedAt;
} {
    if (at === undefined) return {};
    const landedAt: LandedAt = {
        ...(at.blockNumber !== undefined ? { blockNumber: at.blockNumber } : {}),
        ...(at.extrinsicIndex !== undefined ? { extrinsicIndex: at.extrinsicIndex } : {}),
    };
    return Object.keys(landedAt).length > 0 ? { landedAt } : {};
}

function receiptOf(lookup: WatchedLookup | null): InclusionReceipt | undefined {
    return lookup?.status === 'included' &&
        lookup.blockHash !== undefined &&
        lookup.extrinsicIndex !== undefined
        ? {
              blockHash: lookup.blockHash,
              extrinsicIndex: lookup.extrinsicIndex,
              ...(lookup.blockNumber !== undefined ? { blockNumber: lookup.blockNumber } : {}),
          }
        : undefined;
}

/**
 * The verdict a finished execution amounts to, as the journal records it
 * (`settlePendingTransaction`) — computed here once, so the swap and the basket do not word
 * it a second time. Null when the outcome is not a verdict: the entry stays and is chased.
 */
export function stakingSettlement(
    outcome: PreparedStakingOutcome,
    kind: TransactionStory['kind']
): TransactionSettlement | null {
    if (outcome.status === 'included') {
        return {
            verdict: 'confirmed',
            ...(outcome.inner?.blockNumber !== undefined
                ? { blockNumber: outcome.inner.blockNumber }
                : {}),
            ...(outcome.inner !== undefined
                ? { extrinsicIndex: outcome.inner.extrinsicIndex }
                : {}),
        };
    }
    if (outcome.status === 'shield_missed' && outcome.outcome.status !== 'undetermined') {
        return {
            verdict: shieldVerdict(outcome.outcome),
            reason: describeShieldOutcome(outcome.outcome, kind),
        };
    }
    if (outcome.status === 'failed' && outcome.landed === true) {
        return {
            verdict: 'did_not_happen',
            ...(outcome.message !== undefined ? { reason: outcome.message } : {}),
            ...outcome.landedAt,
        };
    }
    if (outcome.status === 'failed' && outcome.refused === true) {
        return { verdict: 'did_not_happen', reason: relayRefusedSentence(kind) };
    }
    return null;
}

/**
 * Follows a wrapper to its block, then looks for the trade inside that block.
 *
 * Shared by both ways a wrapper reaches the chain — signed here, or signed by a relay —
 * because from this point the question is identical: did the thing inside actually run.
 */
async function watchShieldedPair(
    input: ExecutePreparedStakingInput,
    dependencies: PreparedStakingDependencies,
    located: {
        wrapperHash: string;
        innerHash: string;
        fromBlockNumber?: number;
        booking: NonceReservation;
        /** The trade's Activity row, when this device's journal holds it. */
        activity?: string;
    }
): Promise<PreparedStakingOutcome> {
    const wrapper = await dependencies.watchExtrinsic({
        ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
        extrinsicHash: located.wrapperHash,
        fromBlockNumber: located.fromBlockNumber,
        blockWindow: SHIELD_WRAPPER_BLOCK_WINDOW + SHIELD_WRAPPER_BLOCK_MARGIN,
    });

    if (wrapper.status === 'included' && wrapper.dispatchSuccess) input.onStatus('verifying');

    // Looking for the trade before knowing where the wrapper landed is looking in the
    // wrong place: the author puts them in one block, and there is no other block to try.
    const inner =
        wrapper.status === 'included' && wrapper.dispatchSuccess
            ? await dependencies.watchExtrinsic({
                  ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
                  extrinsicHash: located.innerHash,
                  fromBlockNumber: wrapper.blockNumber,
                  blockWindow: SHIELD_INNER_SCAN_BLOCKS,
                  ...(input.leaf ? { route: input.leaf.layers } : {}),
              })
            : null;

    const outcome = resolveShieldOutcome(wrapper, inner);
    dependencies.reportShieldOutcome(outcome, input.story, {
        ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
        ...(located.activity !== undefined ? { activity: located.activity } : {}),
    });
    await releaseOnVerdict(outcome, located.booking, dependencies, input.ledger?.tracking.scope);

    if (outcome.status === 'executed') {
        return {
            status: 'included',
            relay: false,
            extrinsicHash: located.innerHash,
            inner: receiptOf(inner),
        };
    }
    if (outcome.status === 'trade_failed') {
        return {
            status: 'failed',
            landed: true,
            message: outcome.message,
            errorName: outcome.errorName,
            ...landedAtOf(receiptOf(inner)),
        };
    }
    return { status: 'shield_missed', outcome };
}

/**
 * The way a plain trade leaves an in-app key: written down first, and sent once. An answer that
 * is not a verdict keeps the very same bytes to follow; they are never signed or sent again.
 */
async function publishPlainTrade(
    input: ExecutePreparedStakingInput,
    dependencies: PreparedStakingDependencies,
    payload: TransactionPayload,
    signedExtrinsic: string
) {
    const extrinsicHash = String(dependencies.hashExtrinsic(signedExtrinsic));
    const signedValidity = transactionValidityFromPayload(payload);
    const blockNumberAtSubmit = signedValidity.firstValidBlock;
    let handedOff = false;
    let status: 'accepted' | 'uncertain' = 'accepted';
    try {
        await input.onBeforeSubmit?.({ extrinsicHash, signedValidity, blockNumberAtSubmit });
        await dependencies.submitSignedExtrinsic(signedExtrinsic, {
            // A frozen trade has nothing more to check here: what it was reviewed on is the
            // caller's, before it signs.
            check: async () => undefined,
            assertCurrent: () => undefined,
            onHandedOff: () => {
                handedOff = true;
                input.onHandedOff?.();
            },
        });
    } catch (error) {
        if (!(error instanceof ExtrinsicSubmissionUncertainError)) {
            if (!handedOff || nodeRefused(error)) input.onRejected?.({ extrinsicHash });
            throw error;
        }
        status = 'uncertain';
    }
    return { extrinsicHash, status, blockNumberAtSubmit };
}

export async function executePreparedStakingTransaction(
    input: ExecutePreparedStakingInput,
    dependencies: PreparedStakingDependencies
): Promise<PreparedStakingOutcome> {
    if (input.signingProfile === 'ledger' && !input.ledger)
        throw new LedgerOperationError('cancelled');
    // A routed trade is shielded only by an in-app leaf, on the chain's own shield.
    if (input.leaf && (input.ledger || (input.mode !== 'direct' && input.mode !== 'personal')))
        throw new Error('A routed trade is shielded only by its in-app leaf');
    if (
        input.signingProfile === 'ledger' &&
        !isMevModeSupported(
            input.mode,
            getMevModeSupport({
                signingProfile: input.signingProfile,
                shieldPallet: true,
                hasRelay: hasTaoAppRelay(input),
                personalRelayAddress: input.personalRelay?.address ?? null,
                signerAddress: input.address,
            })
        )
    )
        throw new LedgerOperationError('unsupported');
    // One consent for everything this execution signs: taken at the first
    // in-app signature, before anything is signed or booked.
    const signers = dependencies.createTransactionIntent({
        deviceConfirmed: Boolean(input.ledger),
    });
    if (input.mode === 'direct' || input.mode === 'personal') {
        return executeOnChainShield(input, dependencies, signers);
    }
    if (input.mode === 'external') {
        if (!input.relay) throw new Error('This network has no relay');
        const relay = input.relay;
        const method = buildRelayedMethod(dependencies, input.method, relay);
        const payload = await dependencies.buildMevRelayTransactionPayload(input.address, method);

        input.onStatus('signing');
        const signedExtrinsic = input.ledger
            ? await input.ledger.sign(payload, signers.signTransaction)
            : await signers.signTransaction(payload);
        const booking = reservationFromPayload(input.address, payload);
        await dependencies.reserveNonce(
            booking,
            ...(input.ledger ? [input.ledger.tracking.scope] : [])
        );

        // The batch we just signed *is* the trade, and its hash is knowable here — before
        // the relay is even asked. Writing it down now is what makes a kill mid-request
        // recoverable, and what lets the outcome be judged on the trade rather than on the
        // relay's receipt for the envelope around it.
        const innerHash = dependencies.hashExtrinsic(signedExtrinsic);
        // Recovery follows the signed inner era, never a short window starting before
        // device approval. The relay owns its wrapper and may publish much later.
        const publication = {
            extrinsicHash: innerHash,
            shielded: true,
            bookedNonce: booking.nonce,
            signedValidity: transactionValidityFromPayload(payload),
            blockNumberAtSubmit: Number(payload.blockNumber),
        };
        if (input.ledger) input.onSubmitted?.(publication);

        input.onStatus('relay_encrypting');
        let ciphertext: Uint8Array;
        // As on the shield path: a toast opens the row only once this device's journal holds it.
        let recorded = false;
        try {
            if (!input.ledger && input.onBeforeSubmit) {
                await input.onBeforeSubmit(publication);
                recorded = true;
            }
            const readKey = () => dependencies.getMevShieldNextKey();
            const publicKey = input.ledger
                ? await input.ledger.prepare(payload, readKey)
                : await readKey();
            const encrypt = () =>
                dependencies.encryptForMevShield(publicKey, hexToU8a(signedExtrinsic));
            ciphertext = input.ledger
                ? await input.ledger.prepare(payload, encrypt)
                : await encrypt();
        } catch (error) {
            // Nothing was sent: the envelope was never built. The entry announced a moment
            // ago has to go with it, or a retry that works still leaves the first attempt
            // to resurface later as a swap nobody could confirm.
            input.onRejected?.({ extrinsicHash: innerHash });
            await freeBooking(booking, dependencies, input.ledger?.tracking.scope);
            throw error;
        }
        input.onStatus('relay_submitting');

        let relayResult: Extract<RelaySubmissionResult, { success: true }> | null = null;
        // Only when the relay itself said no. A request that died on the way is not a
        // refusal: the envelope may have arrived, so the journal entry has to stay and the
        // trade is chased against the chain instead.
        let refused = false;
        let handedOff = false;
        // A Ledger's owner writes the entry only as it hands over, after the Confirming toast.
        const linked = () =>
            recorded || (input.ledger !== undefined && handedOff) ? { activity: innerHash } : {};
        try {
            await dependencies.runSubmitWithConfirmingToast({
                ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
                ...linked(),
                submit: async () => {
                    const handOff = () => {
                        handedOff = true;
                        input.onHandedOff?.();
                    };
                    const dispatch = () =>
                        dependencies.submitViaRelay(
                            { author: input.address, ciphertext: u8aToHex(ciphertext) },
                            relay
                        );
                    let result: RelaySubmissionResult;
                    if (input.ledger)
                        result = await input.ledger.publish(payload, dispatch, handOff, {
                            extrinsicHash: innerHash,
                            shielded: true,
                            bookedNonce: booking.nonce,
                            blockNumberAtSubmit: Number(payload.blockNumber),
                        });
                    else {
                        handOff();
                        result = await dispatch();
                    }
                    if (!result.success) {
                        refused = result.refused;
                        throw new Error(result.error);
                    }
                    relayResult = result;
                },
                // The relay's receipt proves the envelope arrived, not that the trade ran;
                // `reportShieldOutcome` below says "confirmed" once the chain has shown it.
                story: input.story,
            });
        } catch (error) {
            if (!handedOff) {
                input.onRejected?.({ extrinsicHash: innerHash });
                await freeBooking(booking, dependencies, input.ledger?.tracking.scope);
                throw error;
            }
            if (refused) {
                // The relay said no before anything was sent: a verdict the caller settles
                // (`stakingSettlement`); a Ledger's own record is settled here.
                const answer: PreparedStakingOutcome = { status: 'failed', refused: true };
                await input.ledger?.settle(
                    stakingSettlement(answer, input.story.kind) ?? undefined
                );
                await freeBooking(booking, dependencies, input.ledger?.tracking.scope);
                return answer;
            }
            // No answer. The envelope may be on its way to a block, so this is not a
            // verdict and the trade must not be offered for signing again.
            const outcome: ShieldOutcome = { status: 'undetermined' };
            dependencies.reportShieldOutcome(outcome, input.story, {
                ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
                ...linked(),
            });
            return { status: 'shield_missed', outcome };
        }

        // The relay answered without saying no, but left nothing to look the trade up by.
        // The envelope may have gone out, so this is "we cannot tell", not "it failed":
        // said as a failure it would leave the confirming toast spinning with no explanation,
        // and invite a second copy of a trade that may already have landed.
        const includedResult = relayResult as Extract<
            RelaySubmissionResult,
            { success: true }
        > | null;
        if (!includedResult || !includedResult.blockHash) {
            const outcome: ShieldOutcome = { status: 'undetermined' };
            dependencies.reportShieldOutcome(outcome, input.story, {
                ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
                ...linked(),
            });
            return { status: 'shield_missed', outcome };
        }

        // The relay proved the envelope arrived. Whether the trade inside it ran is a
        // separate question, and only the chain can answer it.
        //
        // Where to look is the block the relay named. It always names one — a receipt with
        // no block hash is refused above — so the number is either stated outright or read
        // off that hash. The head taken before the relay call is not a substitute: encrypting
        // and waiting on the relay take blocks of their own, and a scan starting there
        // would look past the trade and call a swap that landed one that never happened.
        let wrapperBlock = includedResult.includedInBlock ?? null;
        if (wrapperBlock === null) {
            try {
                wrapperBlock = await (
                    input.ledger?.tracking.client ?? dependencies
                ).getBlockNumberForHash(includedResult.blockHash);
            } catch {
                wrapperBlock = null;
            }
        }

        if (wrapperBlock === null) {
            // The node could not place the relay's block. Nothing is known about the trade,
            // and a guessed range is how "nothing was charged" gets said about a charge.
            // The journal keeps the entry and the next launch settles it against the chain.
            const outcome: ShieldOutcome = { status: 'undetermined' };
            dependencies.reportShieldOutcome(outcome, input.story, {
                ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
                ...linked(),
            });
            return { status: 'shield_missed', outcome };
        }

        input.onStatus('verifying');
        const inner = await dependencies.watchExtrinsic({
            ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
            extrinsicHash: innerHash,
            fromBlockNumber: wrapperBlock,
            blockWindow: SHIELD_INNER_SCAN_BLOCKS,
        });
        const outcome = resolveShieldOutcome({ status: 'included', dispatchSuccess: true }, inner);
        dependencies.reportShieldOutcome(outcome, input.story, {
            ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
            ...linked(),
        });
        await releaseOnVerdict(outcome, booking, dependencies, input.ledger?.tracking.scope);

        if (outcome.status === 'executed') {
            return {
                status: 'included',
                relay: true,
                submissionId: includedResult.submissionId,
                blockHash: includedResult.blockHash,
                inner: receiptOf(inner),
            };
        }
        return outcome.status === 'trade_failed'
            ? {
                  status: 'failed',
                  landed: true,
                  message: outcome.message,
                  errorName: outcome.errorName,
                  ...landedAtOf(receiptOf(inner)),
              }
            : { status: 'shield_missed', outcome };
    }

    const payload = await dependencies.buildTransactionPayload(input.address, input.method);
    input.onStatus('signing');
    const signedExtrinsic = input.ledger
        ? await input.ledger.sign(payload, signers.signTransaction)
        : await signers.signTransaction(payload);
    input.onStatus('submitting');
    const submission = input.ledger
        ? await input.ledger.submit(payload, signedExtrinsic, dependencies.submitSignedExtrinsic, {
              onHandedOff: input.onHandedOff,
          })
        : await publishPlainTrade(input, dependencies, payload, signedExtrinsic);
    const { extrinsicHash, blockNumberAtSubmit } = submission;
    input.onStatus(submission.status === 'uncertain' ? 'verifying' : 'accepted');
    if (input.ledger)
        input.onSubmitted?.({
            extrinsicHash,
            ...(blockNumberAtSubmit !== undefined ? { blockNumberAtSubmit } : {}),
        });
    const monitorOutcome = await dependencies.confirmAfterSubmit({
        ...(input.ledger ? { tracking: input.ledger.tracking } : {}),
        extrinsicHash,
        story: input.story,
        ...(blockNumberAtSubmit !== undefined ? { fromBlockNumber: blockNumberAtSubmit } : {}),
    });
    if (monitorOutcome.status === 'success') {
        return { status: 'included', relay: false, extrinsicHash, inner: monitorOutcome.receipt };
    }
    // Only the monitor knows whether it saw a block or merely stopped looking, so the
    // verdict is forwarded rather than assumed: a dropped socket also answers "failed".
    if (monitorOutcome.status === 'failed') {
        return monitorOutcome.landed
            ? {
                  status: 'failed',
                  landed: true,
                  message: monitorOutcome.message,
                  errorName: monitorOutcome.errorName,
                  ...landedAtOf(monitorOutcome.settlement),
              }
            : { status: 'failed' };
    }
    return { status: 'timeout' };
}
