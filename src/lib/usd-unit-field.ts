import { TAO_SYMBOL } from './format-utils';

/** The unit face an amount field wears under fiat entry: one bundle, spread by both forms. */
export function usdUnitFieldProps(
    usd: {
        usdMode: boolean;
        usdAvailable: boolean;
        changeUsdMode: (value: boolean) => void;
        fiat: { symbol: string; name: string; minorUnits: number };
    },
    usdEntryActive: boolean,
    resetDraft: () => void
) {
    return {
        unit: usdEntryActive ? usd.fiat.symbol : TAO_SYMBOL,
        unitName: usdEntryActive ? usd.fiat.name : 'TAO',
        maxDecimals: usdEntryActive ? usd.fiat.minorUnits : undefined,
        onPressUnit: () => {
            resetDraft();
            usd.changeUsdMode(!usd.usdMode);
        },
        unitDisabled: !usd.usdAvailable,
        unitAccessibilityLabel: usd.usdMode
            ? 'Switch amounts to TAO'
            : `Switch amounts to ${usd.fiat.name}`,
    };
}
