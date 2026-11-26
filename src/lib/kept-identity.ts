/**
 * A row made from a backup keeps the file's id, date and pin, so a round trip through the
 * extension gives back the same accounts. The id is also the key a secret is stored under here,
 * so only a well-formed one not taken by another row is kept; anything else gets a fresh one.
 */
import type { KeptRowIdentity } from '@/src/types/wallet';

const ROW_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function rowIdentity(
    kept: KeptRowIdentity | undefined,
    taken: readonly { id: string }[],
    fresh: () => string
): { id: string; createdAt: string; pinned?: false } {
    const id =
        kept?.id && ROW_ID.test(kept.id) && !taken.some(row => row.id === kept.id)
            ? kept.id
            : fresh();
    const createdAt =
        kept?.createdAt && !Number.isNaN(Date.parse(kept.createdAt))
            ? kept.createdAt
            : new Date().toISOString();
    return { id, createdAt, ...(kept?.pinned === false ? { pinned: false as const } : {}) };
}
