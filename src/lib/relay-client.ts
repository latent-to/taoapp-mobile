/**
 * MEV Shield relay client.
 *
 * Submits an encrypted transaction to a relay we operate, which signs and broadcasts the
 * wrapper on the user's behalf so they pay for one signature instead of two.
 *
 * What comes back is proof about the **wrapper**, not about the trade inside it: the relay
 * cannot see the trade, it is encrypted. Treating this response as proof the swap happened
 * is the mistake the caller must not make.
 *
 * The relay is described by the network profile, not by this module: a network without one
 * simply cannot be asked. That is the whole gate — there is no capability flag to consult,
 * because encryption itself works everywhere and only the relay is ours to deploy.
 */

import type { TaoNetworkRelay } from '@/src/config/tao-network';
import { getData, storeData } from '@/src/lib/storage';

/**
 * Statuses that prove the relay itself refused the payload, so nothing was submitted.
 *
 * Anything else — a gateway timeout, a 502, a 500 — says only that we got no answer. The
 * envelope may be on its way to a block, and treating that as a refusal would throw away
 * the record and offer the same trade for signing again.
 */
const RELAY_REFUSAL_STATUSES = new Set([400, 401, 403, 409, 413, 422, 429]);

interface EncryptedTransaction {
    author: string;
    ciphertext: string;
}

interface RelaySubmissionSuccess {
    success: true;
    submissionId: string;
    blockHash: string;
    /**
     * The block the wrapper landed in.
     *
     * The relay knows it and says so, which saves resolving the block hash back to a
     * number — and that number is where the trade inside the wrapper has to be looked for.
     */
    includedInBlock?: number;
}

interface RelaySubmissionError {
    success: false;
    error: string;
    /**
     * The relay answered and said no, before the envelope went anywhere.
     *
     * False means we never got an answer — the request died, or came back without proof
     * of inclusion. The envelope may well have been submitted, so the trade keeps its
     * journal entry and is chased against the chain rather than taken back.
     */
    refused: boolean;
}

export type RelaySubmissionResult = RelaySubmissionSuccess | RelaySubmissionError;

export async function submitViaRelay(
    encryptedTx: EncryptedTransaction,
    relay: TaoNetworkRelay
): Promise<RelaySubmissionResult> {
    const url = relay.url;

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(encryptedTx),
        });

        // Parsed defensively and after the status: a rate limiter answering with an empty
        // body or an HTML page must not be read as a request that never arrived.
        const result = await response.json().catch(() => null);

        if (!response.ok) {
            console.error('[relay]', response.status, result?.detail ?? result?.error ?? result);

            // Only the relay's own "no" means nothing was sent. A gateway in front of it
            // answers 500, 502, 504 and 408 for a request the relay may well have taken —
            // and this deployment sits behind the same edge as the rest of the API.
            const refused = RELAY_REFUSAL_STATUSES.has(response.status);
            if (response.status === 429) {
                return {
                    success: false,
                    refused,
                    error: 'Rate limit exceeded. Please wait a moment and try again.',
                };
            }
            if (response.status === 503) {
                return {
                    success: false,
                    refused,
                    error: 'MEV relay service is temporarily unavailable. Please try again later.',
                };
            }
            return {
                success: false,
                refused,
                error: refused
                    ? 'The relay turned this transaction down. Nothing was sent.'
                    : 'Could not reach the relay. Check Activity before trying again.',
            };
        }

        if (!result || !result.submission_id || !result.block_hash) {
            console.error('[relay] Relay returned success without inclusion evidence', result);
            // It accepted the envelope and then told us nothing we can act on. That is
            // not a refusal: it may be on its way to a block right now.
            return {
                success: false,
                refused: false,
                error: 'Relay could not prove inclusion. Check transaction history before retrying.',
            };
        }

        return {
            success: true,
            submissionId: result.submission_id,
            blockHash: result.block_hash,
            includedInBlock: parseIncludedInBlock(result.included_in_block),
        };
    } catch (error) {
        // No answer at all: the request died somewhere. The relay may have received it and
        // submitted it, so this must never be read as "nothing was sent".
        console.error('[relay]', error);
        return {
            success: false,
            refused: false,
            error: 'Could not reach the relay. Check Activity before trying again.',
        };
    }
}

/**
 * What the relay says about itself: its price, and who collects it.
 *
 * The shipped profile carries the same two values as constants: they are
 * the fallback for the first launch offline and for the day the endpoint is down. This
 * answer, cached for a day, overrides them; the resolved pair feeds the fee the review
 * shows AND the transfer the batch signs, through one overlay on the network profile, so
 * the two cannot disagree. A price the cache missed being raised is caught by the last
 * gate anyway: the relay refuses an underpaying envelope before anything is sent.
 */
export interface RelayInfo {
    feeRao: bigint;
    feeAddress: string | null;
}

/** A day: the owner's chosen staleness window for a price that almost never moves. */
const RELAY_INFO_TTL_MS = 24 * 60 * 60 * 1000;

/** Long enough for a slow edge, short enough that a hung request cannot pin the memo. */
const RELAY_INFO_FETCH_TIMEOUT_MS = 10_000;

const RELAY_INFO_STORAGE_PREFIX = 'relay_info:';

interface StoredRelayInfo {
    fee: string;
    feeRecipient: string | null;
    fetchedAt: number;
}

/**
 * The info endpoint, derived from the submit endpoint rather than configured twice:
 * every relay of ours (and every custom one the testnet screen accepts) submits at
 * `…/api/relay/submit`, and describes itself one step up at `…/api/relay/`.
 */
