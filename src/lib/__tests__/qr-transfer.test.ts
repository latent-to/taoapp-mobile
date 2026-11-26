/**
 * The frame format is shared with the browser extension, so the fixture is not ours: an
 * independent oracle (`scripts/qr-transfer-fixture.mjs`, Node crypto + Buffer) produced it, and the
 * extension's encoder is tested against a byte-identical copy — both pin the same SHA-256.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
    parseQrTransferFrame,
    QR_TRANSFER_MAX_FRAMES,
    QR_TRANSFER_MAX_MESSAGE_BYTES,
    QrTransferCollector,
} from '@/src/lib/qr-transfer';

interface FixtureCase {
    name: string;
    message: string;
    chunkBytes: number;
    frames: string[];
}

/** The same value is pinned in the extension's encoder test. */
const FIXTURE_SHA256 = 'c3e956dda67ba2e97349b757e9978750428e78022f9f454dddc0ab445686f2f5';

const fixtureText = fs.readFileSync(path.join(__dirname, 'fixtures', 'qr-transfer-frames.json'));
const fixture: { cases: FixtureCase[] } = JSON.parse(fixtureText.toString('utf8'));
const split = fixture.cases.find(c => c.name.startsWith('multibyte')) as FixtureCase;
const [first, second, third, fourth, fifth] = split.frames;

/** The same frame with one field replaced. */
function withField(frame: string, field: number, value: string): string {
    const parts = frame.split(':');
    parts[field] = value;
    return parts.join(':');
}

function collect(frames: string[]) {
    const collector = new QrTransferCollector();
    return { collector, results: frames.map(frame => collector.push(frame)) };
}

describe('golden frames', () => {
    it('is the fixture the extension tests against', () => {
        expect(createHash('sha256').update(fixtureText).digest('hex')).toBe(FIXTURE_SHA256);
    });

    it.each(fixture.cases.map(c => [c.name, c] as const))('assembles %s', (_name, testCase) => {
        const { results } = collect(testCase.frames);
        expect(results.at(-1)).toEqual({ kind: 'complete', message: testCase.message });
        expect(results.slice(0, -1).every(result => result.kind === 'added')).toBe(true);
    });

    it('assembles frames in any order, repeated', () => {
        const { results } = collect([fifth, third, fifth, first, third, fourth, second]);
        expect(results.map(result => result.kind)).toEqual([
            'added',
            'added',
            'duplicate',
            'added',
            'duplicate',
            'added',
            'complete',
        ]);
        expect(results.at(-1)).toEqual({ kind: 'complete', message: split.message });
    });
});

describe('parseQrTransferFrame', () => {
    it('reads every field of a frame', () => {
        const frame = parseQrTransferFrame(second);
        expect(frame).toMatchObject({ index: 2, total: 5, byteLength: 33 });
        expect(frame?.sha256).toHaveLength(64);
        expect(frame?.chunk).toHaveLength(7);
    });

    it.each([
        ['another prefix', second.replace('tawbqr:', 'qr:')],
        ['another version', second.replace('tawbqr:1:', 'tawbqr:2:')],
        ['an uppercase hash', withField(second, 2, second.split(':')[2].toUpperCase())],
        ['a leading zero', withField(second, 3, '02/5')],
        ['an index past the total', withField(second, 3, '6/5')],
        ['more parts than bytes', withField(second, 3, '2/40')],
        [
            'a length above the ceiling',
            withField(second, 4, String(QR_TRANSFER_MAX_MESSAGE_BYTES + 1)),
        ],
        [
            'more parts than the frame ceiling',
            withField(
                withField(second, 3, `2/${QR_TRANSFER_MAX_FRAMES + 1}`),
                4,
                String(QR_TRANSFER_MAX_MESSAGE_BYTES)
            ),
        ],
        ['unpadded base64', withField(second, 5, 'hCDigJQgMQ')],
        ['non-canonical base64', withField(second, 5, 'hCDigJQgMR==')],
        ['a chunk longer than the message', withField(second, 4, '6')],
        ['trailing text', `${second} `],
    ])('rejects %s', (_label, text) => {
        expect(parseQrTransferFrame(text)).toBeNull();
    });
});

describe('QrTransferCollector', () => {
    it('counts what came in out of how many', () => {
        const { collector } = collect([fourth, first]);
        expect(collector.received).toBe(2);
        expect(collector.total).toBe(5);
    });

    it('accepts the largest series the ceilings allow', () => {
        const ceiling = withField(
            withField(first, 3, `1/${QR_TRANSFER_MAX_FRAMES}`),
            4,
            String(QR_TRANSFER_MAX_MESSAGE_BYTES)
        );
        const collector = new QrTransferCollector();
        expect(collector.push(ceiling)).toEqual({ kind: 'added' });
        expect(collector.received).toBe(1);
        expect(collector.total).toBe(QR_TRANSFER_MAX_FRAMES);
    });

    it('ignores a frame of another transfer and keeps collecting this one', () => {
        const other = fixture.cases.find(c => c.name.startsWith('exact')) as FixtureCase;
        const { collector, results } = collect([first, other.frames[0], second]);
        expect(results.map(result => result.kind)).toEqual(['added', 'foreign', 'added']);
        expect(collector.received).toBe(2);
    });

    it('fails when a part arrives again with different bytes', () => {
        const { results } = collect([second, withField(second, 5, 'hCDigJQgMg==')]);
        expect(results.at(-1)).toEqual({ kind: 'failed', reason: 'conflict' });
    });

    it('fails when frames of one transfer announce different totals', () => {
        const { results } = collect([first, withField(second, 3, '2/6')]);
        expect(results.at(-1)).toEqual({ kind: 'failed', reason: 'conflict' });
    });

    it('fails when the parts do not hash to the announced message', () => {
        const forged = split.frames.map(frame => withField(frame, 2, 'a'.repeat(64)));
        const { results } = collect(forged);
        expect(results.at(-1)).toEqual({ kind: 'failed', reason: 'corrupt' });
    });

    it('takes nothing after it finished, until reset', () => {
        const { collector } = collect(split.frames);
        expect(collector.push(first)).toEqual({ kind: 'closed' });
        collector.reset();
        expect(collector.total).toBe(0);
        expect(collector.push(first)).toEqual({ kind: 'added' });
    });

    it('does not count a frame it cannot read', () => {
        const { collector, results } = collect(['not a frame', first]);
        expect(results.map(result => result.kind)).toEqual(['invalid', 'added']);
        expect(collector.received).toBe(1);
    });
});
