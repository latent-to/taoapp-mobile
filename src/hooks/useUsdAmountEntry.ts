/**
 * An amount field that takes either the token or the chosen fiat, while the amount itself stays
 * the token's own string — the only thing that is ever sized, quoted or signed.
 *
 * Fiat figures are a draft over it: what was typed is shown while the token amount it produced
 * stands, and dropped the moment that amount changes by any other hand (MAX, a share, a new
 * side). A keystroke that leaves the fiat reading as it did — a digit past its minor units,
 * a second point — changes nothing: the token amount is never re-derived from a rounded
 * figure on screen. Otherwise the field shows the tokens' worth rounded down: an editable
 * figure never shows more than it holds.
 *
 * `entryActive` may only be on with a fresh rate: a cached price can explain an amount but
 * never size a new one. `displayActive` is the page speaking fiat at all.
 */
import { useCallback, useState } from 'react';
import { applyAmountKey, filterAmountInput, type AmountKey } from '@/src/lib/amount-input';
import { groupThousands } from '@/src/lib/group-thousands';
import { raoToTaoString, taoStringToRao } from '@/src/lib/swap/amount';
import {
    fiatEstimateText,
    formatUsdAmount,
    resolveUsdDraft,
    resolveUsdEntry,
    type UsdDraft,
    type UsdRate,
} from '@/src/lib/swap/usd-mode';
import type { SwapSide } from '@/src/lib/swap/types';
import type { FiatMeta } from '@/src/lib/fiat-currencies';

export interface UsdAmountEntry {
    /** What the field shows: the typed or worth-down fiat while entry is on, else tokens. */
    value: string;
    /** Takes the field's new text in the unit it shows. */
    change: (displayed: string) => void;
    /** One key of the page's keypad, applied to the text the field shows. */
    applyKey: (key: AmountKey) => void;
    /** The figure in the other unit, for the line under the field; null when there is none. */
    equivalent: string | null;
    /**
     * Puts an amount in from elsewhere — a minimum, a share — with the fiat to show over
     * it, or null to show the tokens' worth.
     */
    fill: (tokenValue: string, usdValue: string | null) => void;
    /** Forgets typed fiat — the page stopped speaking it. */
    resetDraft: () => void;
}

export function useUsdAmountEntry({
    tokenValue,
    setTokenValue,
    side,
    tokenUnit,
    displayRate,
    entryRate,
    displayActive,
    entryActive,
    fiat,
}: {
    /** The amount, in the token's own unit: the one string that is ever sized or signed. */
    tokenValue: string;
    setTokenValue: (value: string) => void;
    /** What the amount is of: typed fiat belongs to it and to nothing else. */
    side: SwapSide;
    /** The token's symbol, for the equivalent line: "≈ 1.5 τ". */
    tokenUnit: string;
    /** Fiat per token for showing a worth (may be the last good price). */
    displayRate: UsdRate | null;
    /** Fiat per token for sizing typed fiat (a fresh price only). */
    entryRate: UsdRate | null;
    displayActive: boolean;
    entryActive: boolean;
    /**
     * The currency the field speaks when it speaks fiat: its own minor unit caps the field
     * (cents, three fils — or none for yen), and a draft typed in another is not shown.
     */
    fiat: FiatMeta;
}): UsdAmountEntry {
    const [draft, setDraft] = useState<UsdDraft | null>(null);
    const typing = entryActive && entryRate !== null;
    const minorUnits = fiat.minorUnits;

    const shownUsd =
        resolveUsdDraft(draft, 'source', side, tokenValue, fiat.code) ??
        (displayRate === null
            ? null
            : formatUsdAmount(tokenValue, displayRate, 'down', minorUnits));
    const value = typing && shownUsd !== null ? shownUsd : tokenValue;

    const change = useCallback(
        (displayed: string) => {
            if (displayed === value) return;
            if (!typing) {
                setTokenValue(displayed);
                return;
            }
            // "02" reads as two, and is shown as that: the filter drops the zero.
            const typedUsd = filterAmountInput(displayed, minorUnits);
            // Nothing the eye sees changed — a digit the cap swallowed — so the rao amount
            // does not either: it is never re-derived from a rounded display.
            const entry = resolveUsdEntry(value, typedUsd, entryRate!);
            if (entry === 'unchanged' || entry === null) return;
            setTokenValue(entry.tokenValue);
            setDraft({ card: 'source', side, fiatCode: fiat.code, ...entry });
        },
        [value, typing, entryRate, minorUnits, setTokenValue, side, fiat.code]
    );

    const applyKey = useCallback(
        (key: AmountKey) => change(applyAmountKey(value, key, typing ? minorUnits : undefined)),
        [change, value, typing, minorUnits]
    );

    const fill = useCallback(
        (nextTokenValue: string, usdValue: string | null) => {
            setTokenValue(nextTokenValue);
            setDraft(
                usdValue === null
                    ? null
                    : {
                          card: 'source',
                          side,
                          usdValue,
                          tokenValue: nextTokenValue,
                          fiatCode: fiat.code,
                      }
            );
        },
        [setTokenValue, side, fiat.code]
    );

    const resetDraft = useCallback(() => setDraft(null), []);

    // The other unit under the figure, only where fiat is the page's language: the
    // tokens under typed fiat, the fiat under counted tokens.
    const equivalent =
        tokenValue === ''
            ? null
            : typing
              ? `≈ ${groupThousands(raoToTaoString(taoStringToRao(tokenValue), 6))} ${tokenUnit}`
              : displayActive
                ? fiatEstimateText(tokenValue, displayRate, fiat)
                : null;

    return { value, change, applyKey, equivalent, fill, resetDraft };
}
