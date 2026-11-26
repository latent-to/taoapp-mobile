import React, { useMemo, useCallback, useRef, useState } from 'react';
import { AccountSheet } from '@/src/components/AccountSheet';
import { ReceiveModal } from '@/src/components/ReceiveModal';
import { useWallet } from '@/src/hooks/useWallet';
import { navigationRef } from '@/src/navigation/navigationRef';
import { StackActions } from '@react-navigation/native';
import {
    ActionModalContext,
    ActionModalOpenContext,
    type AccountSheetView,
    type SwapRequest,
} from '@/src/contexts/action-modals';

type ActionModalKind = 'receive' | 'accounts' | null;

export function ActionModalProvider({ children }: { children: React.ReactNode }) {
    const { activeWallet } = useWallet();
    const [activeModal, setActiveModal] = useState<ActionModalKind>(null);
    const nextSwapRequestId = useRef(0);

    const close = useCallback(() => {
        setActiveModal(null);
    }, []);

    // A transfer is made on its own page, pushed over the screen it is asked from.
    const openSend = useCallback(() => {
        // One Send page at most: asked again from a page over it, it comes back to it.
        if (navigationRef.isReady()) navigationRef.navigate('Send', undefined, { pop: true });
    }, []);

    const openReceive = useCallback(() => {
        setActiveModal('receive');
    }, []);

    // Not a modal any more: every swap runs on the Swap tab. The request id stamps
    // the params so the page can tell a fresh request from the one it already served.
    const openSwap = useCallback((request: SwapRequest = {}) => {
        if (!navigationRef.isReady()) return;
        nextSwapRequestId.current += 1;
        // popTo, not navigate: asked from a screen over the tabs (the subnet page), a
        // navigate would push a SECOND Main; popTo returns to the one Main and opens the
        // pair. With Main already focused it behaves as navigate did.
        navigationRef.dispatch(
            StackActions.popTo('Main', {
                screen: 'Swap',
                params: { requestId: nextSwapRequestId.current, ...request },
            })
        );
    }, []);

    const openAddAccount = useCallback(() => {
        if (navigationRef.isReady()) navigationRef.navigate('AddAccount');
    }, []);

    const openAccountSheet = useCallback((_options?: { view?: AccountSheetView }) => {
        setActiveModal('accounts');
    }, []);

    const openConnectLedger = useCallback((walletId: string) => {
        if (navigationRef.isReady())
            navigationRef.navigate('WalletSetup', {
                initialRoute: 'ConnectLedger',
                existingWalletId: walletId,
            });
    }, []);

    // Stable openers. This provider re-renders whenever the portfolio does, and
    // without this every consumer would re-render with it.
    const actions = useMemo(
        () => ({
            openReceive,
            openSend,
            openSwap,
            openAccountSheet,
            openAddAccount,
            openConnectLedger,
        }),
        [openReceive, openSend, openSwap, openAccountSheet, openAddAccount, openConnectLedger]
    );

    return (
        <ActionModalContext.Provider value={actions}>
            <ActionModalOpenContext.Provider value={activeModal !== null}>
                {children}
            </ActionModalOpenContext.Provider>
            <AccountSheet visible={activeModal === 'accounts'} onClose={close} />
            <ReceiveModal
                visible={activeModal === 'receive'}
                onClose={close}
                address={activeWallet?.address ?? ''}
            />
        </ActionModalContext.Provider>
    );
}
