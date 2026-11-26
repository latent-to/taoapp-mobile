import {
    APP_LOCK_BIOMETRIC_MARKER_KEY,
    APP_LOCK_BIOMETRIC_TOKEN_KEY,
    createAppLockBiometricTokenClient,
    mapBiometricError,
    type ProtectedTokenStorage,
} from '../app-lock-biometric';
import type { AppLockPreferenceStorage } from '../app-lock-preference';

const PROMPT = { message: 'Unlock TAOApp' };

function createHarness() {
    const protectedMap = new Map<string, string>();
    const plainMap = new Map<string, string>();
    const calls: string[] = [];

    const protectedStorage: ProtectedTokenStorage = {
        getItemAsync: jest.fn(async key => {
            calls.push(`protected.get:${key}`);
            return protectedMap.get(key) ?? null;
        }),
        setItemAsync: jest.fn(async (key, value) => {
            calls.push(`protected.set:${key}`);
            protectedMap.set(key, value);
        }),
        deleteItemAsync: jest.fn(async key => {
            calls.push(`protected.delete:${key}`);
            protectedMap.delete(key);
        }),
    };
    const plainStorage: AppLockPreferenceStorage = {
        getItemAsync: jest.fn(async key => {
            calls.push(`plain.get:${key}`);
            return plainMap.get(key) ?? null;
        }),
        setItemAsync: jest.fn(async (key, value) => {
            calls.push(`plain.set:${key}`);
            plainMap.set(key, value);
        }),
        deleteItemAsync: jest.fn(async key => {
            calls.push(`plain.delete:${key}`);
            plainMap.delete(key);
        }),
    };
    const client = createAppLockBiometricTokenClient({
        protectedStorage,
        plainStorage,
        randomBytes: length => new Uint8Array(length).fill(0xab),
        enrollShowsSystemPrompt: false,
    });
    return { client, protectedMap, plainMap, protectedStorage, plainStorage, calls };
}

describe('enroll', () => {
    it('deletes before writing (fresh SecItemAdd never prompts) and writes token before marker', async () => {
        const { client, calls, protectedMap, plainMap } = createHarness();
        await expect(client.enroll()).resolves.toEqual({ ok: true });
        expect(calls).toEqual([
            `protected.delete:${APP_LOCK_BIOMETRIC_TOKEN_KEY}`,
            `protected.set:${APP_LOCK_BIOMETRIC_TOKEN_KEY}`,
            `plain.set:${APP_LOCK_BIOMETRIC_MARKER_KEY}`,
        ]);
        expect(protectedMap.get(APP_LOCK_BIOMETRIC_TOKEN_KEY)).toHaveLength(64);
        expect(plainMap.has(APP_LOCK_BIOMETRIC_MARKER_KEY)).toBe(true);
    });

    it('maps a cancelled protected write to cancelled, leaving no marker', async () => {
        const { client, protectedStorage, plainMap } = createHarness();
        (protectedStorage.setItemAsync as jest.Mock).mockRejectedValueOnce(
            new Error('User canceled the operation')
        );
        await expect(client.enroll()).resolves.toEqual({ ok: false, reason: 'cancelled' });
        expect(plainMap.has(APP_LOCK_BIOMETRIC_MARKER_KEY)).toBe(false);
    });

    it('reports a failed marker write without claiming enrollment', async () => {
        const { client, plainStorage } = createHarness();
        (plainStorage.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('disk'));
        await expect(client.enroll()).resolves.toEqual({ ok: false, reason: 'write-error' });
    });
});

describe('isEnrolled', () => {
    it('reads only the marker — the protected item must never prompt from here', async () => {
        const { client, plainMap, protectedStorage } = createHarness();
        await expect(client.isEnrolled()).resolves.toBe(false);
        plainMap.set(APP_LOCK_BIOMETRIC_MARKER_KEY, '{"v":1}');
        await expect(client.isEnrolled()).resolves.toBe(true);
        expect(protectedStorage.getItemAsync).not.toHaveBeenCalled();
    });

    it('answers false when the marker read throws', async () => {
        const { client, plainStorage } = createHarness();
        (plainStorage.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('nope'));
        await expect(client.isEnrolled()).resolves.toBe(false);
    });
});

describe('authenticate', () => {
    it('succeeds when the token comes back', async () => {
        const { client } = createHarness();
        await client.enroll();
        await expect(client.authenticate(PROMPT)).resolves.toEqual({ ok: true });
    });

    it('treats a missing token as invalidated (the OS dropped it)', async () => {
        const { client, plainMap } = createHarness();
        plainMap.set(APP_LOCK_BIOMETRIC_MARKER_KEY, '{"v":1}');
        await expect(client.authenticate(PROMPT)).resolves.toEqual({
            ok: false,
            reason: 'invalidated',
        });
    });

    it.each([
        ['User canceled the operation', 'cancelled'],
        ['Key permanently invalidated', 'invalidated'],
        ['The item could not be authenticated', 'invalidated'],
        ['Biometric hardware not available', 'unavailable'],
        ['Cannot display biometric prompt when the app is not in the foreground', 'unavailable'],
        ['something entirely new', 'failed'],
    ])('maps read error %j to %s', async (message, reason) => {
        const { client, protectedStorage } = createHarness();
        (protectedStorage.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error(message));
        await expect(client.authenticate(PROMPT)).resolves.toEqual({ ok: false, reason });
    });
});

describe('remove', () => {
    it('clears marker first so a half-finished removal reads as off', async () => {
        const { client, calls } = createHarness();
        await client.enroll();
        calls.length = 0;
        await expect(client.remove()).resolves.toEqual({ ok: true });
        expect(calls).toEqual([
            `plain.delete:${APP_LOCK_BIOMETRIC_MARKER_KEY}`,
            `protected.delete:${APP_LOCK_BIOMETRIC_TOKEN_KEY}`,
        ]);
        await expect(client.isEnrolled()).resolves.toBe(false);
    });

    it('reports a failed delete', async () => {
        const { client, plainStorage } = createHarness();
        (plainStorage.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('nope'));
        await expect(client.remove()).resolves.toEqual({ ok: false, reason: 'delete-error' });
    });
});

describe('mapBiometricError', () => {
    it('defaults to failed — a misread can only fall back to the PIN, never skip it', () => {
        expect(mapBiometricError('')).toBe('failed');
        expect(mapBiometricError('weird new platform string')).toBe('failed');
    });
});
