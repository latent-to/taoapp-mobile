import React, { memo, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Markdown from 'react-native-markdown-display';
import { useTheme, spacing, touchHitSlopIconButton, type ModeLayout } from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { truncateAddressesInText } from '@/src/lib/address-format';
import type { MCPMessage } from '@/src/types';
import {
    injectSubnetMarkdownLinks,
    createSavantMarkdownOnLinkPress,
} from '@/src/lib/savant-subnet-links';
import { TypewriterText } from './TypewriterText';
import { chatContainerStyles, createChatTextStyles, createMarkdownStyles } from './chatStyles';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface ChatMessageProps {
    message: MCPMessage;
    onCopy?: (content: string) => void;
    onShare?: (messageId: string) => void;
    /** When set, "Subnet N" / "SN N" in assistant text become links to subnet detail. */
    onSubnetLinkPress?: (netuid: number) => void | Promise<void>;
}

function ChatMessageComponent({ message, onCopy, onShare, onSubnetLinkPress }: ChatMessageProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const chatTextStyles = createChatTextStyles(colors);
    const isUser = message.role === 'user';
    const shouldAnimate = message.isStreaming && !message.isComplete;
    const showActions = !isUser && message.isComplete && !shouldAnimate;

    const [copiedFeedback, setCopiedFeedback] = useState(false);

    const handleCopy = () => {
        onCopy?.(message.content);
        setCopiedFeedback(true);
        setTimeout(() => setCopiedFeedback(false), 1500);
    };

    // Markdown styles for completed messages
    const markdownStyles = createMarkdownStyles(colors, isUser);

    const onLinkPress = useMemo(
        () => createSavantMarkdownOnLinkPress(colors, onSubnetLinkPress),
        [colors, onSubnetLinkPress]
    );

    const markdownBody = useMemo(() => {
        // The question as asked may quote a full address (Savant needs all 48 to look
        // it up); the bubble writes it the way the rest of the app does.
        if (isUser) return truncateAddressesInText(message.content);
        if (!onSubnetLinkPress) return message.content;
        return injectSubnetMarkdownLinks(message.content);
    }, [isUser, message.content, onSubnetLinkPress]);

    return (
        <View
            style={[
                chatContainerStyles.messageContainer,
                isUser ? chatContainerStyles.userContainer : chatContainerStyles.assistantContainer,
            ]}
        >
            <Text
                style={[
                    chatTextStyles.label,
                    isUser ? chatTextStyles.userLabel : chatTextStyles.assistantLabel,
                ]}
            >
                {isUser ? 'YOU' : 'SAVANT'}
            </Text>

            {/* Both sides carry a ground, each its own: the question a wash of the accent,
                the answer the quiet surface every other list row sits on. One side lit and
                the other bare would read as half-styled. */}
            <View
                style={[
                    chatContainerStyles.content,
                    isUser ? chatTextStyles.userBubble : chatTextStyles.assistantBubble,
                    { borderRadius: layout.radius.card },
                ]}
                accessibilityLabel={isUser ? 'You said' : 'Savant said'}
            >
                {shouldAnimate && !isUser
                    ? (() => {
                          return (
                              <TypewriterText
                                  text={message.content}
                                  isUser={isUser}
                                  onSubnetLinkPress={onSubnetLinkPress}
                              />
                          );
                      })()
                    : (() => {
                          return (
                              <Markdown style={markdownStyles} onLinkPress={onLinkPress}>
                                  {markdownBody}
                              </Markdown>
                          );
                      })()}
                {/* Which tools were called to compose the answer is not the answer, so
                    they are not printed. The metadata stays on the message for anyone
                    who needs it. */}
            </View>

            {showActions && (
                <View style={msgStyles(layout).actions}>
                    <TouchableOpacity
                        style={msgStyles(layout).actionButton}
                        onPress={handleCopy}
                        accessibilityRole="button"
                        accessibilityLabel="Copy answer"
                        hitSlop={touchHitSlopIconButton}
                    >
                        <Icon
                            name={copiedFeedback ? 'done' : 'copy'}
                            role="control"
                            color={copiedFeedback ? colors.status.success : colors.text.tertiary}
                        />
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={msgStyles(layout).actionButton}
                        onPress={() => onShare?.(message.id)}
                        accessibilityRole="button"
                        accessibilityLabel="Share conversation"
                        hitSlop={touchHitSlopIconButton}
                    >
                        <Icon name="share" role="control" color={colors.text.tertiary} />
                    </TouchableOpacity>
                </View>
            )}
        </View>
    );
}

// Only the corner depends on anything, and it depends on the app mode.
const msgStyles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({
        actions: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            marginTop: spacing.xs,
            paddingTop: spacing.xs,
        },
        actionButton: {
            padding: spacing.xs,
            borderRadius: layout.radius.control,
        },
    })
);

// Memoize component to prevent unnecessary re-renders during streaming
// Only re-render if message content, streaming state, or completion state changes
export const ChatMessage = memo(ChatMessageComponent, (prevProps, nextProps) => {
    return (
        prevProps.message.content === nextProps.message.content &&
        prevProps.message.isStreaming === nextProps.message.isStreaming &&
        prevProps.message.isComplete === nextProps.message.isComplete &&
        prevProps.message.id === nextProps.message.id &&
        prevProps.onCopy === nextProps.onCopy &&
        prevProps.onShare === nextProps.onShare &&
        prevProps.onSubnetLinkPress === nextProps.onSubnetLinkPress
    );
});
