import { StyleSheet } from 'react-native';
import { alpha, spacing, textStyles, borderRadius, typography, ColorPalette } from '@/src/theme';
import { memoStyles, memoStylesByValue } from '@/src/theme/styles-cache';

/**
 * Shared styles for chat components
 * Centralizes common styling patterns used across ChatMessage and ChatInterface
 */

/**
 * Chat text takes its faces from the theme like everything else, so the chat never keeps a
 * typeface of its own.
 */
export const chatFonts = {
    light: typography.fontFamily.display,
    regular: typography.fontFamily.body,
    semiBold: typography.fontFamily.semiBold,
} as const;

export const createChatTextStyles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // Label style used for "YOU" / "SAVANT" labels
        label: {
            ...textStyles(colors).label,
            letterSpacing: 0.5,
            marginBottom: spacing.xs - 2,
        },
        assistantLabel: {
            color: colors.text.secondary,
            opacity: 0.5,
            textAlign: 'left',
        },
        userLabel: {
            color: colors.accent.primary,
            opacity: 0.7,
            textAlign: 'right',
        },
        /**
         * The same face and the same weight the rest of the app reads in, so an answer here
         * is never thinner or paler than the same sentence anywhere else.
         */
        body: {
            fontFamily: chatFonts.regular,
            lineHeight: 18,
            color: colors.text.primary,
        },
        /**
         * Ink, not accent. Written in the accent the reply read as a link, which on this
         * screen is a lie: the accent means "this answers to a finger" everywhere else, and
         * a question you already asked does not.
         */
        /**
         * A wash, not a fill.
         *
         * Solid accent clears contrast in both themes, but it does not weigh the same in
         * them: against the page that fill stands at 4.6 on light and 9.4 on dark, so the
         * dark theme would shout a paragraph the light theme merely marks. At a fifth of the
         * accent both come out at 1.3 and 1.6 — present, quiet, and the same design in both.
         */
        userBubble: {
            backgroundColor: colors.accent.primary + alpha.soft,
            paddingHorizontal: spacing.md,
            paddingTop: spacing.sm,
            // No bottom padding of its own: every message ends in a markdown block
            // that already carries a bottom margin (a paragraph's is exactly the top
            // padding), and adding both stacked them into a lopsided bubble.
            paddingBottom: 0,
        },
        /**
         * The answer's ground: the same step a row takes everywhere else in the app, so the
         * reply reads as a surface without competing with the question beside it.
         */
        assistantBubble: {
            backgroundColor: colors.background.tertiary,
            paddingHorizontal: spacing.md,
            paddingTop: spacing.sm,
            // Same as the question's: the last block's margin is the bottom padding.
            paddingBottom: 0,
        },
        // Metadata text (tools used, etc.)
        metadata: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            opacity: 0.7,
        },
    })
);

// Common container styles (these don't need colors)
export const chatContainerStyles = StyleSheet.create({
    messageContainer: {
        marginVertical: spacing.xs + 2,
        width: '100%',
    },
    userContainer: {
        alignItems: 'flex-end',
    },
    assistantContainer: {
        alignItems: 'flex-start',
    },
    // Content wrapper (max width for readability)
    content: {
        maxWidth: '85%',
    },
    // Progress wrapper (matches message container styling)
    progressWrapper: {
        marginVertical: spacing.xs + 2,
        alignItems: 'flex-start',
    },
});

export const createMarkdownStyles = memoStylesByValue((colors: any, _isUser: boolean) =>
    StyleSheet.create({
        body: {
            ...textStyles(colors).caption,
            // Ink in both cases, and ragged-right in both: the wash and the side place the
            // reply, so the words do not have to. Right-aligned prose is harder to read,
            // and a question is prose.
            color: colors.text.primary,
            textAlign: 'left',
        },
        paragraph: {
            marginTop: 0,
            marginBottom: spacing.sm,
        },
        strong: {
            fontFamily: chatFonts.semiBold,
        },
        em: {
            fontStyle: 'italic',
        },
        link: {
            color: colors.accent.primary,
            textDecorationLine: 'underline',
        },
        code_inline: {
            backgroundColor: colors.background.secondary,
            color: colors.accent.primary,
            fontFamily: chatFonts.regular,
            paddingHorizontal: spacing.xs,
            paddingVertical: 2,
            borderRadius: borderRadius.sm,
        },
        code_block: {
            backgroundColor: colors.background.secondary,
            color: colors.text.primary,
            fontFamily: chatFonts.regular,
            padding: spacing.sm,
            borderRadius: borderRadius.sm,
            marginVertical: spacing.xs,
        },
        fence: {
            backgroundColor: colors.background.secondary,
            color: colors.text.primary,
            fontFamily: chatFonts.regular,
            padding: spacing.sm,
            borderRadius: borderRadius.sm,
            marginVertical: spacing.xs,
        },
        bullet_list: {
            marginVertical: spacing.xs,
        },
        ordered_list: {
            marginVertical: spacing.xs,
        },
        list_item: {
            marginVertical: 2,
        },
        heading1: {
            ...textStyles(colors).h3,
            fontFamily: chatFonts.semiBold,
            marginTop: spacing.sm,
            marginBottom: spacing.xs,
        },
        heading2: {
            ...textStyles(colors).bodyLarge,
            fontFamily: chatFonts.semiBold,
            marginTop: spacing.sm,
            marginBottom: spacing.xs,
        },
        heading3: {
            ...textStyles(colors).body,
            fontFamily: chatFonts.semiBold,
            marginTop: spacing.xs,
            marginBottom: spacing.xs,
        },
        blockquote: {
            backgroundColor: colors.background.secondary,
            borderLeftColor: colors.accent.primary,
            borderLeftWidth: 3,
            paddingLeft: spacing.sm,
            paddingVertical: spacing.xs,
            marginVertical: spacing.xs,
        },
        hr: {
            backgroundColor: colors.separator.line,
            height: 1,
            marginVertical: spacing.sm,
        },
        table: {
            borderWidth: 1,
            borderColor: colors.text.secondary,
            marginVertical: spacing.xs,
        },
        thead: {
            backgroundColor: colors.background.secondary,
        },
        th: {
            padding: spacing.xs,
            borderWidth: 1,
            borderColor: colors.text.secondary,
        },
        td: {
            padding: spacing.xs,
            borderWidth: 1,
            borderColor: colors.text.secondary,
        },
    })
);
