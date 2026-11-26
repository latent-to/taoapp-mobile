/** `rangeHold` kept across renders: the last range shown, held while the next one loads. */
import { useRef } from 'react';
import { rangeHold, type RangeHeld, type RangeHoldView } from '@/src/lib/market/range-hold';

export function useRangeHold<T, R>(
    input: Parameters<typeof rangeHold<T, R>>[1]
): RangeHoldView<T, R> {
    const held = useRef<RangeHeld<T, R> | null>(null);
    const view = rangeHold(held.current, input);
    held.current = view.next;
    return view;
}
