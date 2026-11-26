/**
 * A figure that belongs to a range still loading: it keeps its exact place on the page
 * and a skeleton of exactly its size covers it, so nothing moves when the new value lands.
 */
import React, { useState } from 'react';
import {
    StyleSheet,
    View,
    type LayoutChangeEvent,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';

export function HeldFigure({
    held,
    style,
    children,
}: {
    held: boolean;
    /** Where the figure sits in its parent — e.g. `alignSelf` so the cover hugs it. */
    style?: StyleProp<ViewStyle>;
    children: React.ReactNode;
}) {
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const onLayout = (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        setSize(previous =>
            previous?.width === width && previous.height === height ? previous : { width, height }
        );
    };
    return (
        <View style={style} onLayout={onLayout}>
            {/* Hidden while held, and silent: a screen reader never reads the stale or
                placeholder figure under the cover. */}
            <View
                style={held ? styles.hidden : undefined}
                accessibilityElementsHidden={held}
                importantForAccessibility={held ? 'no-hide-descendants' : 'auto'}
            >
                {children}
            </View>
            {held && size ? (
                <SkeletonBox width={size.width} height={size.height} style={styles.cover} />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    hidden: { opacity: 0 },
    cover: { position: 'absolute', top: 0, left: 0 },
});
