/**
 * useSubtensor Hook
 *
 * Hook to access Subtensor WebSocket client
 */

import { useContext } from 'react';
import { SubtensorContext, SubtensorContextValue } from '@/src/contexts/SubtensorContext';

export function useSubtensor(): SubtensorContextValue {
    const context = useContext(SubtensorContext);

    if (!context) {
        throw new Error('useSubtensor must be used within SubtensorProvider');
    }

    return context;
}
