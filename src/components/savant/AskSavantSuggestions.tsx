/**
 * The chips over the open Ask Savant field: Savant's own page first — the way in when
 * there is no question yet — then the screen's ready questions, each sent on a tap.
 *
 * The row scrolls sideways past the screen's gutter, and taps land without taking the
 * keyboard down first: a chip that dismissed the keyboard would unmount itself before
 * its press arrived.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { helpTopic } from '@/src/lib/help-topics';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import {
    askSavantSuggestionQuestion,
    askSavantSuggestions,
    type AskSavantScreen,
    type AskSavantSubnet,
} from '@/src/lib/ask-savant';
import {
    chromeLabelProps,
    type ColorPalette,
    commandDress,
    type ModeLayout,
    spacing,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface AskSavantSuggestionsProps {
    screen: AskSavantScreen;
    /** The subnet the screen is about, as it was when the field opened. */
    subnet: AskSavantSubnet | null;
    onAsk: (question: string) => void;
    onOpenSavant: () => void;
    /** The (?) after the chips: what can be typed here besides a question. */
    onShowCommands: () => void;
}

export function AskSavantSuggestions({
    screen,
    subnet,
    onAsk,
    onOpenSavant,
    onShowCommands,
}: AskSavantSuggestionsProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { address } = useWallet();
    const s = styles(colors, layout);

    const commands = helpTopic('savant-commands');

    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            style={s.row}
            contentContainerStyle={s.content}
            testID="AskSavantSuggestions"
        >
            <TouchableOpacity
                style={s.chip}
                onPress={onOpenSavant}
                accessibilityRole="button"
                accessibilityLabel="Open Savant"
                testID="AskSavantSuggestion-savant"
            >
                <Icon name="savant" role="inline" color={colors.accent.primary} />
                <Text style={s.label} {...chromeLabelProps}>
                    Savant
                </Text>
            </TouchableOpacity>
            {askSavantSuggestions(screen, subnet).map((suggestion, index) => {
                const question = askSavantSuggestionQuestion(suggestion, address);
                if (!question) return null;
                return (
                    <TouchableOpacity
                        key={suggestion.label}
                        style={s.chip}
                        onPress={() => onAsk(question)}
                        accessibilityRole="button"
                        accessibilityLabel={suggestion.label}
                        accessibilityHint="Sends this question to Savant and opens the chat"
                        testID={`AskSavantSuggestion-${index}`}
                    >
                        <Text style={s.label} {...chromeLabelProps}>
                            {suggestion.label}
                        </Text>
                    </TouchableOpacity>
                );
            })}
            {/* Last in the row, dressed as the chips are: what can be typed here besides a
                question. Its mark says it explains rather than asks. */}
            <TouchableOpacity
                style={s.chip}
                onPress={onShowCommands}
                accessibilityRole="button"
                accessibilityLabel={`About ${commands.title.toLowerCase()}`}
                testID="help-hint-savant-commands"
            >
                <Icon name="help" role="inline" color={colors.accent.primary} />
            </TouchableOpacity>
        </ScrollView>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // Out to the screen's edges, so a chip scrolls off the glass rather than into
        // the gutter; the content puts the gutter back at both ends.
        row: {
            marginHorizontal: -layout.screenPadding,
            marginBottom: spacing.sm,
            flexGrow: 0,
        },
        content: {
            paddingHorizontal: layout.screenPadding,
            gap: spacing.sm,
        },
        chip: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm,
            borderRadius: layout.radius.pill,
            // A ready question is a command — one tap asks it — so it wears the command
            // dress the swap's share chips and MAX wear.
            ...commandDress(colors).fill,
        },
        label: commandDress(colors).label,
    })
);
