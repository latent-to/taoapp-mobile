import React, { useEffect, useRef } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SessionHistory, type SessionHistoryHandle } from '@/src/components/savant';
import { useWallet } from '@/src/hooks/useWallet';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { offers } from '@/src/backendless/features';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';

/** History is pushed over a living chat; a plain pop leaves that chat untouched. */
export function SavantChatsScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'SavantChats'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'SavantChats'>>();
    const { address } = useWallet();
    const { capabilities } = useNetwork();
    const insets = useSafeAreaInsets();
    const historyRef = useRef<SessionHistoryHandle>(null);
    const nonceRef = useRef(0);
    const addressRef = useRef(address);
    addressRef.current = address;
    const aliveRef = useRef(true);
    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    // Return to the newly keyed chat (and its Sign in, if needed) on account switch. The
    // account, not a live signer: a Ledger whose Bluetooth drops keeps its history open.
    const sameAccount = address === route.params.address;
    useEffect(() => {
        if (!sameAccount) navigation.goBack();
    }, [sameAccount, navigation]);

    useEffect(() => {
        if (sameAccount && route.params.refreshNonce !== undefined) {
            historyRef.current?.refreshSessions();
        }
    }, [sameAccount, route.params.refreshNonce]);

    const returnToChat = (sessionId: string | null) => {
        // Deleting a selected session can finish after this list was left/replaced.
        if (!aliveRef.current || addressRef.current !== route.params.address) return;
        nonceRef.current += 1;
        navigation.popTo('SavantChat', {
            chatAction: {
                nonce: `${route.key}:${nonceRef.current}`,
                address: route.params.address,
                sessionId,
            },
        });
    };

    return (
        <ScreenWrapper paddingBottom={insets.bottom}>
            {!offers(capabilities, 'savant') ? (
                <NetworkUnavailable feature="savant" />
            ) : sameAccount ? (
                <SessionHistory
                    key={address ?? 'none'}
                    ref={historyRef}
                    currentSessionId={route.params.currentSessionId}
                    onSelectSession={returnToChat}
                    onNewChat={() => returnToChat(null)}
                    onBack={() => navigation.goBack()}
                />
            ) : null}
        </ScreenWrapper>
    );
}
