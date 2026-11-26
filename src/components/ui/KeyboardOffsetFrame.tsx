import React, { useRef, useState } from 'react';
import {
    KeyboardAvoidingView,
    View,
    type StyleProp,
    type ViewStyle,
    type ViewInstance,
} from 'react-native';

/**
 * A page that moves for the keyboard, measured where it actually starts: keyboard frames
 * use window coordinates, and these pages start below the navigator's safe area, so the
 * offset is read from the frame's own place on screen rather than assumed to be zero.
 */
export function KeyboardOffsetFrame({
    style,
    avoidingStyle,
    behavior = 'padding',
    children,
}: {
    /** The outer frame's style; also the KeyboardAvoidingView's unless one is given. */
    style: StyleProp<ViewStyle>;
    avoidingStyle?: StyleProp<ViewStyle>;
    behavior?: 'padding' | 'height';
    children: React.ReactNode;
}) {
    const frameRef = useRef<ViewInstance>(null);
    const [keyboardVerticalOffset, setKeyboardVerticalOffset] = useState(0);
    return (
        <View
            ref={frameRef}
            style={style}
            onLayout={() => {
                frameRef.current?.measureInWindow((_x, y) => setKeyboardVerticalOffset(y));
            }}
        >
            <KeyboardAvoidingView
                style={avoidingStyle ?? style}
                behavior={behavior}
                keyboardVerticalOffset={keyboardVerticalOffset}
            >
                {children}
            </KeyboardAvoidingView>
        </View>
    );
}
