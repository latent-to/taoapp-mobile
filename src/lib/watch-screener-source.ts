import type { SubnetScreenerItem } from '@/src/types/api';

/** Validates the screener identity and price fields used by portfolio valuation. */
export function validateSubnetScreenerForPortfolio(value: unknown): SubnetScreenerItem[] {
    if (!Array.isArray(value)) {
        throw new Error('Malformed subnet screener response');
    }
    for (const item of value) {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) {
            throw new Error('Malformed subnet screener item');
        }
        const candidate = item as Record<string, unknown>;
        if (
            typeof candidate.netuid !== 'number' ||
            !Number.isSafeInteger(candidate.netuid) ||
            candidate.netuid < 0
        ) {
            throw new Error('Malformed subnet screener netuid');
        }
        if (
            typeof candidate.price !== 'number' ||
            !Number.isFinite(candidate.price) ||
            candidate.price < 0
        ) {
            throw new Error('Malformed subnet screener price');
        }
    }
    return value as SubnetScreenerItem[];
}
