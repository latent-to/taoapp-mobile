import React, { useState, useCallback, useRef, useEffect, useImperativeHandle } from 'react';
import {
    AccessibilityInfo,
    Alert,
    Animated,
    FlatList,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    Share,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type TextInputInstance,
} from 'react-native';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import * as Clipboard from 'expo-clipboard';
import { ChatMessage } from './ChatMessage';
import { AskSavantField } from './AskSavantField';
import { holdSavantLight } from '@/src/lib/savant-light';
import { SAVANT_CLIENT_CONTEXT } from '@/src/lib/savant-query';
import { useActionModals } from '@/src/contexts/action-modals';
import {
    accountPromptLabel,
    resolveConnectWalletDestination,
} from '@/src/lib/connect-wallet-prompt';
import {
    typography,
    alpha,
    spacing,
    textStyles,
    ColorPalette,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useToast } from '@/src/contexts/ToastContext';

import type { MCPMessage, SessionMemoryAPI } from '@/src/types';
import {
    sendChatMessage,
    createMCPSession,
    saveMCPSessionMessage,
    createShareLink,
    fetchSubnetScreener,
} from '@/src/lib/tao-api-service';
import { streamChatMessage } from '@/src/lib/mcp-client';
import { heldSubnetScreenerSnapshot } from '@/src/lib/subnet-screener-snapshot';
import { generateMessageId } from '@/src/lib/mcp-utils';
import { useNavigation } from '@react-navigation/native';
import { useWallet } from '@/src/hooks/useWallet';
import { useAuthStatus } from '../../hooks/use-auth-status';
import { getAuthTokenForAddress } from '../../lib/auth-storage';
import { isAuthenticatedForAddress } from '../../lib/auth-service';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { chatContainerStyles, createChatTextStyles } from './chatStyles';
import {
    askSavantSuggestionQuestion,
    askSavantSuggestions,
    DEFAULT_ASK_SAVANT_ORIGIN,
    type AskSavantOrigin,
} from '@/src/lib/ask-savant';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon, type IconName } from '@/src/components/icons';

interface ChatInterfaceProps {
    historyStatus?: 'loading' | 'failed';
    onRetryHistory?: () => void;
    autoSubmitQuery?: string;
    /**
     * Marks one delivery of `autoSubmitQuery`. With a nonce the question may arrive
     * mid-conversation and waits out an answer in flight; without one the query only
     * ever opens a fresh conversation.
     */
    autoSubmitNonce?: number;
    /** Called once the auto-submitted question has actually been sent. */
    onAutoSubmitConsumed?: () => void;
    onSessionCreated?: (sessionId: string) => void;
    onBack?: () => void;
    showBackButton?: boolean;
    /** Clears the conversation and returns to the opening screen. */
    onNewChat?: () => void;
    /** Shows the back chevron in the header — for the screen pushed over a Lite tab. */
    onNavigateBack?: () => void;
    /** Where Savant was opened from: the opening screen offers that place's questions. */
    suggestionOrigin?: AskSavantOrigin;
}

/**
 * The opening screen's questions: the ones the Ask Savant bar offered where Savant was
 * opened from — the same list, so the two never disagree. A question that needs an account
 * is left out without one.
 */
