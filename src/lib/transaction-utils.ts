/**
 * Shared transaction utilities and formatters
 */

import { parseUTCTimestamp } from '@/src/lib/chart-utils';
import { groupThousands } from '@/src/lib/group-thousands';

/**
 * Formats a UTC timestamp to a relative time string or date
 * @param timestamp - ISO 8601 timestamp string
 * @returns Formatted string like "Just now", "5m ago", "2h ago", "3d ago", or "Jan 15"
 */
export function formatTimestamp(timestamp: string): string {
    const date = new Date(parseUTCTimestamp(timestamp));
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Formats a numeric amount with K/M suffixes for large values
 * @param value - Numeric value to format
 * @returns Formatted string like "1.23M", "1.23K", or "1.23456"
 */
export function formatAmount(value: number): string {
    if (Math.abs(value) >= 1_000_000) {
        return `${groupThousands((value / 1_000_000).toFixed(2))}M`;
    }
    if (Math.abs(value) >= 1_000) {
        return `${(value / 1_000).toFixed(2)}K`;
    }
    return value.toFixed(5);
}

/**
 * Gets date range parameters for a given option
 * @param range - Date range option ('2D', '1W', '2W', '1M', '3M', 'ALL')
 * @returns Object with start and end ISO strings, or undefined for ALL
 */
export function getDateRangeParams(
    range: '2D' | '1W' | '2W' | '1M' | '3M' | 'ALL'
): { start: string; end: string } | undefined {
    if (range === 'ALL') return undefined;

    const end = new Date();
    const start = new Date();

    switch (range) {
        case '2D':
            start.setDate(start.getDate() - 2);
            break;
        case '1W':
            start.setDate(start.getDate() - 7);
            break;
        case '2W':
            start.setDate(start.getDate() - 14);
            break;
        case '1M':
            start.setMonth(start.getMonth() - 1);
            break;
        case '3M':
            start.setMonth(start.getMonth() - 3);
            break;
    }

    return {
        start: start.toISOString(),
        end: end.toISOString(),
    };
}
