/**
 * A field whose value is the account in view: its row under the field's title, and a tap on it
 * opens the account switcher — the one way to change it (Create Proxy's real account).
 */
import React from 'react';
import { AccountChoiceField } from '@/src/components/AccountChoiceField';
import { useActionModals } from '@/src/contexts/action-modals';
import { useWallet } from '@/src/hooks/useWallet';

export function ActiveAccountField({
    title,
    disabled = false,
    testID,
}: {
    title: string;
    disabled?: boolean;
    testID: string;
}) {
    const { activeWallet } = useWallet();
    const { openAccountSheet } = useActionModals();
    return (
        <AccountChoiceField
            title={title}
            account={activeWallet}
            placeholder="Choose an account"
            onPress={() => openAccountSheet({ view: 'switcher' })}
            disabled={disabled}
            // The operation's real account: what the screen sends, it signs.
            signing
            testID={testID}
        />
    );
}
