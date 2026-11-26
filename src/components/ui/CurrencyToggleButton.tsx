/**
 * The header's τ / currency switch: the glyph of the money the page reads in now, lit while it
 * is the currency, a tap switching every figure on the page to the other. One button for every
 * page that offers the choice — the caller shows it only where the network offers dollars.
 */
import React from 'react';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import type { FiatMeta } from '@/src/lib/fiat-currencies';

/** The switch's glyph and spoken words — for a header that draws its own actions too. */
export function currencyToggleWords(isUsd: boolean, fiat: FiatMeta, reads: 'amounts' | 'prices') {
    return {
        glyph: isUsd ? fiat.symbol : 'τ',
        label: isUsd ? 'Switch to TAO display' : `Switch to ${fiat.name} display`,
        hint: `Shows ${reads} in ${fiat.name} or in TAO`,
    };
}

export function CurrencyToggleButton({
    isUsd,
    fiat,
    onPress,
    reads = 'amounts',
    testID,
}: {
    isUsd: boolean;
    fiat: FiatMeta;
    onPress: () => void;
    /** What the page's figures are, for the hint: holdings are amounts, a market's prices. */
    reads?: 'amounts' | 'prices';
    testID?: string;
}) {
    return (
        <HeaderIconButton
            {...currencyToggleWords(isUsd, fiat, reads)}
            active={isUsd}
            onPress={onPress}
            {...(testID ? { testID } : {})}
        />
    );
}
