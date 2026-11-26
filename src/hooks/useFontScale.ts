/**
 * The system font scale, followed live. Kept apart from `useWindowLayout` so a component that
 * only scales its type does not depend on the window's layout or the safe area.
 */
import { useWindowDimensions } from 'react-native';

export function useFontScale(): number {
    return useWindowDimensions().fontScale;
}
