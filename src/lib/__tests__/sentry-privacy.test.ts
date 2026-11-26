import { BrowserClient } from '@sentry/browser';
import {
    addItemToEnvelope,
    createAttachmentEnvelopeItem,
    createEnvelope,
    createEventEnvelope,
    serializeEnvelope,
    type LogEnvelope,
    type ReplayEnvelope,
} from '@sentry/core';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    diagnosticUrl,
    sanitizeSentryPayload,
    sanitizeSentryEnvelope,
    sentryPrivacyOptions,
} from '../sentry-privacy';

const bytes = Uint8Array.from({ length: 32 }, (_, i) => i + 17);
const hex = Buffer.from(bytes).toString('hex');
const ss58 = encodeAddress(bytes, 42);
const supportId = 'a04e92c6-0aba-4bf1-b816-fd46d3deaa17';
const marker = '[redacted]';

it.each([0, 2, 42, 1000, 16383])(
    'removes SS58 network prefix %i, not just addresses starting with 5',
    prefix => {
        const address = encodeAddress(bytes, prefix);
        expect(
            sanitizeSentryPayload({
                message: `Invalid account ${address}`,
                extra: { [address]: address },
            })
        ).toEqual({
            message: `Invalid account ${marker}`,
            extra: { [marker]: marker },
        });
    }
);
it.each([
    hex,
    '0x' + hex,
    '0X' + hex.toUpperCase(),
    '0x' + hex.slice(0, 40),
    Buffer.from(bytes).toString('base64'),
])('removes public key form %s', key => {
    expect(sanitizeSentryPayload({ message: `key=${key}` })).toEqual({ message: `key=${marker}` });
});
it('redacts URI/JSON escaped and abbreviated addresses', () => {
    const escaped = [...ss58].map(c => `%${c.charCodeAt(0).toString(16)}`).join('');
    for (const text of [
        escaped,
        encodeURIComponent(escaped),
        [...ss58].map(c => `\\u00${c.charCodeAt(0).toString(16)}`).join(''),
        `${ss58.slice(0, 6)}…${ss58.slice(-6)}`,
    ]) {
        expect(sanitizeSentryPayload(text)).toBe(marker);
    }
});
it('removes sensitive named fields in any representation, including numeric key bytes', () => {
    const result = sanitizeSentryPayload({
        address: 'arbitrary encoding',
        coldkey: Array.from(bytes),
        public_key: { bytes },
        headers: { Authorization: 'test' },
        responseText: '{arbitrary payload}',
        crypto_type: 'ed25519',
        nested: { raw: bytes, rawNumbers: Array.from(bytes) },
    });
    expect(result).toEqual({ crypto_type: 'ed25519', nested: { raw: marker, rawNumbers: marker } });
});
it('preserves a useful specific stake diagnostic and original error stack locations', () => {
    const payload = {
        user: { id: supportId },
        tags: { area: 'transaction', context: 'stake' },
        extra: {
            source_netuid: 0,
            destination_netuid: 587,
            amount_rao: '1000000000',
            fee_rao: '450000',
            crypto_type: 'sr25519',
            mev_mode: 'external',
            handed_off: true,
            allow_partial: false,
            full_exit: false,
            subtensor_error: 'SubtensorModule.NotEnoughBalanceToStake',
        },
        exception: {
            values: [
                {
                    type: 'Error',
                    value: 'SubtensorModule.NotEnoughBalanceToStake',
                    stacktrace: {
                        frames: [
                            {
                                filename: 'app:///index.android.bundle',
                                function: 'executePreparedStakingTransaction',
                                lineno: 310,
                                colno: 18,
                            },
                        ],
                    },
                },
            ],
        },
    };
    expect(sanitizeSentryPayload(payload)).toEqual(payload);
});
it('keeps only a valid Support ID in user identity', () => {
    expect(
        sanitizeSentryPayload({
            user: { id: supportId, username: ss58, email: 'test@example.invalid' },
        })
    ).toEqual({ user: { id: supportId } });
    expect(sanitizeSentryPayload({ user: { id: ss58 } })).toEqual({ user: {} });
    expect(sanitizeSentryPayload({ attributes: { 'user.id': ss58 } })).toEqual({ attributes: {} });
});
it('strips selectors/credentials while keeping routes and HTTP diagnostics', () => {
    expect(
        diagnosticUrl(`https://test:secret@example.invalid/wallet/${ss58}?coldkey=${ss58}#fragment`)
    ).toBe(`https://example.invalid/wallet/${marker}`);
    expect(
        sanitizeSentryPayload({
            data: { url: `/api/portfolio?coldkey=${ss58}`, method: 'GET', status_code: 500 },
        })
    ).toEqual({ data: { url: '/api/portfolio', method: 'GET', status_code: 500 } });
});
it('does not mutate the objects shared with operational requests or signing', () => {
    const source = Object.freeze({
        address: ss58,
        params: Object.freeze({ hotkey: '0x' + hex }),
        amount: 1000n,
    });
    const result = sanitizeSentryPayload(source);
    expect(result).not.toBe(source);
    expect(source.address).toBe(ss58);
    expect(source.params.hotkey).toBe('0x' + hex);
    expect(source.amount).toBe(1000n);
});
it('handles cycles, getters and toJSON without running foreign serialization', () => {
    const run = jest.fn(() => ss58);
    const obj: Record<string, unknown> = { message: 'failure', toJSON: run };
    Object.defineProperty(obj, 'hiddenPayload', { enumerable: true, get: run });
    obj.cycle = obj;
    const result = sanitizeSentryPayload(obj);
    expect(JSON.stringify(result)).not.toContain(ss58);
    expect(run).not.toHaveBeenCalled();
    expect(result.cycle).toBe(marker);
});
it('covers error, performance, span, breadcrumb and structured-log callbacks', () => {
    for (const hook of [
        sentryPrivacyOptions.beforeSend,
        sentryPrivacyOptions.beforeSendTransaction,
        sentryPrivacyOptions.beforeSendSpan,
        sentryPrivacyOptions.beforeBreadcrumb,
        sentryPrivacyOptions.beforeSendLog,
    ]) {
        const run = hook as (value: unknown) => unknown;
        const result = run({
            message: ss58,
            attributes: { 'sentry.message.parameter.0': hex, 'user.id': supportId },
            data: { address: ss58 },
        });
        expect(JSON.stringify(result)).not.toContain(ss58);
        expect(JSON.stringify(result)).not.toContain(hex);
        expect(JSON.stringify(result)).toContain(supportId);
    }
});