function SuggestedQuestions({
    origin,
    address,
    onSelectQuery,
}: {
    origin: AskSavantOrigin;
    address: string | null | undefined;
    onSelectQuery: (query: string) => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const suggestions = askSavantSuggestions(origin.screen, origin.subnet).flatMap(suggestion => {
        const question = askSavantSuggestionQuestion(suggestion, address);
        return question === null ? [] : [{ label: suggestion.label, question }];
    });

    if (suggestions.length === 0) return null;

    return (
        <View style={sampleStyles(colors, layout).container}>
            <Text style={sampleStyles(colors, layout).headerText}>Try asking:</Text>
            <View style={sampleStyles(colors, layout).list}>
                {suggestions.map(suggestion => (
                    <TouchableOpacity
                        key={suggestion.label}
                        style={sampleStyles(colors, layout).item}
                        onPress={() => onSelectQuery(suggestion.question)}
                    >
                        <Text style={sampleStyles(colors, layout).itemText} numberOfLines={2}>
                            {suggestion.label}
                        </Text>
                        <Icon name="next" role="control" color={colors.text.tertiary} />
                    </TouchableOpacity>
                ))}
            </View>
        </View>
    );
}

function createWelcomeMessage(): MCPMessage {
    return {
        id: generateMessageId(),
        role: 'assistant',
        content: 'Ask me anything about TAO...',
        timestamp: new Date(),
    };
}

function createUserMessage(content: string): MCPMessage {
    return {
        id: generateMessageId(),
        role: 'user',
        content,
        timestamp: new Date(),
    };
}

function getUserId(): string {
    const array = new Uint32Array(1);
    window.crypto.getRandomValues(array);
    const randomString = array[0].toString(36);
    return `mobile_${Date.now()}_${randomString.substring(0, 7)}`;
}

export interface ChatInterfaceHandle {
    loadMessages: (messages: MCPMessage[], sessionMemory?: SessionMemoryAPI) => void;
    clearMessages: () => void;
    setSessionId: (sessionId: string | null) => void;
    /** Puts the caret in the question field, keyboard and all. */
    focusInput: () => void;
}

export const ChatInterface = React.forwardRef<ChatInterfaceHandle, ChatInterfaceProps>(
    (
        {
            historyStatus,
            onRetryHistory,
            autoSubmitQuery,
            autoSubmitNonce,
            onAutoSubmitConsumed,
            onSessionCreated,
            onBack,
            showBackButton = false,
            onNewChat,
            onNavigateBack,
            suggestionOrigin = DEFAULT_ASK_SAVANT_ORIGIN,
        },
        ref
    ) => {
        const { colors } = useTheme();
        const layout = useModeLayout();
        const chatTextStyles = createChatTextStyles(colors);
        const navigation = useNavigation();
        const { isConnected, address, signMessage, activeWallet, wallets } = useWallet();
        const { openAccountSheet, openAddAccount } = useActionModals();
        // Signing in means signing a nonce, and a watch-only account holds no key —
        // offering the link would only lead to an error alert.
        const canSignIn =
            isConnected && activeWallet?.source !== 'viewonly' && activeWallet?.source !== 'ledger';
        const {
            authenticated,
            address: authAddress,
            authenticate,
            refresh: refreshAuth,
            logout,
        } = useAuthStatus();
        // Signed in FOR THIS ACCOUNT: a token issued to another address must neither
        // gate requests open nor ride under them (see isAuthenticatedForAddress).
        const savantAuthed = isAuthenticatedForAddress(
            { authenticated, address: authAddress },
            address
        );
        // False once this instance is replaced (the host keys the chat by address).
        // It guards the UI and the START of new requests; finishing an answered turn's
        // saves is deliberately allowed — they carry the asking address's own token.
        const aliveRef = useRef(true);
        // Aborts the in-flight stream when this instance goes away, so a dead
        // instance's XHR does not keep the radio busy.
        const streamAbortRef = useRef<AbortController | null>(null);
        useEffect(() => {
            aliveRef.current = true;
            return () => {
                aliveRef.current = false;
                streamAbortRef.current?.abort();
            };
        }, []);

        /**
         * Signing out only forgets the Savant token — the wallet stays connected. The chats
         * belong to the account on the server; they come back on the next sign-in.
         */
        const confirmSignOut = useCallback(() => {
            Alert.alert(
                'Sign out of Savant?',
                'Saved chats stay with your account and return when you sign in again.',
                [
                    { text: 'Cancel', style: 'cancel' },
                    {
                        text: 'Sign out',
                        style: 'destructive',
                        onPress: () => {
                            void logout().then(() => refreshAuth());
                        },
                    },
                ]
            );
        }, [logout, refreshAuth]);
        const { showToast } = useToast();
        const [messages, setMessages] = useState<MCPMessage[]>([createWelcomeMessage()]);
        const [isLoading, setIsLoading] = useState(false);
        // Savant thinks: its light stays on until the answer is in.
        useEffect(() => (isLoading ? holdSavantLight() : undefined), [isLoading]);
        const [error, setError] = useState<string | null>(null);
        const failedMessageRef = useRef<MCPMessage | null>(null);
        const [progressStatus, setProgressStatus] = useState<{
            type: string;
            message: string;
        } | null>(null);

        const flatListRef = useRef<FlatList>(null);
        const hasLoadedHistory = useRef(false);
        const typewriterTimeoutRef = useRef<NodeJS.Timeout | null>(null);
        /** Latest MCP session_memory snapshot for `initial_context` (matches web Savant). */
        const sessionMemoryRef = useRef<SessionMemoryAPI | null>(null);
        /** Authoritative MCP session id for requests (no useState — avoids stale closures). */
        const sessionIdRef = useRef<string | null>(null);

        // Ref to track latest messages; avoids stale closures for cross-device continuity
        const messagesRef = useRef<MCPMessage[]>([createWelcomeMessage()]);
        /** The last auto-submit nonce actually sent — set at send time, never at schedule time. */
        const lastConsumedNonceRef = useRef<number | null>(null);
        /**
         * `isLoading`, readable at timer-fire time: the auto-submit timer can land in
         * the sliver between a manual send flipping the state and the effect cleanup
         * clearing the timer, where every closure still holds the stale false — the
         * one opening for two streams to run at once.
         */
        const isLoadingRef = useRef(false);

        useEffect(() => {
            refreshAuth();
        }, [isConnected, address, refreshAuth]);

        // Keep messagesRef in sync with state to ensure handleSendMessage always has latest messages
        useEffect(() => {
            messagesRef.current = messages;
        }, [messages]);

        useEffect(() => {
            return () => {
                if (typewriterTimeoutRef.current) {
                    clearTimeout(typewriterTimeoutRef.current);
                }
            };
        }, []);

        const inputRef = useRef<TextInputInstance>(null);

        useImperativeHandle(ref, () => ({
            loadMessages: (newMessages: MCPMessage[], sessionMemory?: SessionMemoryAPI) => {
                failedMessageRef.current = null;
                setError(null);
                // Update ref immediately to avoid stale closures; critical for cross-device continuity
                messagesRef.current = newMessages;
                sessionMemoryRef.current = sessionMemory || null;
                setMessages(newMessages);
            },
            clearMessages: () => {
                failedMessageRef.current = null;
                const welcomeMsg = createWelcomeMessage();
                messagesRef.current = [welcomeMsg];
                sessionMemoryRef.current = null;
                sessionIdRef.current = null;
                setMessages([welcomeMsg]);
                setError(null);
                hasLoadedHistory.current = false;
            },
            setSessionId: (id: string | null) => {
                sessionIdRef.current = id;
            },
            focusInput: () => inputRef.current?.focus(),
        }));

        useEffect(() => {
            if (messages.length > 0) {
                setTimeout(() => {
                    flatListRef.current?.scrollToEnd({ animated: true });
                }, 100);
            }
        }, [messages.length]);

        const handleAuthenticate = useCallback(async () => {
            if (activeWallet?.source === 'ledger') {
                Alert.alert(
                    'Sign-in unavailable',
                    'Ledger message signing is not supported. You can chat without signing in.'
                );
                return;
            }
            if (!isConnected || !address || !signMessage) {
                Alert.alert(
                    wallets.length > 0 ? 'No account chosen' : 'No account yet',
                    'Choose or add an account to sign in and save your chat history.',
                    [
                        { text: 'Cancel', style: 'cancel' },
                        {
                            text: accountPromptLabel(wallets.length),
                            onPress: () =>
                                resolveConnectWalletDestination(wallets.length) === 'add'
                                    ? openAddAccount()
                                    : openAccountSheet(),
                        },
                    ]
                );
                return;
            }

            // The header hides the sign-in link for watch-only accounts; any other way
            // here is answered with the reason instead of the signer's raw error.
            if (activeWallet?.source === 'viewonly') {
                Alert.alert(
                    'Watch-Only Account',
                    'Signing in requires a signature, and a watch-only account has no key. Switch to an account you own to save your chat history.',
                    [{ text: 'OK' }]
                );
                return;
            }

            try {
                await authenticate(address, signMessage);
            } catch (err) {
                // A sign-in confirmed or failed after this chat was replaced belongs to
                // nobody: no alerts, and no Try Again that would sign the OLD address.
                if (!aliveRef.current) return;
                // The account signs inside the app: there is no wallet session or relay to
                // lose, so a failure is the sign-in's own — say what it was, offer it again.
                const errorMessage =
                    err instanceof Error ? err.message : 'Something went wrong while signing in.';
                Alert.alert('Sign-in failed', errorMessage, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Try again', onPress: handleAuthenticate },
                ]);
            }
        }, [
            isConnected,
            address,
            signMessage,
            activeWallet,
            authenticate,
            wallets.length,
            openAddAccount,
            openAccountSheet,
        ]);

        const getOrCreateSession = useCallback(
            async (
                userQuery: string,
                sessionMemory?: SessionMemoryAPI,
                capturedToken?: string | null
            ): Promise<string> => {
                if (!savantAuthed) {
                    throw new Error('User not authenticated');
                }

                if (sessionIdRef.current) {
                    return sessionIdRef.current;
                }

                try {
                    if (!address) {
                        throw new Error('No wallet address available');
                    }

                    const session = await createMCPSession(
                        {
                            wallet_address: address,
                            user_query: userQuery,
                            session_memory: sessionMemory,
                        },
                        capturedToken
                    );
                    // The ref always: the session now exists on the server, and the
                    // turn that created it must be saved into it even if this instance
                    // was replaced mid-answer — otherwise the server keeps an orphan
                    // and the user's turn is lost. Only the PARENT must not hear about
                    // a dead instance's session (it would yank the UI).
                    sessionIdRef.current = session.session_id;
                    if (aliveRef.current) onSessionCreated?.(session.session_id);
                    return session.session_id;
                } catch (error) {
                    throw error;
                }
            },
            [savantAuthed, onSessionCreated, address]
        );

        const handleSendMessage = useCallback(
            async (content: string, retryMessage?: MCPMessage) => {
                // The ref closes the door the closure leaves ajar: a stale `isLoading`
                // must never let a second stream start.
                if (
                    !content.trim() ||
                    historyStatus ||
                    !aliveRef.current ||
                    isLoading ||
                    isLoadingRef.current
                )
                    return;

                // The turn belongs to the account that asked: late saves use ITS token,
                // never "whoever is active by then". The token itself is captured below
                // at ask time — the slot holds one token, and another account signing in
                // mid-answer must not strand this turn's save.
                const turnAddress = address;
                let turnToken: string | null = null;

                if (savantAuthed) {
                    const token = await getAuthTokenForAddress(address);
                    if (!token) {
                        await refreshAuth();
                        if (!aliveRef.current) return;

                        Alert.alert(
                            'Session Expired',
                            activeWallet?.source === 'ledger'
                                ? 'Ledger sign-in is unavailable. Continue without saving.'
                                : 'Your authentication has expired. Please sign in again to continue saving your chat history.',
                            [
                                ...(canSignIn
                                    ? [{ text: 'Sign In', onPress: handleAuthenticate }]
                                    : []),
                                {
                                    text: 'Continue Without Saving',
                                    style: 'cancel',
                                },
                            ]
                        );
                        return;
                    }
                }

                // Authentication may have awaited while another send or unmount won.
                if (!aliveRef.current || isLoadingRef.current) return;
                // A delayed Retry must still own the failed question after authentication.
                if (retryMessage && failedMessageRef.current !== retryMessage) return;
                const userMessage = retryMessage ?? createUserMessage(content);
                const previousMessages = messagesRef.current.filter(
                    message => message.id !== userMessage.id
                );
                failedMessageRef.current = null;

                /**
                 * The whole turn, persisted with the asking account's own token. Runs to
                 * completion even if this instance was replaced mid-answer: the question
                 * was asked and answered — losing it (and leaving an orphan session on
                 * the server) is worse than a background write. Only UI is instance-bound.
                 */
                const saveTurn = async (answer: {
                    content: string;
                    modelUsed?: string;
                    toolsUsed?: string[];
                    paramsUsed?: object[];
                }) => {
                    if (!savantAuthed) return;
                    try {
                        const currentSessionId = await getOrCreateSession(
                            userMessage.content,
                            sessionMemoryRef.current || undefined,
                            turnToken
                        );
                        await saveMCPSessionMessage(
                            {
                                session_id: currentSessionId,
                                wallet_address: turnAddress!,
                                content: userMessage.content,
                                role: 'user',
                            },
                            turnToken
                        );
                        await saveMCPSessionMessage(
                            {
                                session_id: currentSessionId,
                                wallet_address: turnAddress!,
                                content: answer.content,
                                role: 'assistant',
                                model_used: answer.modelUsed || '',
                                tools_used: answer.toolsUsed || [],
                                params_used: answer.paramsUsed || [],
                            },
                            turnToken
                        );
                    } catch (_) {
                        // Ignore session save errors
                    }
                };

                messagesRef.current = [...previousMessages, userMessage];
                setMessages(messagesRef.current);
                isLoadingRef.current = true;
                setIsLoading(true);
                setError(null);

                setTimeout(() => {
                    flatListRef.current?.scrollToEnd({ animated: true });
                }, 50);

                // Create placeholder assistant message for streaming
                const assistantMessageId = generateMessageId();
                const assistantMessage: MCPMessage = {
                    id: assistantMessageId,
                    role: 'assistant',
                    content: '',
                    timestamp: new Date(),
                    isStreaming: true,
                    isComplete: false,
                };

                try {
                    const userId = isConnected && address ? address : getUserId();

                    const rollingWindowMessages = previousMessages
                        .filter(m => m.role === 'user' || m.role === 'assistant')
                        .slice(-10)
                        .map(m => ({
                            role: m.role === 'assistant' ? 'savant' : m.role,
                            content: m.content,
                        }));

                    let authHeader: string | undefined;
                    if (savantAuthed) {
                        const token = await getAuthTokenForAddress(turnAddress);
                        if (!aliveRef.current) return;
                        // Captured once for the whole turn: the stream AND the late
                        // save ride this very token, whatever the slot holds by then.
                        turnToken = token;
                        authHeader = token ? `Bearer ${token}` : undefined;
                    }

                    // Always send initial_context.messages so the server can rebuild its
                    // rolling window even when session_memory is empty (sessions created
                    // before memory persistence was wired). Only include session_memory
                    // when it has meaningful data (turn_count > 0).
                    const hasUsableMemory =
                        sessionMemoryRef.current !== null &&
                        (sessionMemoryRef.current.turn_count ?? 0) > 0;
                    const initialContext =
                        rollingWindowMessages.length > 0
                            ? {
                                  messages: rollingWindowMessages,
                                  session_memory: hasUsableMemory
                                      ? (sessionMemoryRef.current ?? undefined)
                                      : undefined,
                              }
                            : undefined;

                    // Try streaming first
                    let streamingWorked = false;
                    try {
                        // Keep loading indicator visible during API call
                        // We'll hide it when we get the response

                        streamAbortRef.current = new AbortController();
                        const streamResult = await streamChatMessage(
                            {
                                // The question exactly as typed; the audience rides
                                // client_context (see savant-query).
                                query: content,
                                user_id: userId,
                                session_id: sessionIdRef.current ?? undefined,
                                auth_token: authHeader,
                                initial_context: initialContext,
                                client_context: SAVANT_CLIENT_CONTEXT,
                            },
                            (type, message) => {
                                // Show real-time progress updates (filter out data events)
                                if (type !== 'keepalive' && type !== 'result' && type !== 'token') {
                                    setProgressStatus({ type, message });
                                }
                            },
                            streamAbortRef.current.signal
                        );

                        if (streamResult.success && streamResult.data) {
                            const fullContent = streamResult.data.content;

                            if (streamResult.data.metadata?.sessionMemory) {
                                sessionMemoryRef.current = streamResult.data.metadata
                                    .sessionMemory as SessionMemoryAPI;
                            }

                            // An answered question never re-asks: even a replaced
                            // instance must not fall through to the fallback request.
                            streamingWorked = true;

                            if (aliveRef.current) {
                                setMessages(prev => [...prev, assistantMessage]);
                                isLoadingRef.current = false;
                                setIsLoading(false);
                                setProgressStatus(null);

                                // Full content with isStreaming=true so TypewriterText animates it
                                setMessages(prev =>
                                    prev.map(msg =>
                                        msg.id === assistantMessageId
                                            ? {
                                                  ...msg,
                                                  content: fullContent,
                                                  metadata: streamResult.data!.metadata,
                                                  isStreaming: true,
                                                  isComplete: false,
                                              }
                                            : msg
                                    )
                                );

                                // Typewriter duration (7ms per character) + small buffer
                                const typewriterDuration = fullContent.length * 7 + 500;

                                if (typewriterTimeoutRef.current) {
                                    clearTimeout(typewriterTimeoutRef.current);
                                }

                                typewriterTimeoutRef.current = setTimeout(() => {
                                    setMessages(prev =>
                                        prev.map(msg =>
                                            msg.id === assistantMessageId
                                                ? { ...msg, isStreaming: false, isComplete: true }
                                                : msg
                                        )
                                    );
                                    typewriterTimeoutRef.current = null;
                                }, typewriterDuration);
                            }

                            await saveTurn({
                                content: streamResult.data.content,
                                modelUsed: streamResult.data.metadata?.modelUsed,
                                toolsUsed: streamResult.data.metadata?.toolsUsed,
                                paramsUsed: streamResult.data.metadata?.paramsUsed,
                            });
                        }
                    } catch (streamErr) {
                        if (!aliveRef.current) return;
                        console.log('Streaming not available, falling back to non-streaming API');
                        streamingWorked = false;

                        setMessages(prev => prev.filter(msg => msg.id !== assistantMessageId));

                        setIsLoading(true);
                        setProgressStatus(null);
                    }

                    if (!streamingWorked) {
                        // A NEW request may only start from a living instance.
                        if (!aliveRef.current) return;
                        const result = await sendChatMessage(userId, content, {
                            session_id: sessionIdRef.current ?? undefined,
                            auth_token: authHeader,
                            initial_context: initialContext,
                            client_context: SAVANT_CLIENT_CONTEXT,
                        });

                        if (result.success && result.data) {
                            const completedMessage: MCPMessage = {
                                ...result.data,
                                isStreaming: false,
                                isComplete: true,
                            };

                            if (aliveRef.current) {
                                setMessages(prev => [...prev, completedMessage]);
                            }

                            await saveTurn({
                                content: completedMessage.content,
                                modelUsed: completedMessage.metadata?.modelUsed,
                                toolsUsed: completedMessage.metadata?.toolsUsed,
                                paramsUsed: completedMessage.metadata?.paramsUsed,
                            });
                        } else {
                            throw new Error(
                                'Something went wrong while getting a response from Savant'
                            );
                        }
                    }
                } catch (err) {
                    if (!aliveRef.current) return;
                    console.error('Chat error:', err);
                    // A new failure owns a fresh Retry identity, even for the same question.
                    failedMessageRef.current = { ...userMessage };
                    setError(
                        err instanceof Error
                            ? err.message
                            : 'An error occurred while getting a response. Please try again.'
                    );
                    // Keep the exact failed question visible and available to Retry.
                } finally {
                    isLoadingRef.current = false;
                    setIsLoading(false);
                    setProgressStatus(null);
                }
            },
            [
                isLoading,
                historyStatus,
                isConnected,
                address,
                savantAuthed,
                getOrCreateSession,
                onSessionCreated,
                refreshAuth,
                handleAuthenticate,
                canSignIn,
                activeWallet?.source,
            ]
        );

        /**
         * A question handed in from outside the conversation. With a nonce (the Ask Savant
         * bar) each nonce is one delivery: it may arrive mid-conversation, and while an
         * answer is still in flight the effect waits for `isLoading` to clear instead of
         * letting handleSendMessage's guard drop the question. The nonce is marked consumed
         * at send time, not schedule time, so a timer cancelled by a re-render never eats a
         * delivery. Without a nonce the original contract holds: submit only into a fresh
         * conversation.
         */
        useEffect(() => {
            if (!autoSubmitQuery || historyStatus) return;
            const hasNonce = autoSubmitNonce !== undefined;
            if (hasNonce && (lastConsumedNonceRef.current === autoSubmitNonce || isLoading)) {
                return;
            }
            if (!hasNonce && messages.length !== 1) return;
            const timer = setTimeout(() => {
                if (hasNonce) {
                    if (lastConsumedNonceRef.current === autoSubmitNonce) return;
                    // Checked at fire time through the ref: a manual send in the last
                    // instant leaves the delivery unconsumed for the next quiet moment
                    // instead of racing it.
                    if (isLoadingRef.current) return;
                    lastConsumedNonceRef.current = autoSubmitNonce!;
                    onAutoSubmitConsumed?.();
                    // The submit tore the user away from another screen; say what happened.
                    AccessibilityInfo.announceForAccessibility('Asking Savant…');
                }
                void handleSendMessage(autoSubmitQuery);
            }, 500);
            return () => clearTimeout(timer);
        }, [
            autoSubmitQuery,
            autoSubmitNonce,
            historyStatus,
            isLoading,
            messages.length,
            handleSendMessage,
            onAutoSubmitConsumed,
        ]);

        const handleRetry = useCallback(() => {
            const failed = failedMessageRef.current;
            if (failed) void handleSendMessage(failed.content, failed);
        }, [handleSendMessage]);

        const handleCopyMessage = useCallback(
            async (content: string) => {
                await Clipboard.setStringAsync(content);
                showToast('Copied to clipboard', { type: 'success' });
            },
            [showToast]
        );

        const isSharingRef = useRef(false);

        const handleSubnetLinkPress = useCallback(
            async (netuid: number) => {
                try {
                    // The app usually holds the screener already; download only on a miss.
                    const subnetData =
                        heldSubnetScreenerSnapshot().find(s => s.netuid === netuid) ??
                        (await fetchSubnetScreener()).find(s => s.netuid === netuid);
                    if (subnetData) {
                        (navigation as any).navigate('SubnetDetail', { subnetData });
                    } else {
                        showToast('Subnet not found', { type: 'error' });
                    }
                } catch (error) {
                    console.error('[ChatInterface] Failed to open subnet from Savant link:', error);
                    showToast('Could not load subnet', { type: 'error' });
                }
            },
            [navigation, showToast]
        );

        const handleShareMessage = useCallback(
            async (messageId: string) => {
                if (isSharingRef.current) return;
                isSharingRef.current = true;
                try {
                    if (savantAuthed && sessionIdRef.current) {
                        const response = await createShareLink({
                            session_id: sessionIdRef.current,
                            address: address!,
                        });
                        const shareUrl = `https://tao.app/savant/share/${response.share_id}`;
                        // The system sheet, so the link can go anywhere — the clipboard is
                        // one of its rows, not the whole feature.
                        await Share.share(
                            Platform.OS === 'ios' ? { url: shareUrl } : { message: shareUrl }
                        );
                    } else {
                        // Find the user message that preceded this assistant message
                        const msgList = messagesRef.current;
                        const msgIdx = msgList.findIndex(m => m.id === messageId);
                        const precedingUser =
                            msgIdx > 0
                                ? [...msgList]
                                      .slice(0, msgIdx)
                                      .reverse()
                                      .find(m => m.role === 'user')
                                : null;
                        const query = precedingUser?.content ?? '';
                        const shareUrl = `https://tao.app/savant?q=${encodeURIComponent(query)}`;
                        await Share.share(
                            Platform.OS === 'ios' ? { url: shareUrl } : { message: shareUrl }
                        );
                    }
                } catch (error) {
                    console.error('[ChatInterface] Error sharing message:', error);
                    showToast('Failed to create share link', { type: 'error' });
                } finally {
                    isSharingRef.current = false;
                }
            },
            [savantAuthed, showToast]
        );

        const renderMessage = useCallback(
            ({ item }: { item: MCPMessage }) => (
                <ChatMessage
                    message={item}
                    onCopy={handleCopyMessage}
                    onShare={handleShareMessage}
                    onSubnetLinkPress={handleSubnetLinkPress}
                />
            ),
            [handleCopyMessage, handleShareMessage, handleSubnetLinkPress]
        );

        const getProgressIconName = (type: string): IconName => {
            switch (type) {
                case 'acknowledgment':
                    return 'savant';
                case 'classify':
                    return 'search';
                case 'planning':
                    return 'planning';
                case 'tools_selected':
                    return 'tool';
                case 'tool_start':
                    return 'working';
                case 'tool_complete':
                    return 'success';
                case 'tool_error':
                    return 'failure';
                case 'generating':
                    return 'savant';
                case 'complete':
                    return 'done';
                case 'progress':
                    return 'retry';
                default:
                    return 'waiting';
            }
        };

        const spinValue = useRef(new Animated.Value(0)).current;
        const reducedMotion = useReducedMotion();

        useEffect(() => {
            // Static under Reduce Motion or when idle. Animated.loop, never a
            // self-calling .start callback: stopAnimation() completes such a callback
            // and it spins up ANOTHER unbounded loop — the leak LoadingSpinner fixed.
            if (!isLoading || reducedMotion) {
                spinValue.setValue(0);
                return;
            }
            const animation = Animated.loop(
                Animated.timing(spinValue, {
                    toValue: 1,
                    duration: 1000,
                    useNativeDriver: true,
                })
            );
            animation.start();
            return () => {
                animation.stop();
                spinValue.setValue(0);
            };
        }, [isLoading, spinValue, reducedMotion]);

        const spinInterpolation = spinValue.interpolate({
            inputRange: [0, 1],
            outputRange: ['0deg', '360deg'],
        });

        const renderFooter = useCallback(() => {
            const { colors } = useTheme();
            const layout = useModeLayout();
            return (
                <View style={styles(colors, layout).loader}>
                    {isLoading && (
                        <View style={chatContainerStyles.progressWrapper}>
                            <Text style={[chatTextStyles.label, chatTextStyles.assistantLabel]}>
                                SAVANT
                            </Text>
                            <View style={styles(colors, layout).progressContent}>
                                <Animated.View
                                    style={{ transform: [{ rotate: spinInterpolation }] }}
                                >
                                    <Icon
                                        name={
                                            progressStatus
                                                ? getProgressIconName(progressStatus.type)
                                                : 'retry'
                                        }
                                        role="inline"
                                        color={colors.text.secondary}
                                    />
                                </Animated.View>
                                <Text style={chatTextStyles.body}>
                                    {progressStatus?.message || 'Thinking...'}
                                </Text>
                            </View>
                        </View>
                    )}
                    {error && (
                        <View style={styles(colors, layout).errorContainer}>
                            <Text style={styles(colors, layout).errorText}>{error}</Text>
                            <TouchableOpacity
                                onPress={handleRetry}
                                accessibilityRole="button"
                                accessibilityLabel="Retry failed question"
                                style={styles(colors, layout).retryButton}
                            >
                                <Text style={styles(colors, layout).retryButtonText}>Retry</Text>
                            </TouchableOpacity>
                        </View>
                    )}
                </View>
            );
        }, [isLoading, error, handleRetry, progressStatus, spinInterpolation]);

        /**
         * KeyboardAvoidingView's offset is, per its contract, the distance from the top
         * of the screen to this view — which is ScreenWrapper's top padding, the same on
         * the Savant tab and pushed over the Lite tabs. It is NOT the tab bar's height:
         * that read was 13pt larger by coincidence, and every keyboard session carried
         * those 13pt as a phantom gap between the input and the keyboard.
         */
        const insets = useSafeAreaInsets();
        const keyboardVerticalOffset = insets.top + spacing.sm;

        // Welcome state: empty messages OR only one assistant welcome message
        const isWelcomeState =
            messages.length === 0 || (messages.length === 1 && messages[0].role === 'assistant');

        /* The welcome greeting is a fixed statement of what this screen does: its job is
         * to sell the capability. */

        return (
            <KeyboardAvoidingView
                style={styles(colors, layout).container}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                keyboardVerticalOffset={keyboardVerticalOffset}
                enabled={true}
            >
                <ScreenHeader
                    title="Savant"
                    testID="SavantTitle"
                    onBack={onNavigateBack}
                    actions={
                        <>
                            {/* The way back to the opening screen. It does not depend on
                                being signed in: a visitor who asked one question still needs
                                a route out of the conversation. */}
                            {(!isWelcomeState || historyStatus) && onNewChat && (
                                <HeaderIconButton
                                    testID="savant-new-chat-button"
                                    icon="compose"
                                    onPress={onNewChat}
                                    label="New chat"
                                />
                            )}
                            {/* The way to an account, as chrome rather than a banner:
                                a quiet glyph where the signed-in state keeps its own
                                controls, instead of a button pushing the input down. */}
                            {!isConnected && (
                                <HeaderIconButton
                                    testID="savant-connect-wallet"
                                    icon="log-in"
                                    onPress={() =>
                                        resolveConnectWalletDestination(wallets.length) === 'add'
                                            ? openAddAccount()
                                            : openAccountSheet()
                                    }
                                    label={accountPromptLabel(wallets.length)}
                                />
                            )}
                            {!savantAuthed && canSignIn && (
                                /* A text link where secondary actions live: an accent button
                                 * would compete with Send for the one accent the screen may
                                 * spend. */
                                <TouchableOpacity
                                    onPress={handleAuthenticate}
                                    accessibilityRole="button"
                                    accessibilityLabel="Sign in to save chats"
                                    testID="savant-sign-in"
                                >
                                    <Text style={styles(colors, layout).signInLink}>Sign in</Text>
                                </TouchableOpacity>
                            )}
                            {savantAuthed && (
                                <>
                                    {showBackButton && onBack && (
                                        <HeaderIconButton
                                            testID="savant-history-button"
                                            icon="chat-history"
                                            onPress={onBack}
                                            label="Chat history"
                                        />
                                    )}
                                    <HeaderIconButton
                                        testID="savant-signout-button"
                                        icon="log-out"
                                        onPress={confirmSignOut}
                                        label="Sign out of Savant"
                                    />
                                </>
                            )}
                        </>
                    }
                />

                {historyStatus ? (
                    <LoadingState
                        status={historyStatus}
                        loadingLabel="Loading chat…"
                        failedLabel="Could not load this chat."
                        onRetry={() => onRetryHistory?.()}
                    />
                ) : (
                    <View style={styles(colors, layout).body}>
                        {isWelcomeState && !isLoading ? (
                            <View style={centeredStyles(colors).container}>
                                <ScrollView
                                    contentContainerStyle={centeredStyles(colors).scrollContent}
                                    keyboardShouldPersistTaps="handled"
                                >
                                    <Text style={centeredStyles(colors).greeting}>
                                        Ask about the network, subnets, and your portfolio
                                    </Text>
                                    <Text style={centeredStyles(colors).greetingSub}>
                                        Savant sees the Bittensor market and your positions.
                                    </Text>

                                    <View style={centeredStyles(colors).spacerSmall} />

                                    <SuggestedQuestions
                                        origin={suggestionOrigin}
                                        address={address}
                                        onSelectQuery={handleSendMessage}
                                    />
                                </ScrollView>
                            </View>
                        ) : (
                            <View style={styles(colors, layout).list}>
                                <FlatList
                                    ref={flatListRef}
                                    data={messages}
                                    renderItem={renderMessage}
                                    keyExtractor={item => item.id}
                                    contentContainerStyle={styles(colors, layout).listContent}
                                    style={styles(colors, layout).list}
                                    ListFooterComponent={renderFooter}
                                    onContentSizeChange={() => {
                                        flatListRef.current?.scrollToEnd({ animated: true });
                                    }}
                                />
                            </View>
                        )}

                        {/* In normal flow below the flexed list, not overlaid on it — the list
                    already ends where this begins, so it needs no bottom padding.
                    The field is the shared AskSavantField: the chat and the docked bar
                    draw one control, and only what happens to the question differs. */}
                        <View
                            style={[
                                styles(colors, layout).fieldDock,
                                // Keep the field clear of the keyboard.
                                { paddingBottom: spacing.sm },
                            ]}
                        >
                            <AskSavantField
                                placeholder="Ask Savant about TAO…"
                                inputRef={inputRef}
                                onSend={handleSendMessage}
                                editable={!isLoading}
                                testID="SavantChatInput"
                                sendTestID="SavantSendButton"
                                closeTestID="SavantCloseButton"
                            />
                        </View>
                    </View>
                )}
            </KeyboardAvoidingView>
        );
    }
);

