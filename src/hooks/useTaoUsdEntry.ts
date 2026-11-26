/**
 * The app's money on a form that takes amounts: whether it speaks fiat, and whether its
 * TAO price may size a new amount right now.
 *
 * `usdMode` is the app-wide choice, where the network has a dollar price at all. `fresh`
 * is the price's authority to turn typed fiat into rao: a deadline, not a property of
 * the last render — if refreshes keep failing, a timer takes that authority away at the
 * boundary, so a cached price never sizes a signable amount.
 */
import { useCallback, useEffect, useState } from 'react';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { effectiveUsdMode } from '@/src/lib/currency-preference';
import { FX_ENTRY_FRESH_MS, isFxObservationFresh } from '@/src/lib/fx-rates';
import { TAO_USD_ENTRY_FRESH_MS, isTaoUsdObservationFresh } from '@/src/lib/swap/usd-mode';
import { offers } from '@/src/backendless/features';

export function useTaoUsdEntry() {
    const { isUsdMode: preference, setUsdMode, isHydrated } = useUsdToggle();
    const { taoUsdPrice, taoUsdPriceObservation } = useTaoUsdPrice();
    const { fxRatio: fx, fxObservedAt, meta: fiat } = useFiatCurrency();
    const { capabilities } = useNetwork();
    const [, expireFreshness] = useState(0);

    useEffect(() => {
        if (taoUsdPriceObservation === null) return;
        const remaining = taoUsdPriceObservation.observedAt + TAO_USD_ENTRY_FRESH_MS - Date.now();
        if (remaining <= 0) return;
        const timer = setTimeout(() => expireFreshness(value => value + 1), remaining + 1);
        return () => clearTimeout(timer);
    }, [taoUsdPriceObservation]);

    // The exchange rate's authority ends on its own deadline, by the same timer rule: a
    // keystroke after it must not be sized by a rate whose expiry no render has noticed.
    useEffect(() => {
        if (fxObservedAt === null) return;
        const remaining = fxObservedAt + FX_ENTRY_FRESH_MS - Date.now();
        if (remaining <= 0) return;
        const timer = setTimeout(() => expireFreshness(value => value + 1), remaining + 1);
        return () => clearTimeout(timer);
    }, [fxObservedAt]);

    // A refused save is said by useUsdToggle, the same way on every screen.
    const changeUsdMode = useCallback(
        (value: boolean) => {
            void setUsdMode(value);
        },
        [setUsdMode]
    );

    return {
        /** The page speaks fiat. */
        usdMode: isHydrated && effectiveUsdMode(preference, offers(capabilities, 'usd')),
        /** The choice has been read from disk. */
        usdHydrated: isHydrated,
        /** Fiat can be offered at all: the choice is read and the network has a price. */
        usdAvailable: isHydrated && offers(capabilities, 'usd'),
        taoUsdPrice,
        /** USD→currency as an exact fraction; 1/1 for USD, null with no usable rate. */
        fx,
        fiat,
        /**
         * The price may size a new amount: the TAO/USD observation is recent AND the
         * exchange rate is — a stale fx loses entry authority the same way a stale price
         * does, and the fields return to τ through the same gate. Judged from the
         * observation times at this render, like the price, never from a cached flag.
         */
        fresh:
            isTaoUsdObservationFresh(taoUsdPriceObservation) &&
            fx !== null &&
            // A rate with no age is USD's identity; any other rate carries its publish time.
            (fxObservedAt === null || isFxObservationFresh(fxObservedAt)),
        changeUsdMode,
    };
}
