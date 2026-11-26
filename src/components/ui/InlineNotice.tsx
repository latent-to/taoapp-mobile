/**
 * A short statement with a tinted ground: why something is the way it is, in place.
 *
 * Three tones:
 *
 * - `info` — an accent-tinted fact, not a problem: a watch-only account, a route note.
 * - `warning` — needs attention, nothing is lost.
 * - `error` — something failed; the words say what and what to do.
 *
 * Info deliberately does not announce as an alert: a screen reader user opening their
 * own watch-only wallet does not need an alarm for a fact they arranged themselves.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import { useHelp } from '@/src/contexts/HelpContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { HelpTopicId } from '@/src/lib/help-topics';
import {
    alpha,
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export type InlineNoticeTone = 'info' | 'warning' | 'error';

interface InlineNoticeProps {
    tone: InlineNoticeTone;
    text: string;
    /** Defaults by tone; a mark appears only with helpTopic: it promises an explanation. */
    icon?: IconName;
    /**
     * The explanation behind the notice. No second icon ever: the notice's own (!)
     * is the one mark, and the whole notice becomes the door — a tap opens the topic.
     */
    helpTopic?: HelpTopicId;
    /** Sits after the text — never a HelpHint: pass `helpTopic` for those. */
    trailing?: React.ReactNode;
    testID?: string;
}

export function InlineNotice({ tone, text, icon, helpTopic, trailing, testID }: InlineNoticeProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { showHelp } = useHelp();

    const painted = {
        info: {
            background: colors.accent.primary + alpha.tint,
            icon: colors.accent.subtle,
            ink: colors.accent.subtle,
        },
        warning: {
            background: colors.status.warning + alpha.tint,
            icon: colors.status.warning,
            ink: colors.text.primary,
        },
        error: {
            background: colors.status.error + alpha.tint,
            icon: colors.status.error,
            ink: colors.status.error,
        },
    }[tone];

    const noticeIcon = icon ?? (tone === 'info' ? 'info' : 'warning');
    // A mark promises an explanation. Plain status text must not look tappable.
    const body = (
        <>
            <Text style={[s.text, { color: painted.ink }]}>{text}</Text>
            {trailing}
            {helpTopic && <Icon name={noticeIcon} role="inline" color={painted.icon} />}
        </>
    );

    if (helpTopic) {
        return (
            <TouchableOpacity
                style={[s.row, s.interactive, { backgroundColor: painted.background }]}
                onPress={() => showHelp(helpTopic)}
                accessibilityRole="button"
                accessibilityLabel={text}
                accessibilityHint="Opens the explanation"
                testID={testID}
            >
                {body}
            </TouchableOpacity>
        );
    }

    return (
        <View
            style={[s.row, { backgroundColor: painted.background }]}
            accessibilityRole={tone === 'info' ? undefined : 'alert'}
            testID={testID}
        >
            {body}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            // The cards' own inset: a notice beside them starts its text on the same
            // left edge, not a step early.
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.sm,
            borderRadius: layout.radius.control,
        },
        interactive: {
            minHeight: componentSizes.touchTarget,
        },
        text: {
            ...textStyles(colors).label,
            flex: 1,
        },
    })
);
