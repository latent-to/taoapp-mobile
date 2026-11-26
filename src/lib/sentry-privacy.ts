import type { ReactNativeOptions } from '@sentry/react-native';
import { forEachEnvelopeItem, type Envelope, type EnvelopeItem } from '@sentry/core';
import { decodeAddress } from '@polkadot/util-crypto';

const REDACTED = '[redacted]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// AccountId32 and longer signed/encoded payloads cannot be distinguished from hashes
// by appearance. Prefer losing a hash to exporting an account key.
const HEX = /(?:0x[0-9a-f]{40,}|[0-9a-f]{64,})/gi;
const BASE64_KEY = /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{43}=?(?![A-Za-z0-9+/_=-])/g;
const SS58 = /[1-9A-HJ-NP-Za-km-z]{35,}/g;
const SHORT_ADDRESS = /[1-9A-HJ-NP-Za-km-z]{4,}(?:…|\.\.\.)[1-9A-HJ-NP-Za-km-z]{4,}/g;
const PRIVATE_FIELD =
    /address|coldkey|hotkey|publickey|privatekey|secret|mnemonic|seedphrase|password|signature|accountid|walletid|walletname|authorization|cookie|headers|requestbody|responsebody|responsetext|ciphertext|payload|signedtransaction|extrinsichash|transactionhash/i;

/** Only a diagnostic copy is decoded/redacted. Never apply to RPC/API/signing inputs. */
export function sanitizeDiagnosticText(value: string): string {
    let text = value;
    // URLs and JSON-escaped error strings may encode the same account twice.
    for (let pass = 0; pass < 3; pass += 1) {
        text = text.replace(/\\u00([0-9a-f]{2})/gi, (_, hex: string) =>
            String.fromCharCode(parseInt(hex, 16))
        );
        text = text.replace(/(?:%[0-9a-f]{2})+/gi, encoded => {
            try {
                return decodeURIComponent(encoded);
            } catch {
                return REDACTED;
            }
        });
    }
    return text
        .replace(/\{(?:\s*"\d{1,3}"\s*:\s*\d{1,3}\s*,?){20,}\s*\}/g, REDACTED)
        .replace(/\[(?:\s*\d{1,3}\s*,){19,}\s*\d{1,3}\s*\]/g, REDACTED)
        .replace(HEX, REDACTED)
        .replace(BASE64_KEY, REDACTED)
        .replace(SS58, candidate => {
            // Logs sometimes concatenate an address and words without a separator.
            // Check substrings, bounded to avoid quadratic work on hostile log data.
            if (candidate.length > 256) return REDACTED;
            let result = '';
            let start = 0;
            while (start < candidate.length) {
                let matched = 0;
                for (
                    let length = 35;
                    length <= 50 && start + length <= candidate.length;
                    length += 1
                ) {
                    try {
                        if (decodeAddress(candidate.slice(start, start + length)).length === 32) {
                            matched = length;
                            break;
                        }
                    } catch {
                        /* Not an SS58 account. */
                    }
                }
                result += matched ? REDACTED : candidate[start];
                start += matched || 1;
            }
            return result;
        })
        .replace(SHORT_ADDRESS, REDACTED);
}

