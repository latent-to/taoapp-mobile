import { Animated } from 'react-native';
import {
    TransitionPresets,
    type StackCardInterpolatedStyle,
    type StackCardInterpolationProps,
} from '@react-navigation/stack';

export function walletSetupCardStyleInterpolator(
    props: StackCardInterpolationProps,
    // A covered card's own swiping/closing values describe that card, not `next`.
    // The navigator carries the covering gesture through cancellation/settling too.
    returning: Animated.Value
): StackCardInterpolatedStyle {
    const defaultStyle = TransitionPresets.DefaultTransition.cardStyleInterpolator(props);
    if (!props.next) return defaultStyle;
    const backward = returning.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 1],
        extrapolate: 'clamp',
    });
    // Forward, the covered controls clear in the first half; a back gesture reveals them
    // with its progress from the first pixel.
    const forwardOpacity = props.next.progress.interpolate({
        inputRange: [0, 0.5],
        outputRange: [1, 0],
        extrapolate: 'clamp',
    });
    const backOpacity = props.next.progress.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 0],
        extrapolate: 'clamp',
    });
    return {
        ...defaultStyle,
        cardStyle: [
            defaultStyle.cardStyle,
            {
                opacity: Animated.add(
                    Animated.multiply(Animated.subtract(1, backward), forwardOpacity),
                    Animated.multiply(backward, backOpacity)
                ),
            },
        ],
    };
}
