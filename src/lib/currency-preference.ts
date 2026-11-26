import { formatFiatParts, type FiatMeta } from '@/src/lib/fiat-currencies';
import { groupThousands } from '@/src/lib/group-thousands';
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';
import { formatCompactNumber } from '@/src/lib/format-utils';

export const USD_TOGGLE_STORAGE_KEY = 'subnet_screener_usd_toggle';

/** A change of the money the app speaks: the value asked for, and whether it was saved. */
export interface CurrencyWriteResult {
    ok: boolean;
    value: boolean;
}

export function decodeUsdMode(value: unknown, fallback = true): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

/** Keeps the saved preference intact while forcing TAO presentation when USD is unavailable. */
export function effectiveUsdMode(savedUsdMode: boolean, taoUsdSupported: boolean): boolean {
    return savedUsdMode && taoUsdSupported;
}

/**
 * The money the app speaks — fiat or the network's own token — held once for the whole
 * app. Every place that shows or changes it reads this store, so a change made anywhere
 * is on every screen in the same frame, and the disk is read once per launch.
 */
export const usdModeStore = createPreferenceStore<boolean>({
    read: async () => {
        const stored = await getData<unknown>(USD_TOGGLE_STORAGE_KEY);
        return stored === null || stored === undefined ? null : decodeUsdMode(stored);
    },
    write: value => storeData(USD_TOGGLE_STORAGE_KEY, value),
    fallback: true,
});

/**
 * Whether a TAO/USD price can carry a dollar figure. A missing feed reads as 0, and
 * multiplying by it turns a real balance into "$0" — every USD reading asks this first.
 */
export function isUsdPriceUsable(taoUsdPrice: number): boolean {
    return Number.isFinite(taoUsdPrice) && taoUsdPrice > 0;
}

/**
 * The chosen fiat per TAO for the float display paths — market totals, chart axes, list
 * cells: the twin of `usdPerTao`, which folds the same two legs exactly for amounts. The
 * one place a shown fiat figure decides it can exist; null with no usable price or rate.
 */
export function fiatPerTaoNumber(taoUsdPrice: number, fxNumber: number | null): number | null {
    if (!isUsdPriceUsable(taoUsdPrice) || fxNumber === null) return null;
    if (!Number.isFinite(fxNumber) || fxNumber <= 0) return null;
    return taoUsdPrice * fxNumber;
}

export function formatTaoUsdPresentation({
    taoAmount,
    taoUsdPrice,
    isUsdMode,
    fiat,
    fxNumber,
    taoFractionDigits = 4,
    usdFractionDigits,
}: {
    taoAmount: number;
    taoUsdPrice: number;
    isUsdMode: boolean;
    fiat: FiatMeta;
    /** USD→currency multiplier; exactly 1 for USD, null with no usable rate. */
    fxNumber: number | null;
    taoFractionDigits?: number;
    usdFractionDigits?: number;
}): string {
    if (!Number.isFinite(taoAmount)) return '—';
    if (!isUsdMode) return `${groupThousands(taoAmount.toFixed(taoFractionDigits))} τ`;
    const perTao = fiatPerTaoNumber(taoUsdPrice, fxNumber);
    if (perTao === null) return '—';
    const digits = (taoAmount * perTao).toFixed(usdFractionDigits ?? fiat.minorUnits);
    return formatFiatParts(groupThousands(digits), fiat);
}

export function formatCompactTaoUsdPresentation({
    taoAmount,
    taoUsdPrice,
    isUsdMode,
    fiat,
    fxNumber,
}: {
    taoAmount: number;
    taoUsdPrice: number;
    isUsdMode: boolean;
    fiat: FiatMeta;
    /** USD→currency multiplier; exactly 1 for USD, null with no usable rate. */
    fxNumber: number | null;
}): string {
    if (!Number.isFinite(taoAmount)) return '—';
    // A dead tao/usd feed — or a missing exchange rate — falls back to the τ figure we do
    // know, the same honest fallback the price header makes, instead of hiding a known
    // value behind a dash.
    const perTao = isUsdMode ? fiatPerTaoNumber(taoUsdPrice, fxNumber) : null;
    if (perTao === null) {
        return taoAmount === 0 ? '0 τ' : `${formatCompactNumber(taoAmount)} τ`;
    }
    const fiatAmount = taoAmount * perTao;
    return formatCompactNumber(fiatAmount, fiat);
}
