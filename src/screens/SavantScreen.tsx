import React, { useState, useCallback, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { CommonActions, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { ChatInterface, type ChatInterfaceHandle } from '@/src/components/savant';
import {
    consumePendingSavantVisit,
    DEFAULT_ASK_SAVANT_ORIGIN,
    type AskSavantOrigin,
} from '@/src/lib/ask-savant';
import { fetchMCPSessionMessages } from '@/src/lib/tao-api-service';
import { useWallet } from '@/src/hooks/useWallet';
import type { MCPMessage, SessionMemoryAPI } from '@/src/types';

interface SavantScreenProps {
    /** Shows the back chevron — for the screen pushed over the Lite tabs. */
    onNavigateBack?: () => void;
}

/**
 * A question the Ask Savant bar left in the mailbox. The nonce, not the text, is the
 * identity of a delivery: the same question asked twice is two deliveries.
 */
interface PendingAsk {
    readonly query: string;
    readonly nonce: number;
}

export function SavantScreen({ onNavigateBack }: SavantScreenProps) {
    const { capabilities } = useNetwork();
    if (!offers(capabilities, 'savant')) {
        return (
            <ScreenWrapper>
                <NetworkUnavailable feature="savant" />
            </ScreenWrapper>
        );
    }
    return <AvailableSavantScreen onNavigateBack={onNavigateBack} />;
}

function AvailableSavantScreen({ onNavigateBack }: SavantScreenProps) {
    const { isConnected, address } = useWallet();
    const { generation } = useNetwork();
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'SavantChat'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'SavantChat'>>();
    const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
    const [chatInstance, setChatInstance] = useState(0);
    const [historyStatus, setHistoryStatus] = useState<'loading' | 'failed' | undefined>();
    const [loadedSession, setLoadedSession] = useState<{
        address: string;
        epoch: number;
        id: string;
        messages: MCPMessage[];
        memory?: SessionMemoryAPI;
    } | null>(null);
    const [pendingAsk, setPendingAsk] = useState<PendingAsk | null>(null);
    /**
     * Where the bar opened Savant from, for the opening screen's questions. Kept until the
     * next visit: a return from saved chats, a new chat or another account asks from the
     * same place.
     */
    const [origin, setOrigin] = useState<AskSavantOrigin>(DEFAULT_ASK_SAVANT_ORIGIN);
    const chatRef = useRef<ChatInterfaceHandle>(null);
    /** The address as of the latest render: late awaits compare against it (see below). */
    const addressRef = useRef(address);
    addressRef.current = address;
    /**
     * Orders session loads: every select, new chat or account switch starts a new epoch,
     * and a load that finishes in an older epoch publishes nothing. The address check
     * alone cannot see A→B→A or two quick taps on different sessions.
     */
    const selectEpochRef = useRef(0);
    const historyRevisionRef = useRef(0);
    const consumedActionRef = useRef<string | null>(null);
    // Monotonic across the screen's whole life — never derived from `pendingAsk`, which
    // returns to null after each delivery while the chat's dedupe ref lives on.
    const askNonceRef = useRef(0);
    /** Whether the page opened on a delivered question; null until its first focus. */
    const openedWithQuestionRef = useRef<boolean | null>(null);
    const focusedOnOpenRef = useRef(false);

    // The mailbox is read on focus, which also fires on first mount — one path covers
    // both the tab switch and the fresh push. An empty consume never touches live state:
    // focus also re-fires when a pushed screen above this tab pops.
    React.useEffect(() => {
        return navigation.addListener('focus', () => {
            const visit = consumePendingSavantVisit(generation);
            const query = visit?.query ?? null;
            if (openedWithQuestionRef.current === null) {
                openedWithQuestionRef.current = query !== null;
            }
            if (visit !== null) setOrigin(visit.origin);
            if (query !== null) {
                askNonceRef.current += 1;
                setPendingAsk({ query, nonce: askNonceRef.current });
            }
        });
    }, [navigation, generation]);

    // Opened with nothing asked yet, the page is here to be asked: the caret goes in
    // once the push has landed, so the keyboard rises on a still page. Opened with a
    // question, the answer is what to read, and a keyboard would cover it. Only the
    // opening counts — coming back from a page pushed above is not an invitation.
    React.useEffect(() => {
        return navigation.addListener('transitionEnd', event => {
            if (event.data.closing || focusedOnOpenRef.current) return;
            focusedOnOpenRef.current = true;
            if (openedWithQuestionRef.current === false) chatRef.current?.focusInput();
        });
    }, [navigation]);

    const handleAskConsumed = useCallback(() => {
        setPendingAsk(null);
    }, []);

    // A switched account is a different person to Savant: the chosen session and any
    // conversation state of the old one must not carry over (the chat itself remounts
    // under its key below).
    const prevAddressRef = useRef(address);
    React.useEffect(() => {
        // Only a REAL switch: on mount this must not fire, or it could race the focus
        // listener and swallow the first Ask-bar delivery.
        if (prevAddressRef.current === address) return;
        prevAddressRef.current = address;
        selectEpochRef.current += 1;
        setChatInstance(selectEpochRef.current);
        setHistoryStatus(undefined);
        setLoadedSession(null);
        setCurrentSessionId(null);
        // A question typed for one account must not auto-send as another.
        setPendingAsk(null);
    }, [address]);

    const handleSelectSession = useCallback(
        async (sessionId: string) => {
            if (!address) return;

            setCurrentSessionId(sessionId);
            // Opening a session is a new intent: an undelivered bar question must not
            // fire itself into the conversation the user just chose to read.
            setPendingAsk(null);

            const captured = address;
            selectEpochRef.current += 1;
            const epoch = selectEpochRef.current;
            // A selected history owns its own chat instance: an old answer cannot
            // populate or save into the selected conversation while it is loading.
            setChatInstance(epoch);
            setHistoryStatus('loading');
            setLoadedSession(null);
            try {
                const response = await fetchMCPSessionMessages({
                    session_id: sessionId,
                    address: captured,
                });
                // The account changed while the history was in flight: this ref now
                // points at the NEW account's freshly keyed chat — the old session's
                // messages must not land in it.
                if (addressRef.current !== captured || selectEpochRef.current !== epoch) return;
                const messages = response.messages || [];
                const sessionMemory: SessionMemoryAPI | undefined = response.session_memory;

                const mcpMessages: MCPMessage[] = messages.map(msg => ({
                    id: msg.message_id,
                    role: msg.role,
                    content: msg.content,
                    timestamp: new Date(msg.timestamp),
                    metadata: {
                        modelUsed: msg.model_used,
                        toolsUsed: msg.tools_used ?? undefined,
                        paramsUsed: msg.params_used ?? undefined,
                    },
                }));

                setLoadedSession({
                    address: captured,
                    epoch,
                    id: sessionId,
                    messages: mcpMessages,
                    memory: sessionMemory,
                });
            } catch (error) {
                if (addressRef.current !== captured || selectEpochRef.current !== epoch) return;
                setHistoryStatus('failed');
                console.error('[Savant] Error loading session:', error);
            }
        },
        [address]
    );

    // Apply only after the selected instance has mounted, before exposing its input.
    React.useLayoutEffect(() => {
        if (
            !loadedSession ||
            loadedSession.address !== address ||
            loadedSession.epoch !== selectEpochRef.current
        )
            return;
        chatRef.current?.loadMessages(loadedSession.messages, loadedSession.memory);
        chatRef.current?.setSessionId(loadedSession.id);
        setHistoryStatus(undefined);
    }, [loadedSession, address]);

    const handleNewChat = useCallback(() => {
        selectEpochRef.current += 1;
        setChatInstance(selectEpochRef.current);
        setHistoryStatus(undefined);
        setLoadedSession(null);
        setCurrentSessionId(null);
        setPendingAsk(null);
        console.log('[Savant] Starting new chat');
    }, []);

    const handleSessionCreated = useCallback(
        (sessionId: string) => {
            // A dead chat instance holds the closure of its last render: an old
            // account's late session must not become the new account's current one.
            if (addressRef.current !== address || selectEpochRef.current !== chatInstance) return;
            setCurrentSessionId(sessionId);
            // The chat keeps saving while its list is above it. Refresh that mounted
            // list through its route; a later push loads fresh history on mount.
            const state = navigation.getState();
            const chatIndex = state.routes.findIndex(item => item.key === route.key);
            const list = state.routes[chatIndex + 1];
            if (chatIndex >= 0 && list?.name === 'SavantChats') {
                historyRevisionRef.current += 1;
                navigation.dispatch({
                    ...CommonActions.setParams({
                        currentSessionId: sessionId,
                        refreshNonce: historyRevisionRef.current,
                    }),
                    source: list.key,
                    target: state.key,
                });
            }
        },
        [address, chatInstance, navigation, route.key]
    );

    const handleBackToSessions = useCallback(() => {
        if (!isConnected || !address) return;
        const state = navigation.getState();
        if (state.routes[state.index]?.name === 'SavantChats') return;
        navigation.push('SavantChats', { currentSessionId, address });
    }, [navigation, currentSessionId, isConnected, address]);

    // A delivery is consumed before starting any await. Clearing the params prevents
    // replay on later focus; the nonce also makes repeated choices distinct intents.
    const chatAction = route.params?.chatAction;
    React.useEffect(() => {
        if (!chatAction || consumedActionRef.current === chatAction.nonce) return;
        consumedActionRef.current = chatAction.nonce;
        navigation.setParams({ chatAction: undefined });
        if (chatAction.address !== address) return;
        if (chatAction.sessionId === null) handleNewChat();
        else void handleSelectSession(chatAction.sessionId);
    }, [chatAction, address, navigation, handleNewChat, handleSelectSession]);

    return (
        <ScreenWrapper>
            <View style={styles.container}>
                <ChatInterface
                    key={`${address ?? 'none'}:${chatInstance}`}
                    historyStatus={historyStatus}
                    onRetryHistory={() => {
                        if (currentSessionId) void handleSelectSession(currentSessionId);
                    }}
                    ref={chatRef}
                    autoSubmitQuery={pendingAsk?.query}
                    autoSubmitNonce={pendingAsk?.nonce}
                    onAutoSubmitConsumed={handleAskConsumed}
                    onSessionCreated={handleSessionCreated}
                    onBack={handleBackToSessions}
                    onNewChat={handleNewChat}
                    onNavigateBack={onNavigateBack}
                    showBackButton={isConnected}
                    suggestionOrigin={origin}
                />
            </View>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
});
