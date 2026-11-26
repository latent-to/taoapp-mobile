/**
 * Action-modal context and hook, kept free of component imports.
 *
 * ActionModalProvider renders sheets whose contents call this hook — importing it
 * from the provider module would close that require cycle and leave module
 * bindings uninitialized at runtime.
 */
import { createContext, useContext } from 'react';
import type { SwapSide } from '@/src/lib/swap/types';

/** Which view the shared account sheet opens in. */
export type AccountSheetView = 'switcher';

/**
 * What the swap page should open on — every swap runs on the Swap tab, and openSwap
 * navigates there with the pair as route params.
 *
 * Callers name both sides directly rather than passing an intent plus a subnet: "buy" and
 * "sell" cannot express moving one subnet into another, which is an ordinary swap.
 */
export type SwapRequest = {
    source?: SwapSide;
    dest?: SwapSide;
    /** The account whose whole holding the amount starts at. */
    fillMaxFor?: string;
};

export type ActionModalContextValue = {
    openAddAccount: () => void;
    openReceive: () => void;
    openSend: () => void;
    openSwap: (request?: SwapRequest) => void;
    openAccountSheet: (options?: { view?: AccountSheetView }) => void;
    /** The Connect Ledger flow for an account whose device has not connected here yet. */
    openConnectLedger: (walletId: string) => void;
};

export const ActionModalContext = createContext<ActionModalContextValue | undefined>(undefined);

/**
 * Whether one of the shared sheets (accounts, receive) is up over the screens. Its own
 * context, so a sheet opening re-renders only those that ask — not every opener's consumer.
 */
export const ActionModalOpenContext = createContext(false);

export function useActionModalOpen(): boolean {
    return useContext(ActionModalOpenContext);
}

export function useActionModals(): ActionModalContextValue {
    const context = useContext(ActionModalContext);
    if (!context) {
        throw new Error('useActionModals must be used within ActionModalProvider');
    }
    return context;
}
