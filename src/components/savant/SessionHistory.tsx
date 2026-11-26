import React, { useEffect, useState, useImperativeHandle, forwardRef } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    FlatList,
    StyleSheet,
    Alert,
    RefreshControl,
    Platform,
    Share,
} from 'react-native';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { parseUTCTimestamp } from '@/src/lib/chart-utils';
import {
    useTheme,
    listRowHeight,
    spacing,
    textStyles,
    alpha,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { fetchMCPSessions, deleteMCPSession, createShareLink } from '@/src/lib/tao-api-service';
import type { MCPSession } from '@/src/types';
import { useAuthStatus } from '../../hooks/use-auth-status';
import { isAuthenticatedForAddress } from '@/src/lib/auth-service';
import { LoadingSpinner } from '../LoadingSpinner';
import { useToast } from '../../contexts/ToastContext';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export interface SessionHistoryHandle {
    refreshSessions: () => void;
}

interface SessionHistoryProps {
    currentSessionId: string | null;
    onSelectSession: (sessionId: string) => void;
    onNewChat: () => void;
    /** Back to the chat the list was opened from. */
    onBack: () => void;
}

function formatDate(dateString: string): string {
    const date = new Date(parseUTCTimestamp(dateString));
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
}

export const SessionHistory = forwardRef<SessionHistoryHandle, SessionHistoryProps>(
    ({ currentSessionId, onSelectSession, onNewChat, onBack }, ref) => {
        const { colors } = useTheme();
        const layout = useModeLayout();
        const { isConnected, address } = useWallet();
        const { authenticated, address: authAddress } = useAuthStatus();
        // Signed in FOR THIS ACCOUNT: another address's token must not load its chats here.
        const savantAuthed = isAuthenticatedForAddress(
            { authenticated, address: authAddress },
            address
        );
        const { showToast } = useToast();
        const [sessions, setSessions] = useState<MCPSession[]>([]);
        const [isLoading, setIsLoading] = useState(false);
        const [loadError, setLoadError] = useState<string | null>(null);
        const [isRefreshing, setIsRefreshing] = useState(false);
        const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
        const [sharingSessionId, setSharingSessionId] = useState<string | null>(null);

        useEffect(() => {
            if (savantAuthed) {
                loadSessions();
            } else {
                setSessions([]);
            }
        }, [address, savantAuthed]);

        const loadSessions = async () => {
            // Also reachable through the imperative refreshSessions: the predicate holds here too.
            if (!address || !savantAuthed) return;

            setIsLoading(true);
            setLoadError(null);
            try {
                const loadedSessions = await fetchMCPSessions(address);
                setSessions(loadedSessions);
            } catch (error) {
                console.error('[SessionHistory] Error loading sessions:', error);
                setLoadError('Failed to load chats');
                setSessions([]);
            } finally {
                setIsLoading(false);
            }
        };

        const handleRefresh = async () => {
            if (!savantAuthed) return;
            if (!address) return;

            setIsRefreshing(true);
            try {
                const loadedSessions = await fetchMCPSessions(address);
                setSessions(loadedSessions);
            } catch (error) {
                console.error('[SessionHistory] Error refreshing sessions:', error);
            } finally {
                setIsRefreshing(false);
            }
        };

        const handleDeleteSession = async (sessionId: string) => {
            if (!savantAuthed) return;
            if (!address) return;

            Alert.alert('Delete Conversation', 'Delete this conversation? This cannot be undone.', [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: async () => {
                        setDeletingSessionId(sessionId);
                        try {
                            await deleteMCPSession({ session_id: sessionId, address });

                            setSessions(prev => prev.filter(s => s.session_id !== sessionId));

                            if (currentSessionId === sessionId) {
                                onNewChat();
                            }
                        } catch (error) {
                            console.error('[SessionHistory] Error deleting session:', error);
                            Alert.alert(
                                'Error',
                                'Failed to delete conversation. Please try again.'
                            );
                        } finally {
                            setDeletingSessionId(null);
                        }
                    },
                },
            ]);
        };

        const handleShare = async (sessionId: string) => {
            if (!savantAuthed) return;
            if (!address) return;

            setSharingSessionId(sessionId);
            let shareUrl: string;
            try {
                const response = await createShareLink({ session_id: sessionId, address });
                shareUrl = `https://tao.app/savant/share/${response.share_id}`;
            } catch (error) {
                console.error('[SessionHistory] Error sharing session:', error);
                showToast('Failed to create share link', { type: 'error' });
                return;
            } finally {
                // The spinner is for making the link; the sheet does not wait behind one.
                setSharingSessionId(null);
            }
            // The system sheet, so the link can go anywhere — the clipboard is one of its rows.
            try {
                await Share.share(
                    Platform.OS === 'ios' ? { url: shareUrl } : { message: shareUrl }
                );
            } catch (error) {
                console.error('[SessionHistory] Error sharing session:', error);
            }
        };

        useImperativeHandle(ref, () => ({
            refreshSessions: loadSessions,
        }));

        if (!isConnected) {
            return (
                <View style={styles(colors, layout).emptyContainer}>
                    <Text style={styles(colors, layout).emptyText}>
                        Choose or add an account to see your chat history
                    </Text>
                </View>
            );
        }

        const renderSessionItem = ({ item }: { item: MCPSession }) => {
            const isSelected = currentSessionId === item.session_id;
            const isDeleting = deletingSessionId === item.session_id;
            const isSharing = sharingSessionId === item.session_id;

            return (
                <TouchableOpacity
                    style={[
                        styles(colors, layout).sessionItem,
                        isSelected && styles(colors, layout).sessionItemSelected,
                    ]}
                    onPress={() => onSelectSession(item.session_id)}
                    accessible={false}
                    importantForAccessibility="no"
                    activeOpacity={0.7}
                >
                    <View style={styles(colors, layout).sessionRow}>
                        <TouchableOpacity
                            style={styles(colors, layout).sessionContent}
                            onPress={e => {
                                e.stopPropagation();
                                onSelectSession(item.session_id);
                            }}
                            activeOpacity={0.7}
                            accessibilityRole="button"
                            accessibilityLabel={`Open conversation: ${item.session_title}`}
                            accessibilityState={{ selected: isSelected }}
                        >
                            <Text style={styles(colors, layout).sessionTitle} numberOfLines={1}>
                                {item.session_title}
                            </Text>
                            <View style={styles(colors, layout).timestampContainer}>
                                <Icon
                                    name="time"
                                    role="inline"
                                    color={colors.text.secondary}
                                    style={styles(colors, layout).clockIcon}
                                />
                                <Text style={styles(colors, layout).sessionDate}>
                                    {formatDate(item.updated_at)}
                                </Text>
                            </View>
                        </TouchableOpacity>
                        <View style={styles(colors, layout).chatActions}>
                            <TouchableOpacity
                                style={styles(colors, layout).shareButton}
                                onPress={e => {
                                    e.stopPropagation();
                                    handleShare(item.session_id);
                                }}
                                disabled={isSharing}
                                accessibilityRole="button"
                                accessibilityLabel={`Share conversation: ${item.session_title}`}
                                accessibilityState={{ disabled: isSharing, busy: isSharing }}
                                activeOpacity={0.6}
                            >
                                {isSharing ? (
                                    <LoadingSpinner />
                                ) : (
                                    <Icon
                                        name="share"
                                        role="inline"
                                        color={colors.text.secondary}
                                    />
                                )}
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles(colors, layout).deleteButton}
                                onPress={e => {
                                    e.stopPropagation();
                                    handleDeleteSession(item.session_id);
                                }}
                                disabled={isDeleting}
                                accessibilityRole="button"
                                accessibilityLabel={`Delete conversation: ${item.session_title}`}
                                accessibilityState={{ disabled: isDeleting, busy: isDeleting }}
                                activeOpacity={0.6}
                            >
                                {isDeleting ? (
                                    <LoadingSpinner />
                                ) : (
                                    <Icon name="delete" role="inline" color={colors.accent.on} />
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                </TouchableOpacity>
            );
        };

        const renderSeparator = () => <View style={styles(colors, layout).rowGap} />;

        return (
            <View style={styles(colors, layout).container}>
                <ScreenHeader
                    title="Chats"
                    onBack={onBack}
                    actions={
                        <HeaderIconButton icon="compose" onPress={onNewChat} label="New chat" />
                    }
                />

                <View style={styles(colors, layout).body}>
                    {isLoading ? (
                        <View style={styles(colors, layout).loadingContainer}>
                            <LoadingSpinner
                                message="Loading chat history..."
                                size={24}
                                direction="vertical"
                            />
                        </View>
                    ) : loadError ? (
                        <View style={styles(colors, layout).emptyContainer}>
                            <Text
                                style={[
                                    styles(colors, layout).emptyText,
                                    { color: colors.status.error },
                                ]}
                            >
                                {loadError}
                            </Text>
                            <TouchableOpacity onPress={loadSessions} activeOpacity={0.7}>
                                <Text
                                    style={[
                                        styles(colors, layout).emptyText,
                                        { color: colors.accent.primary },
                                    ]}
                                >
                                    Tap to retry
                                </Text>
                            </TouchableOpacity>
                        </View>
                    ) : sessions.length === 0 ? (
                        <View style={styles(colors, layout).emptyContainer}>
                            <Text style={styles(colors, layout).emptyText}>
                                No chats yet. Start a new conversation to get started!
                            </Text>
                        </View>
                    ) : (
                        <FlatList
                            data={sessions}
                            renderItem={renderSessionItem}
                            keyExtractor={item => item.session_id}
                            ItemSeparatorComponent={renderSeparator}
                            contentContainerStyle={styles(colors, layout).listContent}
                            showsVerticalScrollIndicator={false}
                            refreshControl={
                                <RefreshControl
                                    refreshing={isRefreshing}
                                    onRefresh={handleRefresh}
                                    tintColor={colors.accent.primary}
                                    colors={[colors.accent.primary]}
                                />
                            }
                        />
                    )}
                </View>
            </View>
        );
    }
);

SessionHistory.displayName = 'SessionHistory';

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        body: { flex: 1 },
        // No fill of its own: it lies on the Savant screen's ground and lets its wash through.
        container: {
            flex: 1,
        },
        // Same rhythm as every other screen title, and no divider — the app does not draw
        // section borders.
        listContent: {
            paddingVertical: 0,
        },
        // A card owns its inner padding — text and actions never touch its edge.
        // The card is the row the user sees, so the floor belongs here — not on the flex row
        // inside it, which would stack this padding on top of it.
        sessionItem: {
            minHeight: listRowHeight,
            justifyContent: 'center',
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.base,
            width: '100%',
            borderRadius: layout.radius.card,
            backgroundColor: colors.background.secondary,
        },
        // Selection reads as a fill, never as a border.
        sessionItemSelected: {
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        sessionRow: {
            flexDirection: 'row',
            alignItems: 'center',
            width: '100%',
        },
        sessionContent: {
            flex: 1,
            marginRight: spacing.sm,
        },
        sessionTitle: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            marginBottom: spacing.xs - 2,
        },
        timestampContainer: {
            flexDirection: 'row',
            alignItems: 'center',
        },
        clockIcon: {
            marginRight: 4,
        },
        sessionDate: {
            ...textStyles(colors).caption,
        },
        chatActions: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        shareButton: {
            width: 44,
            height: 44,
            borderRadius: layout.radius.control,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.background.tertiary,
        },
        deleteButton: {
            width: 44,
            height: 44,
            borderRadius: layout.radius.control,
            alignItems: 'center',
            justifyContent: 'center',
            // Solid, with the icon on top of it: a destructive control has to be read at a
            // glance, and a tenth of the colour on a light ground barely registers.
            backgroundColor: colors.status.error,
        },
        rowGap: {
            height: spacing.sm,
        },
        loadingContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
        },
        emptyContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingVertical: spacing.xxl,
        },
        emptyText: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            textAlign: 'center',
        },
    })
);
