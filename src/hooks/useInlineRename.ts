/**
 * An account renamed where its name is drawn, as the extension renames one — its row in Manage
 * accounts, its head on its page: Return, the ✓ or leaving the field saves; an empty or unchanged
 * name leaves the account as it was. The host draws the field in the name's place; where the
 * name can leave the screen (a list a query narrows), the host says which accounts it shows, and
 * the field leaving with its row is leaving the field.
 */
import { useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { useFocusAfterMount } from '@/src/components/ui/KeyboardDoneBar';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';

export function useInlineRename(shown?: readonly { readonly id: string }[]) {
    const { wallets, renameWallet } = useWallet();
    const { showToast } = useToast();
    const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
    const renamingRef = useRef(renaming);
    renamingRef.current = renaming;
    const focus = useFocusAfterMount(renaming !== null);
    const start = (walletId: string) => {
        const account = wallets.find(item => item.id === walletId);
        if (!account) return;
        renamingRef.current = { id: walletId, value: account.label };
        setRenaming(renamingRef.current);
    };
    // Kept at once, not at the next render: a Return right after a keystroke saves it too.
    const change = (value: string) => {
        if (!renamingRef.current) return;
        renamingRef.current = { ...renamingRef.current, value };
        setRenaming(renamingRef.current);
    };
    const finish = () => {
        const current = renamingRef.current;
        if (!current) return;
        // Leaving the field after the ✓ or Return saves nothing twice.
        renamingRef.current = null;
        setRenaming(null);
        Keyboard.dismiss();
        const next = current.value.trim();
        const account = wallets.find(item => item.id === current.id);
        if (!account || !next || next === account.label) return;
        renameWallet(current.id, next).catch(error =>
            showToast(error instanceof Error ? error.message : 'Could not rename the account.', {
                type: 'error',
            })
        );
    };
    // A field no longer drawn takes no blur with it: its row gone from the list, it is left.
    const renamingId = renaming?.id ?? null;
    const drawn = renamingId === null || !shown || shown.some(item => item.id === renamingId);
    useEffect(() => {
        if (!drawn) finish();
        // `finish` reads the field through its ref; whether the row is drawn alone moves this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drawn]);
    return { renaming, start, change, finish, focus };
}
