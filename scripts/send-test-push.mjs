import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

// One manual send through the real Expo -> FCM/APNs path. No backend or private keys.
export async function sendTestPush(args = process.argv.slice(2)) {
    const { values } = parseArgs({
        args,
        options: {
            targets: { type: 'string', default: '.push-test.local.json' },
            title: { type: 'string', default: 'TAOApp push test' },
            body: { type: 'string', default: 'Test notification from the local push tool.' },
            help: { type: 'boolean', default: false },
        },
    });
    if (values.help) {
        console.log('yarn push:test [--title "Title"] [--body "Message"] [--targets file.json]');
        console.log(
            'Targets file: {"Android emulator":"ExpoPushToken[...]","iPhone":"ExpoPushToken[...]"}'
        );
        console.log(
            'Copy each token from development build Settings > Notifications > Copy push test token.'
        );
        return 0;
    }

    let targets;
    try {
        targets = JSON.parse(await readFile(values.targets, 'utf8'));
    } catch {
        throw new Error(`Cannot read targets from ${values.targets}. See yarn push:test --help.`);
    }
    if (!targets || typeof targets !== 'object' || Array.isArray(targets)) {
        throw new Error('Targets must be an object mapping device names to Expo push tokens.');
    }
    const entries = Object.entries(targets);
    if (entries.length === 0 || entries.length > 100) {
        throw new Error('List between 1 and 100 test devices.');
    }
    if (
        entries.some(
            ([name, token]) =>
                !name.trim() ||
                typeof token !== 'string' ||
                !/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/.test(token)
        )
    ) {
        throw new Error(
            'Each target needs a name and a valid ExpoPushToken. No messages were sent.'
        );
    }
    if (new Set(entries.map(([, token]) => token)).size !== entries.length) {
        throw new Error('The same token is listed more than once. No messages were sent.');
    }

    const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(process.env.EXPO_ACCESS_TOKEN
                ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` }
                : {}),
        },
        body: JSON.stringify(
            entries.map(([, token]) => ({
                to: token,
                title: values.title,
                body: values.body,
                sound: 'default',
                priority: 'high',
                channelId: 'push',
                data: { type: 'manual_push_test' },
            }))
        ),
        signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
        throw new Error(
            `Expo request failed (HTTP ${response.status}).${response.status === 401 ? ' Check EXPO_ACCESS_TOKEN in .env.local.' : ''} Not retried automatically.`
        );
    }
    let result;
    try {
        result = await response.json();
    } catch {
        throw new Error('Expo returned an unreadable response. Not retried automatically.');
    }
    if (!Array.isArray(result.data) || result.data.length !== entries.length) {
        throw new Error('Expo returned an unexpected ticket list. Not retried automatically.');
    }
    let failed = false;
    result.data.forEach((ticket, index) => {
        if (ticket?.status === 'ok') {
            console.log(`${entries[index][0]}: accepted by Expo`);
        } else {
            failed = true;
            console.log(
                `${entries[index][0]}: rejected (${ticket?.details?.error ?? 'unknown error'})`
            );
        }
    });
    console.log(
        'Check the notification on each device. Expo acceptance does not prove device delivery.'
    );
    return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    sendTestPush()
        .then(code => {
            process.exitCode = code;
        })
        .catch(error => {
            console.error(error.message);
            process.exitCode = 1;
        });
}
