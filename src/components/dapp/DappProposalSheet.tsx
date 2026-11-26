/**
 * A site asks to connect: who it is, on which network, and which accounts it may see.
 * Only accounts that can sign for it can be given — a key in this app, or a route a key here
 * has, proven on chain; one still being proven is shown, and can be given once it is.
 */
import React, { useMemo, useState } from 'react';
import { SiteAccountChoiceRow } from '@/src/components/dapp/DappSheetParts';
import { StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { DAPP_SHEET_OWNER } from './dapp-sheet-owner';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useToast } from '@/src/contexts/ToastContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { getNetworkDisplayName } from '@/src/lib/network-name';
import { PROPOSAL_REFUSAL_ERRORS, evaluateProposal } from '@/src/lib/walletconnect/dapp-protocol';
import {
    approveDappProposal,
    fromBrowserOnThisPhone,
    rejectDappProposal,
    type DappProposalItem,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import { useSiteSigners } from '@/src/hooks/useSiteSigners';
import { signsForSites, siteSignerNote } from '@/src/lib/walletconnect/site-signers';
import { spacing } from '@/src/theme';
import { DappSiteHeader } from './DappSiteHeader';
import { DappSectionTitle } from './DappSheetParts';
import { DetailsRow } from '@/src/components/swap/DetailsGroup';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { BACK_TO_BROWSER } from './dapp-format';

export function DappProposalSheet({ item }: { item: DappProposalItem }) {
    const { activeWallet } = useWallet();
    const { profile } = useNetwork();
    // No session yet: the accounts of the network in view.
    const proxyMarks = useProxyMarks();
    const { showToast } = useToast();
    const accounts = useSiteSigners();
    const listed = useMemo(
        () => accounts.filter(entry => signsForSites(entry.signer) || entry.signer === 'checking'),
        [accounts]
    );
    const signers = useMemo(() => sortAccountsByLabel(listed.map(entry => entry.wallet)), [listed]);
    const signerOf = (address: string) =>
        listed.find(entry => entry.wallet.address === address)?.signer ?? 'none';
    // A routed account is given like any other: the answer to each request is the route's
    // own, by what the request can take back.
    const canGive = (address: string) => {
        const signer = signerOf(address);
        return signer === 'key' || signer === 'routed';
    };
    const selectable = signers.filter(wallet => canGive(wallet.address));
    // Until the person picks, the default follows the accounts as they are proven: the account
    // in view when it can sign for the site, else the first that can.
    const viewed = activeWallet
        ? selectable.find(wallet => wallet.id === activeWallet.id)
        : undefined;
    const fallback = viewed ?? selectable[0];
    const [picked, setPicked] = useState<string[] | null>(null);
    const selected = picked ?? (fallback ? [fallback.address] : []);
    const fallbackList = fallback ? [fallback.address] : [];
    const setSelected = (next: string[] | ((current: string[]) => string[])) =>
        setPicked(previous => (typeof next === 'function' ? next(previous ?? fallbackList) : next));
    const [busy, setBusy] = useState(false);
    const verdict = evaluateProposal(item, profile.caip2);

    const allSelected = selectable.every(wallet => selected.includes(wallet.address));
    // What Connect gives the site: the accounts ticked among those it can be given.
    const givenCount = selectable.filter(wallet => selected.includes(wallet.address)).length;
    // One account is its own checkbox; the command earns its place from two up.
    const selectionCommand =
        selectable.length > 1
            ? {
                  label: allSelected ? 'Deselect all' : 'Select all',
                  onPress: () =>
                      setSelected(allSelected ? [] : selectable.map(wallet => wallet.address)),
                  disabled: busy,
                  testID: 'dapp-proposal-select-all',
              }
            : undefined;

    const toggle = (address: string) =>
        setSelected(current =>
            current.includes(address)
                ? current.filter(entry => entry !== address)
                : [...current, address]
        );

    const reject = () => {
        // An approval in flight is answered by its own outcome, not by a second answer.
        if (busy) return;
        void rejectDappProposal(
            item,
            !verdict.ok ? PROPOSAL_REFUSAL_ERRORS[verdict.reason] : 'USER_REJECTED'
        );
    };

    const approve = async () => {
        setBusy(true);
        try {
            await approveDappProposal(
                item,
                selectable
                    .filter(wallet => selected.includes(wallet.address))
                    .map(wallet => ({ address: wallet.address, name: wallet.label }))
            );
            showToast(
                fromBrowserOnThisPhone(item)
                    ? `Site connected. ${BACK_TO_BROWSER}`
                    : 'Site connected',
                { type: 'success' }
            );
        } catch (error) {
            setBusy(false);
            showToast(error instanceof Error ? error.message : 'Could not connect the site', {
                type: 'error',
            });
        }
    };

    const footer = verdict.ok ? (
        <View style={styles.buttons}>
            <AppButton
                label="Reject"
                variant="neutral"
                onPress={reject}
                disabled={busy}
                style={styles.button}
                testID="dapp-proposal-reject"
            />
            <AppButton
                label={
                    busy ? 'Connecting…' : givenCount > 0 ? `Connect (${givenCount})` : 'Connect'
                }
                variant="accent"
                onPress={approve}
                // Off while nothing ticked can be given: the label's own count.
                disabled={busy || givenCount === 0}
                style={styles.button}
                testID="dapp-proposal-approve"
            />
        </View>
    ) : (
        <AppButton label="Close" variant="neutral" onPress={reject} testID="dapp-proposal-close" />
    );

    return (
        <BottomModal
            surface="primary"
            presenceOwner={DAPP_SHEET_OWNER}
            visible
            onClose={reject}
            dismissBlocked={busy}
            title="Connect to site"
            footer={footer}
        >
            <View style={styles.body}>
                <SheetBlocks
                    head={<DappSiteHeader peer={item.peer} verify={item.verify} />}
                    testID="dapp-proposal-sheet"
                >
                    <DetailsRow label="Network" value={getNetworkDisplayName(profile.id)} />
                    {!verdict.ok ? (
                        <InlineNotice tone="error" text={verdict.message} />
                    ) : signers.length === 0 ? (
                        <InlineNotice
                            tone="warning"
                            text="No account on this device can sign. Create or import one first."
                        />
                    ) : (
                        <View style={styles.accounts}>
                            <DappSectionTitle action={selectionCommand}>
                                Accounts the site can see
                            </DappSectionTitle>
                            <View>
                                {signers.map((wallet, index) => {
                                    const signer = signerOf(wallet.address);
                                    return (
                                        <SiteAccountChoiceRow
                                            key={wallet.id}
                                            wallet={wallet}
                                            first={index === 0}
                                            checked={selected.includes(wallet.address)}
                                            disabled={signer === 'checking'}
                                            note={siteSignerNote(signer)}
                                            proxyMark={proxyMarks(wallet)}
                                            onToggle={() => toggle(wallet.address)}
                                        />
                                    );
                                })}
                            </View>
                        </View>
                    )}
                </SheetBlocks>
            </View>
        </BottomModal>
    );
}

const styles = StyleSheet.create({
    body: {
        paddingBottom: spacing.base,
    },
    accounts: {
        gap: spacing.sm,
    },
    buttons: {
        flexDirection: 'row',
        gap: spacing.md,
    },
    button: {
        flex: 1,
    },
});
