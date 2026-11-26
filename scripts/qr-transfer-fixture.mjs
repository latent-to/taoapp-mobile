// Prints the shared QR transfer fixture: the frames that carry a few messages, worked out with
// Node's own crypto and Buffer — independently of either app's encoder or collector. The browser
// extension and the mobile app keep a byte-identical copy of the output and pin its SHA-256 in
// their tests, so a copy that drifts fails in the repository that changed it.
//
//   node scripts/qr-transfer-fixture.mjs > <fixtures dir>/qr-transfer-frames.json
//
// Both repositories keep this generator (each formatted by its own Prettier); what must match is
// its output, and the pinned SHA-256 checks exactly that.

import { createHash } from 'node:crypto';

function frames(message, chunkBytes) {
    const bytes = Buffer.from(message, 'utf8');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const total = Math.ceil(bytes.length / chunkBytes);
    const out = [];
    for (let index = 0; index < total; index += 1) {
        const chunk = bytes.subarray(index * chunkBytes, (index + 1) * chunkBytes);
        out.push(
            `tawbqr:1:${sha256}:${index + 1}/${total}:${bytes.length}:${chunk.toString('base64')}`
        );
    }
    return out;
}

const cases = [
    {
        name: 'single frame',
        message: '{"format":"taoapp-wallet-backup","version":1}',
        chunkBytes: 512,
    },
    {
        name: 'multibyte character split across a frame boundary',
        message: 'Stake τ — 100 αlpha 🌊 done',
        chunkBytes: 7,
    },
    {
        name: 'exact multiple of the chunk size',
        message: '0123456789abcdef0123456789ABCDEF',
        chunkBytes: 16,
    },
];

// The multibyte case proves nothing unless a frame boundary really falls inside a character.
const split = cases[1];
const splitBytes = Buffer.from(split.message, 'utf8');
let splitsCharacter = false;
for (let offset = split.chunkBytes; offset < splitBytes.length; offset += split.chunkBytes) {
    if ((splitBytes[offset] & 0xc0) === 0x80) splitsCharacter = true;
}
if (!splitsCharacter) throw new Error('The multibyte case does not split a character.');

const fixture = {
    description:
        'QR transfer frames, produced by an independent Node oracle (crypto + Buffer). Shared verbatim by the browser extension and the mobile app.',
    cases: cases.map(testCase => ({
        ...testCase,
        frames: frames(testCase.message, testCase.chunkBytes),
    })),
};
process.stdout.write(`${JSON.stringify(fixture, null, 4)}\n`);
