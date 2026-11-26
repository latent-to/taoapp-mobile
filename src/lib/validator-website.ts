interface UrlLinking {
    canOpenURL(url: string): Promise<boolean>;
    openURL(url: string): Promise<unknown>;
}

export function normalizeValidatorWebsite(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;

    const candidate = /^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const parsed = new URL(candidate);
        if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) return null;
        return parsed.href;
    } catch {
        return null;
    }
}

export async function openValidatorWebsite(value: unknown, linking: UrlLinking): Promise<boolean> {
    const url = normalizeValidatorWebsite(value);
    if (!url || !(await linking.canOpenURL(url))) return false;
    await linking.openURL(url);
    return true;
}
