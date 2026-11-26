import { useCallback } from 'react';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { switchFailureSentence } from '@/src/lib/account-switch';

/**
 * Opens something as an account: already in view, at once; else it becomes the account in
 * view first, and only then is it opened. A switch superseded meanwhile stays silent; a real
 * failure says one sentence — a toast, or `say` where the page keeps its own line.
 */
export function useAsAccount(
    say?: (sentence: string) => void
): (walletId: string, open: () => void) => Promise<void> {
    const { activeWallet, switchWallet } = useWallet();
    const { showToast } = useToast();
    return useCallback(
        async (walletId, open) => {
            if (activeWallet?.id === walletId) return open();
            try {
                await switchWallet(walletId);
            } catch (error) {
                const sentence = switchFailureSentence(error);
                if (sentence === null) return;
                if (say) say(sentence);
                else showToast(sentence, { type: 'error' });
                return;
            }
            open();
        },
        [activeWallet?.id, switchWallet, showToast, say]
    );
}
