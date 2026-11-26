jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'HeaderIconButton' }));

import { CurrencyToggleButton } from '@/src/components/ui/CurrencyToggleButton';
import { USD_META } from '@/src/lib/fiat-currencies';

const drawn = (props: Partial<Parameters<typeof CurrencyToggleButton>[0]>) =>
    CurrencyToggleButton({ isUsd: false, fiat: USD_META, onPress: () => undefined, ...props })
        .props;

describe('the header’s currency switch, one for every page', () => {
    it('shows τ, unlit, offering the currency, while the page reads in TAO', () => {
        expect(drawn({ testID: 'x' })).toMatchObject({
            glyph: 'τ',
            active: false,
            label: `Switch to ${USD_META.name} display`,
            hint: `Shows amounts in ${USD_META.name} or in TAO`,
            testID: 'x',
        });
    });

    it('shows the currency, lit, offering TAO back; a market says prices', () => {
        expect(drawn({ isUsd: true, reads: 'prices' })).toMatchObject({
            glyph: USD_META.symbol,
            active: true,
            label: 'Switch to TAO display',
            hint: `Shows prices in ${USD_META.name} or in TAO`,
        });
    });
});
