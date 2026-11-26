/**
 * A connected site, managed: which of this app's accounts it can see — more, fewer, or none,
 * which disconnects it. Changes go to the site only on Save.
 */
import React, { useMemo, useState } from 'react';
import { SiteAccountChoiceRow } from '@/src/components/dapp/DappSheetParts';
import { Alert, StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { siteRelationsToken } from '@/src/backendless/site-sessions';
import { AppButton } from '@/src/components/ui/AppButton';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { useToast } from '@/src/contexts/ToastContext';
import { useSiteKeeper, useSiteSigners } from '@/src/hooks/useSiteSigners';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import { useWallet } from '@/src/hooks/useWallet';
import { siteIdentity } from '@/src/lib/walletconnect/dapp-protocol';
import {
    updateDappSessionAccounts,
    type DappSessionView,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import {
    siteGrantTogglable,
    signsForSites,
    siteSignerNote,
    type SiteSigner,
} from '@/src/lib/walletconnect/site-signers';
import { keptOnNetwork } from '@/src/backendless/wording';
import type { KnownTaoNetworkId } from '@/src/config/tao-network';
import type { StoredWallet } from '@/src/types/wallet';
import { spacing, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { DappSectionTitle } from './DappSheetParts';
import { DappSiteHeader } from './DappSiteHeader';

/** A row of Manage site: an account, how it signs, and the network it is kept for if not here. */
interface SiteRow {
    readonly wallet: StoredWallet;
    readonly signer: SiteSigner;
    readonly elsewhere: KnownTaoNetworkId | null;
}

export function DappSiteSheet({
    session,
    onClose,
}: {
    session: DappSessionView;
    onClose: () => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { showToast } = useToast();
    const { profile } = useNetwork();
    const proxyMarks = useProxyMarks(siteRelationsToken(session.chains, profile.caip2));
    const { host } = siteIdentity(session.peer.url, session.verify);
    // Accounts that sign for a site: with their key here, or through a route proven on chain;
    // one still being proven is listed. Every account the session keeps is a row too, by the
    // host's own rule (`useSiteKeeper`) — whatever this network says of its route, a pure
    // of the session's chain out of view here, a dev account awaiting its verdict — and can
    // always be taken back.
    const accounts = useSiteSigners();
    const { keeps } = useSiteKeeper(accounts);
    const { walletsDurable } = useWallet();
    const isGranted = (address: string) =>
        session.addresses.some(entry => isSameAccount(entry, address));
    const rows = useMemo(() => {
        const givable: SiteRow[] = accounts
            .filter(entry => signsForSites(entry.signer) || entry.signer === 'checking')
            .map(entry => ({ wallet: entry.wallet, signer: entry.signer, elsewhere: null }));
        const kept: SiteRow[] = session.addresses.flatMap(address => {
            if (givable.some(row => isSameAccount(row.wallet.address, address))) return [];
            const found = session.chains
                .map(chain => keeps(address, chain))
                .find(entry => entry !== null);
            if (!found) return [];
            const signer =
                accounts.find(entry => isSameAccount(entry.wallet.address, address))?.signer ??
                'none';
            return [
                {
                    wallet: found.wallet,
                    signer,
                    elsewhere: found.kind === 'elsewhere' ? found.network : null,
                },
            ];
        });
        const listed = [...givable, ...kept];
        return sortAccountsByLabel(listed.map(entry => entry.wallet)).flatMap(wallet => {
            const row = listed.find(entry => entry.wallet.id === wallet.id);
            return row ? [row] : [];
        });
    }, [accounts, keeps, session.addresses, session.chains]);
    const granted = useMemo(
        () => rows.filter(row => isGranted(row.wallet.address)).map(row => row.wallet.address),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [rows, session.addresses]
    );
    // Given anew only once it signs — and, for a route, only on the network it was read on, the
    // session's; taken back, or kept, whatever its route reads here.
    const sessionOnThisNetwork = session.chains.includes(profile.caip2);
    const togglable = (row: SiteRow) =>
        siteGrantTogglable({
            granted: granted.includes(row.wallet.address),
            signer: row.signer,
            sessionOnThisNetwork,
        });
    // Only what the person changed is kept: a row the session holds that comes in later (a dev
    // account once the verdict reads) is ticked as the session holds it, never dropped by a save.
    const [changes, setChanges] = useState<{ on: string[]; off: string[] }>({ on: [], off: [] });
    const selected = [
        ...granted.filter(address => !changes.off.includes(address)),
        ...changes.on.filter(address => !granted.includes(address)),
    ];
    const setTicked = (addresses: readonly string[], on: boolean) =>
        setChanges(current => ({
            on: on
                ? [...new Set([...current.on, ...addresses])]
                : current.on.filter(address => !addresses.includes(address)),
            off: on
                ? current.off.filter(address => !addresses.includes(address))
                : [...new Set([...current.off, ...addresses])],
        }));
    const [busy, setBusy] = useState(false);
    const [disconnecting, setDisconnecting] = useState(false);

    // What a save sends: the session's accounts but the rows unticked, and the rows ticked — an
    // account of the session with no row here is left as it is.
    const isRow = (address: string) => rows.some(row => isSameAccount(row.wallet.address, address));
    const next = [
        ...session.addresses.filter(
            address => !isRow(address) || selected.some(entry => isSameAccount(entry, address))
        ),
        ...selected.filter(address => !isGranted(address)),
    ];
    const changed =
        next.length !== session.addresses.length || next.some(address => !isGranted(address));
    const none = next.length === 0;
    // "All" is every account that signs now and every one the site was given — a pure of
    // another network aside: it is kept or taken back on its own.
    const selectable = rows.filter(row => togglable(row) && row.elsewhere === null);
    const allSelected = selectable.every(row => selected.includes(row.wallet.address));
    const selectionCommand =
        selectable.length > 1
            ? {
                  label: allSelected ? 'Deselect all' : 'Select all',
                  onPress: () =>
                      setTicked(
                          selectable.map(row => row.wallet.address),
                          !allSelected
                      ),
                  disabled: busy,
                  testID: 'dapp-site-select-all',
              }
            : undefined;

    const toggle = (address: string) => setTicked([address], !selected.includes(address));

    // Each account as its row spells and names it, else under the name it is stored under.
    const sentOf = (address: string) => {
        const row = rows.find(entry => isSameAccount(entry.wallet.address, address));
        if (row) return { address: row.wallet.address, name: row.wallet.label };
        const name =
            walletsDurable.find(wallet => isSameAccount(wallet.address, address))?.label ??
            truncateAddress(address, 'short');
        return { address, name };
    };

    const apply = async (addresses: readonly string[]) => {
        setBusy(true);
        try {
            const kept = addresses.map(sentOf);
            await updateDappSessionAccounts(session.topic, kept);
            showToast(kept.length === 0 ? 'Site disconnected' : 'Site updated', {
                type: 'success',
            });
            onClose();
        } catch (error) {
            setBusy(false);
            setDisconnecting(false);
            showToast(error instanceof Error ? error.message : 'Could not update the site', {
                type: 'error',
            });
        }
    };

    const confirmDisconnect = () =>
        Alert.alert(
            `Disconnect ${host}?`,
            'The site will have to connect again to ask you to sign.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Disconnect',
                    style: 'destructive',
                    onPress: () => {
                        setDisconnecting(true);
                        void apply([]);
                    },
                },
            ]
        );

    // Disconnecting is its own command, held in place above the two that answer the sheet; Save
    // only saves a set that still holds an account.
    const footer = (
        <View style={s.footer}>
            <AppButton
                label={disconnecting ? 'Disconnecting…' : 'Disconnect site'}
                variant="danger"
                onPress={confirmDisconnect}
                disabled={busy}
                testID="dapp-site-disconnect"
            />
            <View style={s.buttons}>
                <AppButton
                    label="Cancel"
                    variant="neutral"
                    onPress={onClose}
                    disabled={busy}
                    style={s.button}
                    testID="dapp-site-cancel"
                />
                <AppButton
                    label={busy && !disconnecting ? 'Saving…' : 'Save'}
                    variant="accent"
                    onPress={() => void apply(next)}
                    disabled={busy || !changed || none}
                    style={s.button}
                    testID="dapp-site-save"
                />
            </View>
        </View>
    );

    return (
        <BottomModal
            surface="primary"
            visible
            onClose={onClose}
            dismissBlocked={busy}
            title="Manage site"
            footer={footer}
        >
            <View style={s.body}>
                <SheetBlocks
                    head={<DappSiteHeader peer={session.peer} verify={session.verify} />}
                    testID="dapp-site-sheet"
                >
                    <View style={s.accounts}>
                        <DappSectionTitle action={selectionCommand}>
                            Accounts the site can see
                        </DappSectionTitle>
                        <View>
                            {rows.map((row, index) => (
                                <SiteAccountChoiceRow
                                    key={row.wallet.id}
                                    wallet={row.wallet}
                                    first={index === 0}
                                    checked={selected.includes(row.wallet.address)}
                                    disabled={busy || !togglable(row)}
                                    note={
                                        row.elsewhere
                                            ? { note: keptOnNetwork(row.elsewhere) }
                                            : siteSignerNote(row.signer)
                                    }
                                    proxyMark={proxyMarks(row.wallet)}
                                    onToggle={() => toggle(row.wallet.address)}
                                />
                            ))}
                        </View>
                    </View>
                </SheetBlocks>
            </View>
        </BottomModal>
    );
}

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({
        body: {
            paddingBottom: spacing.base,
        },
        footer: {
            gap: spacing.md,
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
    })
);