/** Preserve route/method/status, never query credentials or account selectors. */
export function diagnosticUrl(value: string): string {
    return sanitizeDiagnosticText(value)
        .replace(/(https?:\/\/)[^/\s]*@/gi, '$1')
        .split(/[?#]/, 1)[0];
}

/** Copy, never mutate: these objects can also belong to an operational error/request. */
export function sanitizeSentryPayload<T>(value: T): T {
    const seen = new WeakSet<object>();
    const visit = (item: unknown, depth: number): unknown => {
        if (typeof item === 'string') return sanitizeDiagnosticText(item);
        if (typeof item === 'bigint') return item.toString();
        if (typeof item === 'function' || typeof item === 'symbol') return REDACTED;
        if (item === null || typeof item !== 'object') return item;
        if (depth > 20 || seen.has(item)) return REDACTED;
        if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return REDACTED;
        seen.add(item);
        try {
            if (Array.isArray(item)) {
                // Raw AccountId bytes are not safe merely because they are numbers.
                if (
                    item.length >= 20 &&
                    item.every(v => Number.isInteger(v) && v >= 0 && v <= 255)
                ) {
                    return REDACTED;
                }
                return item.map(v => visit(v, depth + 1));
            }
            const descriptors = Object.getOwnPropertyDescriptors(item);
            const keys = Object.keys(descriptors);
            if (
                keys.length >= 20 &&
                keys.every(
                    key =>
                        /^\d+$/.test(key) &&
                        Number.isInteger(descriptors[key].value) &&
                        descriptors[key].value >= 0 &&
                        descriptors[key].value <= 255
                )
            ) {
                return REDACTED;
            }
            const result: Record<string, unknown> = {};
            for (const [key, descriptor] of Object.entries(descriptors)) {
                if (!descriptor.enumerable) continue;
                const field = 'value' in descriptor ? descriptor.value : REDACTED;
                const normalized = key.replace(/[^a-z0-9]/gi, '');
                const safeKey = sanitizeDiagnosticText(key);
                if (safeKey === '__proto__' || safeKey === 'constructor' || safeKey === 'prototype')
                    continue;
                if (PRIVATE_FIELD.test(normalized)) {
                    continue;
                } else if (normalized === 'user') {
                    const id =
                        field !== null && typeof field === 'object'
                            ? Object.getOwnPropertyDescriptor(field, 'id')?.value
                            : undefined;
                    result[safeKey] = typeof id === 'string' && UUID.test(id) ? { id } : {};
                } else if (normalized === 'userid') {
                    // Structured log envelopes wrap attributes as { type, value }.
                    const wrapped =
                        field !== null && typeof field === 'object'
                            ? Object.getOwnPropertyDescriptors(field)
                            : undefined;
                    const id = wrapped?.value?.value ?? field;
                    if (typeof id === 'string' && UUID.test(id)) {
                        result[safeKey] = wrapped ? { type: 'string', value: id } : id;
                    }
                } else if (typeof field === 'string' && /(?:url|uri|endpoint)$/i.test(normalized)) {
                    result[safeKey] = diagnosticUrl(field);
                } else {
                    result[safeKey] = visit(field, depth + 1);
                }
            }
            return result;
        } finally {
            seen.delete(item);
        }
    };
    return visit(value, 0) as T;
}

// Logs are separate envelopes; transactions/spans and breadcrumbs have their own hooks.
// Native-generated events need native filtering as well; these hooks are JS boundaries.
export const sentryPrivacyOptions = {
    sendDefaultPii: false,
    logsOrigin: 'js',
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableCaptureFailedRequests: false,
    beforeSend: event => sanitizeSentryPayload(event),
    beforeSendTransaction: event => sanitizeSentryPayload(event),
    beforeSendSpan: span => sanitizeSentryPayload(span),
    beforeBreadcrumb: breadcrumb => sanitizeSentryPayload(breadcrumb),
    beforeSendLog: log => sanitizeSentryPayload(log),
} satisfies Partial<ReactNativeOptions>;

/**
 * The SDK merges log scope attributes after beforeSendLog. Inspect the final JS
 * envelope too, before the native/offline transport sees it. This changes only
 * the disposable diagnostic envelope, never operational objects.
 */
export function sanitizeSentryEnvelope(envelope: Envelope): void {
    const keptItems: EnvelopeItem[] = [];
    forEachEnvelopeItem(envelope, (item, type) => {
        // There is no approved binary attachment/replay diagnostic contract.
        if (type === 'attachment' || type === 'replay_recording') return;
        item[1] = sanitizeSentryPayload(item[1]);
        keptItems.push(item);
    });
    // beforeEnvelope is a notification hook: the transport receives this same object.
    const items: EnvelopeItem[] = envelope[1];
    items.splice(0, items.length, ...keptItems);
}