export function relayInfoUrl(submitUrl: string): string {
    return submitUrl.replace(/submit\/?$/, '');
}

/**
 * One answer per URL per session: the storage read happens once, a refresh in flight is
 * shared, and callers after the first get the memo. An entry lives exactly as long as
 * the value it holds — until the fetch that produced it turns a day old — so a session
 * that outlives the TTL re-asks instead of serving yesterday's price forever.
 */
const relayInfoMemo = new Map<string, { promise: Promise<RelayInfo | null>; expiresAt: number }>();

/** Test hook: a cached answer must not leak between tests. */
export function resetRelayInfoMemo(): void {
    relayInfoMemo.clear();
}

function parseRelayInfoBody(body: unknown): RelayInfo | null {
    if (typeof body !== 'object' || body === null) return null;
    const fee = (body as { fee?: unknown }).fee;
    const recipient = (body as { fee_recipient?: unknown }).fee_recipient;
    // The fee is money in a signed batch: anything but a whole non-negative number is
    // not a price, and a positive price with nobody to pay it is not one either.
    if (typeof fee !== 'number' || !Number.isSafeInteger(fee) || fee < 0) return null;
    const feeAddress = typeof recipient === 'string' && recipient.length > 0 ? recipient : null;
    if (fee > 0 && feeAddress === null) return null;
    return { feeRao: BigInt(fee), feeAddress };
}

function parseStoredRelayInfo(
    raw: unknown,
    now: number
): { info: RelayInfo; fetchedAt: number } | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const { fee, feeRecipient, fetchedAt } = raw as Partial<StoredRelayInfo>;
    if (typeof fee !== 'string' || !/^\d+$/.test(fee)) return null;
    if (typeof fetchedAt !== 'number' || now - fetchedAt >= RELAY_INFO_TTL_MS) return null;
    return {
        info: {
            feeRao: BigInt(fee),
            feeAddress:
                typeof feeRecipient === 'string' && feeRecipient.length > 0 ? feeRecipient : null,
        },
        fetchedAt,
    };
}

async function loadRelayInfoFresh(
    submitUrl: string,
    now: number
): Promise<{ info: RelayInfo; fetchedAt: number } | null> {
    const key = RELAY_INFO_STORAGE_PREFIX + submitUrl;
    const cached = parseStoredRelayInfo(await getData<unknown>(key), now);
    if (cached) return cached;

    let info: RelayInfo | null;
    try {
        // Bounded: a request that hangs would sit in the session memo as an answer in
        // flight for the rest of the day, and nobody would ever re-ask.
        const abort = new AbortController();
        const timeout = setTimeout(() => abort.abort(), RELAY_INFO_FETCH_TIMEOUT_MS);
        try {
            const response = await fetch(relayInfoUrl(submitUrl), { signal: abort.signal });
            info = response.ok ? parseRelayInfoBody(await response.json().catch(() => null)) : null;
        } finally {
            clearTimeout(timeout);
        }
    } catch {
        // An unreachable relay is an expected state, not an error: the caller keeps the
        // shipped terms, and a submit through it reports its own failure.
        return null;
    }
    if (!info) return null;

    const stored: StoredRelayInfo = {
        fee: info.feeRao.toString(),
        feeRecipient: info.feeAddress,
        fetchedAt: now,
    };
    // A failed write only costs the next launch a re-fetch; the answer in hand is
    // still the answer.
    await storeData(key, stored).catch(error =>
        console.error('[relay] info cache write failed', error)
    );
    return { info, fetchedAt: now };
}

/**
 * The relay's current terms: the fresh cache if it holds, the endpoint if it does not,
 * and null — meaning "use the shipped constants" — when neither answers.
 */
export function loadRelayInfo(
    submitUrl: string,
    now: number = Date.now()
): Promise<RelayInfo | null> {
    const memoized = relayInfoMemo.get(submitUrl);
    if (memoized && now < memoized.expiresAt) return memoized.promise;

    const entry = {
        // Until the load answers, the entry lives just long enough to dedupe callers.
        expiresAt: now + RELAY_INFO_TTL_MS,
        promise: loadRelayInfoFresh(submitUrl, now).then(loaded => {
            if (loaded === null) {
                // A miss is not an answer: the next asker retries instead of
                // inheriting the outage for a day.
                relayInfoMemo.delete(submitUrl);
                return null;
            }
            entry.expiresAt = loaded.fetchedAt + RELAY_INFO_TTL_MS;
            return loaded.info;
        }),
    };
    relayInfoMemo.set(submitUrl, entry);
    return entry.promise;
}

/**
 * The profile with the relay's own terms laid over the shipped constants — the same
 * overlay recipe as `withTestnetRelay`, applied one step later in the chain.
 */
export function withRelayInfo<T extends { relay: TaoNetworkRelay | null }>(
    profile: T,
    info: RelayInfo | null,
    /** The submit URL the info was fetched for — an answer for another relay is not applied. */
    infoUrl: string | null
): T {
    if (!profile.relay || !info || profile.relay.url !== infoUrl) return profile;
    if (profile.relay.feeRao === info.feeRao && profile.relay.feeAddress === info.feeAddress) {
        return profile;
    }
    return {
        ...profile,
        relay: { ...profile.relay, feeRao: info.feeRao, feeAddress: info.feeAddress },
    };
}

/**
 * The block the relay says it put the envelope in.
 *
 * Relays have answered with a number and with a numeric string; both are the same fact.
 * Anything else is "not stated", and the caller falls back to the block hash.
 */
export function parseIncludedInBlock(value: unknown): number | undefined {
    if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : undefined;
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
    return undefined;
}
