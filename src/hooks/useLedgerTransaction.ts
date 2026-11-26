import { useContext, useEffect, useRef, useState } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { WalletContext } from '@/src/contexts/WalletContext';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { createLedgerTransactionOwner } from '@/src/lib/ledger-transaction-request';
import type { LedgerProgress } from '@/src/types/ledger';

/** Bind the transaction owner to this consumer's navigation and render lifetime. */
export function useLedgerTransaction() {
    const wallet = useContext(WalletContext);
    const journal = usePendingTransactions();
    const activity = useTransactionActivity();
    const navigation = useContext(NavigationContext);
    const services = useRef({ wallet, journal, activity });
    services.current = { wallet, journal, activity };
    const [progress, setProgress] = useState<LedgerProgress | 'preparing' | null>(null);
    const owner = useRef<ReturnType<typeof createLedgerTransactionOwner> | null>(null);
    if (!owner.current)
        owner.current = createLedgerTransactionOwner(() => services.current, setProgress);
    const { begin, cancel } = owner.current;
    useEffect(() => cancel, [cancel]);
    useEffect(() => navigation?.addListener?.('blur', cancel), [navigation, cancel]);
    return { begin, cancel, progress };
}