ChatInterface.displayName = 'ChatInterface';

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        body: { flex: 1 },
        // No fill of its own: it lies on the Savant screen's ground and lets its wash through.
        container: {
            flex: 1,
        },
        loader: {
            paddingVertical: spacing.sm,
        },
        progressContent: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            maxWidth: '85%',
        },
        list: {
            flex: 1,
        },
        // The screen frame owns the sides; the last message keeps clear of the input.
        listContent: {
            paddingTop: 0,
            paddingBottom: spacing.md,
        },
        // The shared field's berth; the bottom is set at render time, following the
        // keyboard.
        fieldDock: {
            paddingTop: spacing.sm,
        },
        errorContainer: {
            marginVertical: spacing.sm,
            padding: spacing.md,
            backgroundColor: colors.status.error + alpha.tint,
            borderRadius: layout.radius.card,
        },
        errorText: {
            ...textStyles(colors).body,
            color: colors.status.error,
            marginBottom: spacing.sm,
        },
        retryButton: {
            alignSelf: 'flex-start',
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.xs,
            backgroundColor: colors.accent.primary,
            borderRadius: layout.radius.control,
        },
        retryButtonText: {
            ...textStyles(colors).body,
            color: colors.background.primary,
        },
        signInLink: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.sm,
            color: colors.accent.subtle,
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xs,
        },
    })
);

const sampleStyles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            width: '100%',
            paddingVertical: spacing.md,
        },
        headerText: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            letterSpacing: 0.5,
            marginBottom: spacing.sm,
        },
        list: {
            gap: spacing.sm,
        },
        // A card's inner padding is its own, not a screen gutter: the text must never touch
        // the card's edge.
        item: {
            backgroundColor: colors.background.secondary,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            borderRadius: layout.radius.card,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        itemText: {
            ...textStyles(colors).body,
            textAlign: 'left',
            flex: 1,
        },
    })
);

const centeredStyles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: {
            flex: 1,
            width: '100%',
        },
        scrollContent: {
            // Fill the space between header and input so 'center' truly centres the
            // welcome block vertically; children keep their natural full width.
            flexGrow: 1,
            justifyContent: 'center',
        },
        greeting: {
            ...textStyles(colors).h2,
            textAlign: 'left',
            marginBottom: spacing.xs,
        },
        greetingSub: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            marginBottom: spacing.md,
        },
        spacerSmall: {
            height: spacing.xl,
        },
    })
);