it('removes short valid SS58 with leading zero AccountId bytes', () => {
    const short = encodeAddress(new Uint8Array(32), 0);
    expect(short.length).toBeLessThan(46);
    expect(sanitizeSentryPayload(short)).toBe(marker);
});
it('removes unpadded base64url and SDK-normalized byte objects and console strings', () => {
    const { normalize } = require('@sentry/core');
    const normalized = normalize({ raw: bytes }, 6);
    expect(sanitizeSentryPayload(normalized)).toEqual({ raw: marker });
    expect(sanitizeSentryPayload(`key ${JSON.stringify(normalized.raw)}`)).toBe(`key ${marker}`);
    expect(sanitizeSentryPayload(Buffer.from(bytes).toString('base64url'))).toBe(marker);
});
it('filters SDK envelopes at beforeEnvelope before transport serialization', async () => {
    const attributes = Object.freeze({
        coldkey: Object.freeze({ value: ss58, type: 'string' as const }),
        detail: Object.freeze({ value: '0x' + hex, type: 'string' as const }),
        'user.id': Object.freeze({ value: supportId, type: 'string' as const }),
        operation: Object.freeze({ value: 'stake', type: 'string' as const }),
        crypto_type: Object.freeze({ value: 'sr25519', type: 'string' as const }),
        status: Object.freeze({ value: 503, type: 'integer' as const }),
    });
    const log = createEnvelope<LogEnvelope>({}, [
        [
            { type: 'log', item_count: 1, content_type: 'application/vnd.sentry.items.log+json' },
            { items: [{ timestamp: 1, level: 'error', body: ss58, attributes }] },
        ],
    ]);
    const event = Object.freeze({
        event_id: 'test',
        message: ss58,
        user: Object.freeze({ id: supportId }),
        extra: Object.freeze({ operation: 'stake', crypto_type: 'sr25519', status: 503 }),
    });
    let mixed = createEventEnvelope(event);
    for (const filename of ['first.bin', 'second.bin']) {
        mixed = addItemToEnvelope(mixed, createAttachmentEnvelopeItem({ filename, data: bytes }));
    }
    mixed = addItemToEnvelope(mixed, [{ type: 'event' }, { ...event, message: '0x' + hex }]);
    const replay = createEnvelope<ReplayEnvelope>({}, [
        [
            { type: 'replay_event' },
            {
                urls: [],
                error_ids: [],
                trace_ids: [],
                segment_names: [],
                replay_id: 'test',
                segment_id: 0,
                replay_type: 'session',
                message: ss58,
                user: { id: supportId },
            },
        ],
        [{ type: 'replay_recording', length: bytes.length }, bytes],
    ]);
    const wires: Array<ReturnType<typeof serializeEnvelope>> = [];
    const send = jest.fn(async (envelope: Parameters<typeof serializeEnvelope>[0]) => {
        wires.push(serializeEnvelope(envelope));
        return { statusCode: 200 };
    });
    const client = new BrowserClient({
        dsn: 'https://test@127.0.0.1/1',
        integrations: [],
        stackParser: () => [],
        transport: () => ({ send, flush: async () => true }),
    });
    try {
        client.on('beforeEnvelope', sanitizeSentryEnvelope);
        for (const envelope of [log, mixed, replay]) {
            await client.sendEnvelope(envelope);
            expect(serializeEnvelope(envelope)).toContain(supportId);
        }
        for (const envelope of [log, mixed]) {
            const wire = serializeEnvelope(envelope);
            for (const diagnostic of ['stake', 'sr25519', '503'])
                expect(wire).toContain(diagnostic);
        }
        expect(mixed[1]).toHaveLength(2);
        expect(log[1]).toHaveLength(1);
        expect(replay[1]).toHaveLength(1);
        const empty = createEnvelope<LogEnvelope>({});
        await client.sendEnvelope(empty);
        expect(empty[1]).toHaveLength(0);
        expect(send).toHaveBeenCalledTimes(4);
        // Assert outside the transport: Client catches rejected transport promises.
        for (const wire of wires) {
            expect(typeof wire).toBe('string');
            expect(wire).not.toContain(ss58);
            expect(wire).not.toContain(hex);
            expect(wire).not.toContain('"type":"attachment"');
            expect(wire).not.toContain('"type":"replay_recording"');
        }
        expect(attributes.coldkey.value).toBe(ss58);
        expect(attributes.detail.value).toBe('0x' + hex);
        expect(event.message).toBe(ss58);
        expect(event.user.id).toBe(supportId);
    } finally {
        await client.close();
    }
});
it('does not invoke a getter on user.id', () => {
    const id = jest.fn(() => {
        throw new Error('must not run');
    });
    expect(sanitizeSentryPayload({ user: Object.defineProperty({}, 'id', { get: id }) })).toEqual({
        user: {},
    });
    expect(id).not.toHaveBeenCalled();
});

it('keeps structured log attributes valid and retains Support ID after SDK serialization', () => {
    const input = {
        attributes: {
            'user.id': { type: 'string', value: supportId },
            coldkey: { type: 'string', value: ss58 },
            status: { type: 'integer', value: 500 },
        },
    };
    expect(sanitizeSentryPayload(input)).toEqual({
        attributes: {
            'user.id': { type: 'string', value: supportId },
            status: { type: 'integer', value: 500 },
        },
    });
});

it('removes valid SS58 accounts concatenated with words while retaining stack symbols', () => {
    for (const input of [`account${ss58}`, `${ss58}failed`, `account${ss58}failed`]) {
        expect(sanitizeSentryPayload(input)).not.toContain(ss58);
    }
    expect(sanitizeSentryPayload('executePreparedStakingTransaction')).toBe(
        'executePreparedStakingTransaction'
    );
    expect(sanitizeSentryPayload('Fee tolerance 5% exceeded')).toBe('Fee tolerance 5% exceeded');
});
