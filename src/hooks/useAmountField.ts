/**
 * The props every numeric field spreads to follow the one typing rule (`amount-input`):
 * a native cap of nine decimals that only engages while the cursor sits after the point,
 * so the fraction can never overflow and the whole part can always still be edited.
 */
import { useCallback, useState } from 'react';
import type { TextInputSelectionChangeEvent } from 'react-native';
import { amountMaxLength } from '@/src/lib/amount-input';

export function useAmountField(value: string) {
    const [cursor, setCursor] = useState<number | undefined>(undefined);
    const onSelectionChange = useCallback(
        (event: TextInputSelectionChangeEvent) => setCursor(event.nativeEvent.selection.start),
        []
    );
    return { maxLength: amountMaxLength(value, cursor), onSelectionChange };
}
