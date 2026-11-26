export const APP_MODE_STORAGE_KEY = 'app_mode';

export type AppMode = 'lite' | 'pro';

export type SetAppModeResult =
    | { ok: true }
    | { ok: false; reason: 'transaction-active' | 'storage-error' | 'mode-change-pending' };

export function getAppModeChangeAction(
    current: AppMode,
    pending: AppMode | null,
    next: AppMode
): 'noop' | 'write' | 'pending' {
    if (next === current || next === pending) return 'noop';
    return pending ? 'pending' : 'write';
}

export function decodeAppMode(value: unknown): AppMode {
    return value === 'pro' || value === 'lite' ? value : 'lite';
}
