import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sendTestPush } from './send-test-push.mjs';

const targets = {
    Android: 'ExpoPushToken[android-test]',
    iPhone: 'ExponentPushToken[ios-test]',
};

async function fixture(t, data = targets) {
    const dir = await mkdtemp(join(tmpdir(), 'taoapp-push-cli-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'targets.json');
    await writeFile(file, JSON.stringify(data));
    t.mock.method(console, 'log', () => {});
    return ['--targets', file];
}

test('sends one batch to both platforms without exposing tokens in output', async t => {
    const args = await fixture(t);
    const send = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ data: [{ status: 'ok' }, { status: 'ok' }] })
    );
    assert.equal(await sendTestPush([...args, '--title', 'Hello', '--body', 'Both devices']), 0);
    assert.equal(send.mock.callCount(), 1);
    const [url, request] = send.mock.calls[0].arguments;
    assert.equal(url, 'https://exp.host/--/api/v2/push/send');
    const messages = JSON.parse(request.body);
    assert.deepEqual(
        messages.map(m => m.to),
        Object.values(targets)
    );
    assert.ok(messages.every(m => m.title === 'Hello' && m.body === 'Both devices'));
    assert.ok(messages.every(m => m.channelId === 'push'));
    const output = console.log.mock.calls.flatMap(c => c.arguments).join('\n');
    assert.match(output, /Android: accepted by Expo/);
    assert.match(output, /iPhone: accepted by Expo/);
    assert.ok(Object.values(targets).every(token => !output.includes(token)));
});

test('rejects duplicate recipients before sending anything', async t => {
    const args = await fixture(t, { Android: targets.Android, Duplicate: targets.Android });
    const send = t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('Must not send');
    });
    await assert.rejects(sendTestPush(args), /same token/);
    assert.equal(send.mock.callCount(), 0);
});

test('rejects a malformed token before sending to any recipient', async t => {
    const args = await fixture(t, { ...targets, Bad: 'not-an-expo-token' });
    const send = t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('Must not send');
    });
    await assert.rejects(sendTestPush(args), /valid ExpoPushToken/);
    assert.equal(send.mock.callCount(), 0);
});

test('reports partial rejection as failure and never retries the accepted recipient', async t => {
    const args = await fixture(t);
    const send = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({
            data: [
                { status: 'ok' },
                { status: 'error', details: { error: 'DeviceNotRegistered' } },
            ],
        })
    );
    assert.equal(await sendTestPush(args), 1);
    assert.equal(send.mock.callCount(), 1);
    assert.match(
        console.log.mock.calls.flatMap(c => c.arguments).join('\n'),
        /iPhone: rejected \(DeviceNotRegistered\)/
    );
});

test('an unauthorized request fails without retrying or printing credentials', async t => {
    const args = await fixture(t);
    const send = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 401 }));
    await assert.rejects(sendTestPush(args), /HTTP 401.*EXPO_ACCESS_TOKEN/);
    assert.equal(send.mock.callCount(), 1);
});
