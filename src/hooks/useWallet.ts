/**
 * useWallet Hook
 *
 * Custom hook to access wallet context.
 * Provides wallet state and connection methods.
 */

import { useContext } from 'react';
import { WalletContext } from '@/src/contexts/WalletContext';
import type { WalletContextValue } from '@/src/types/wallet';

/**
 * Hook to access wallet context
 *
 * @throws {Error} If used outside of WalletProvider
 * @returns Wallet context value
 *
 * @example
 * ```tsx
 * function MyComponent() {
 *   const { address, isConnected, activeWallet, switchWallet } = useWallet();
 *
 *   return (
 *     <View>
 *       <Text>{isConnected ? 'Connected: ' + address : 'Not connected'}</Text>
 *     </View>
 *   );
 * }
 * ```
 */
export function useWallet(): WalletContextValue {
    const context = useContext(WalletContext);

    if (!context) {
        throw new Error('useWallet must be used within a WalletProvider');
    }

    return context;
}
