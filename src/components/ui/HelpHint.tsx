/**
 * The `(?)` next to a label, or the `(!)` next to something that can cost the user their money.
 *
 * This is how the app explains itself. Anything longer than a line of guidance belongs in
 * `help-topics.ts` behind one of these, not as a paragraph wedged between the controls — the
 * explanation stays one tap away, and the screen stays about the thing the user came to do.
 */
import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Icon } from '@/src/components/icons';
import { useHelp } from '@/src/contexts/HelpContext';
import { helpTopic, type HelpTone, type HelpTopicId } from '@/src/lib/help-topics';
import { componentSizes, iconSizes, spacing, useTheme } from '@/src/theme';

interface HelpHintProps {
    topic: HelpTopicId;
    /**
     * Draws a warning topic's glyph in the quiet hint colour. For rows where the
     * setting itself is neutral and only the explanation carries the warning — the
     * panel behind the tap still opens in full warning dress.
     */
    quiet?: boolean;
    /**
     * Always the question glyph, whatever the topic's tone — for a hint inside a
     * container that already wears the warning, where a second (!) would stutter.
     */
    glyph?: 'tone' | 'question';
}

export function HelpHint({ topic, quiet = false, glyph = 'tone' }: HelpHintProps) {
    const { showHelp } = useHelp();
    const { tone, title } = helpTopic(topic);
    return (
        <HelpHintButton
            tone={tone}
            title={title}
            quiet={quiet}
            glyph={glyph}
            onPress={() => showHelp(topic)}
            testID={`help-hint-${topic}`}
        />
    );
}

/**
 * The glyph and its touch area, for an explanation opened some other way than by topic id
 * alone — one built from live figures, or one that has to put the keyboard away first. Same
 * look, same target, same label as every other hint.
 */
export function HelpHintButton({
    tone,
    title,
    quiet = false,
    glyph = 'tone',
    onPress,
    testID,
}: {
    tone: HelpTone;
    title: string;
    quiet?: boolean;
    glyph?: 'tone' | 'question';
    onPress: () => void;
    testID?: string;
}) {
    const { colors } = useTheme();

    // Every (?) and (!) is one size, beside any text; the tappable area is a finger's.
    const slop = Math.max(0, Math.round((componentSizes.touchTarget - iconSizes.inline) / 2));

    return (
        <TouchableOpacity
            style={styles.hint}
            hitSlop={{ top: slop, bottom: slop, left: slop, right: slop }}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={`About ${title.toLowerCase()}`}
            testID={testID}
        >
            <Icon
                name={glyph === 'tone' && tone === 'warning' ? 'warning' : 'help'}
                role="inline"
                color={tone === 'warning' && !quiet ? colors.status.warning : colors.text.tertiary}
            />
        </TouchableOpacity>
    );
}

const HINT_PADDING = spacing.xs;

const styles = StyleSheet.create({ hint: { paddingHorizontal: HINT_PADDING } });
