/**
 * The panel a `HelpHint` opens: a card over a dimmed screen, with the explanation and a way out.
 *
 * It is deliberately not a native `<Modal>`: help is opened from inside sheets as often as from
 * screens, and belongs to the layer it was opened in — so this is an ordinary overlay that
 * fills whatever `HelpProvider` hosts it.
 */
import React, { useEffect, useRef } from 'react';
import {
    Animated,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { HelpContent } from '@/src/lib/help-topics';
import {
    amountFigures,
    type ColorPalette,
    componentSizes,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';
import { useAppWindowLayout } from '@/src/hooks/useWindowLayout';
import { clearOfSideInsets } from '@/src/theme/window-layout';

interface HelpPanelProps {
    /** A topic from `help-topics.ts`, or content built from live figures with its rows. */
    topic: HelpContent;
    onClose: () => void;
}

export function HelpPanel({ topic, onClose }: HelpPanelProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // Drawn over the whole app: a sheet's width at most on a window with room, and clear of a
    // side inset (a Duo's rail) on any window.
    const { sheetWidth, sideInsets } = useAppWindowLayout();
    const opacity = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        Animated.timing(opacity, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    }, [opacity]);

    const warning = topic.tone === 'warning';

    return (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity }]} testID="help-panel">
            <Pressable
                style={s.scrim}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
            />
            <View style={[s.centre, clearOfSideInsets(sideInsets)]} pointerEvents="box-none">
                <View style={[s.card, { maxWidth: sheetWidth }]} accessibilityViewIsModal>
                    <View style={s.header}>
                        <Text style={s.title}>{topic.title}</Text>
                        <Icon
                            name={warning ? 'warning' : 'help'}
                            role="control"
                            color={warning ? colors.status.warning : colors.accent.primary}
                        />
                    </View>

                    <ScrollView contentContainerStyle={s.body} bounces={false}>
                        {topic.body.map((block, index) =>
                            typeof block === 'string' ? (
                                <Text key={block} style={s.paragraph}>
                                    {block}
                                </Text>
                            ) : (
                                <View key={`list:${index}`} style={s.list}>
                                    {block.list.map(item => (
                                        // The mark hangs: a wrapped line starts under the text.
                                        <View key={item} style={s.listItem}>
                                            <Text style={s.paragraph}>{LIST_MARK}</Text>
                                            <Text style={[s.paragraph, s.listText]}>{item}</Text>
                                        </View>
                                    ))}
                                </View>
                            )
                        )}
                        {topic.rows && topic.rows.length > 0 && (
                            <View style={s.rows} testID="help-panel-rows">
                                {topic.rows.map((row, index) => (
                                    <View key={`${index}:${row.label}`} style={s.row}>
                                        <Text style={s.rowLabel}>{row.label}</Text>
                                        <AmountText style={s.rowValue}>{row.value}</AmountText>
                                    </View>
                                ))}
                            </View>
                        )}
                    </ScrollView>

                    <TouchableOpacity
                        style={s.close}
                        onPress={onClose}
                        accessibilityRole="button"
                        accessibilityLabel="Close"
                        testID="help-panel-close"
                    >
                        <Text style={s.closeText}>Close</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Animated.View>
    );
}

/** Marks one item of a list of choices. */
const LIST_MARK = '•';

const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        scrim: { ...fill, backgroundColor: colors.background.scrim },
        centre: {
            ...fill,
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.lg,
            paddingHorizontal: layout.screenPadding,
        },
        card: {
            width: '100%',
            maxHeight: '80%',
            gap: spacing.md,
            padding: spacing.lg,
            borderRadius: layout.radius.sheet,
            backgroundColor: colors.background.secondary,
        },
        header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        title: {
            ...textStyles(colors).h3,
            flex: 1,
        },
        body: { gap: spacing.md },
        paragraph: { ...textStyles(colors).body, color: colors.text.secondary },
        list: { gap: spacing.sm },
        listItem: { flexDirection: 'row', gap: spacing.sm },
        listText: { flex: 1 },
        rows: { gap: spacing.sm },
        // Label and figure abreast; a long figure wraps under its own column, never under
        // the label.
        row: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: spacing.md,
        },
        rowLabel: { ...textStyles(colors).body, color: colors.text.secondary, flexShrink: 1 },
        rowValue: {
            ...textStyles(colors).body,
            ...amountFigures,
            color: colors.text.primary,
            textAlign: 'right',
            flexShrink: 1,
            writingDirection: 'ltr',
        },
        close: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        closeText: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
    })
);
