/**
 * The search for accounts this phone can act for (§4): on the person's tap only, every proxy
 * list on this network read once, and the accounts this phone's keys and multisigs can act for
 * offered. A pick fills the address, whose route is proven again before it is added. The last
 * results stay in memory for this network and this phone's keys.
 */
import { accountLabelOf } from '@/src/lib/account-label';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { isSameAccount } from '@/src/lib/address-format';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { relationNote } from '@/src/lib/account-operation';
import {
    captureNetworkCacheScope,
    registerNetworkKeyedCaches,
    networkCacheKey,
    networkKeyIsFor,
} from '@/src/lib/network-cache-scope';
import { accountSs58 } from '@/src/lib/proxy-relations';
import { scanForProxies, ScanCancelledError, type ScanResult } from '@/src/lib/proxy-scan';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { groupThousands } from '@/src/lib/group-thousands';
import { routeStartPoints, usableProxyTypes } from '@/src/lib/watch-capability';
import { spacing, textStyles, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

const lastGood = new Map<string, ScanResult>();
registerNetworkKeyedCaches(lastGood);

/** The results' place in memory: this network and session, and the keys it started from. */
function scanKey(from: readonly string[]): string {
    try {
        return networkCacheKey(captureNetworkCacheScope(), ...[...from].sort());
    } catch {
        return '';
    }
}

/** `onPick`: the account found, and the delegate its last step is a proxy of. */
export function ProxySearch({ onPick }: { onPick: (address: string, delegate: string) => void }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { generation } = useNetwork();
    const wallets = sortAccountsByLabel(useWallet().wallets);
    const proxyMarks = useProxyMarks();
    const labelOf = accountLabelOf(wallets);
    const from = routeStartPoints(wallets);
    const key = scanKey(from);
    // Shown only for the network and keys it was read for: another network never sees it.
    const [found, setFound] = useState<{ key: string; result: ScanResult } | null>(null);
    const result =
        (found?.key === key ? found.result : undefined) ??
        (key ? lastGood.get(key) : undefined) ??
        null;
    const [accounts, setAccounts] = useState<number | null>(null);
    const [failed, setFailed] = useState(false);
    const [stopped, setStopped] = useState(false);
    const controller = useRef<AbortController | null>(null);
    const startRef = useRef<() => Promise<void>>(async () => undefined);
    const firstGeneration = useRef(generation);

    // The search left: a scan under way stops, never finishes half-read.
    useEffect(() => () => controller.current?.abort(), []);
    // Another network, or a reconnect, mid-scan: what was read belongs to the old session,
    // so the scan starts again from the top on the new one.
    useEffect(() => {
        if (generation === firstGeneration.current) return;
        firstGeneration.current = generation;
        if (controller.current) void startRef.current();
    }, [generation]);

    const start = async () => {
        controller.current?.abort();
        const own = new AbortController();
        controller.current = own;
        setFailed(false);
        setStopped(false);
        setAccounts(0);
        try {
            const client = getActiveSubtensorClient();
            const [reader, table] = await Promise.all([
                // Up to hundreds of pages of relations: read at the block, never kept.
                client
                    .getFinalizedBlockHash()
                    .then(hash => client.pinnedStateReader(hash, { bulk: true })),
                client.getProxyFilterTable(),
            ]);
            const scanned = await scanForProxies(reader, {
                from,
                usable: usableProxyTypes(table),
                signal: own.signal,
                onProgress: progress => setAccounts(progress.accounts),
            });
            // Kept only under the network it was read on, and only by a scan still wanted.
            if (key && !own.signal.aborted && networkKeyIsFor(key, reader.genesisHash)) {
                lastGood.set(key, scanned);
                setFound({ key, result: scanned });
            }
        } catch (cause) {
            if (cause instanceof ScanCancelledError) {
                if (controller.current === own) setStopped(true);
            } else {
                console.warn('[ProxySearch] scan failed:', cause);
                if (!own.signal.aborted) setFailed(true);
            }
        } finally {
            if (controller.current === own) {
                controller.current = null;
                setAccounts(null);
            }
        }
    };

    startRef.current = start;
    const rowOf = (address: string) =>
        wallets.find(wallet => isSameAccount(wallet.address, address));
    const shown = (result?.offers ?? []).filter(offer => {
        const row = rowOf(accountSs58(offer.real));
        // Accounts this phone already signs for are not offered again; a plain watch row is.
        return !row || (row.source === 'viewonly' && !signerDescriptorOf(row));
    });

    if (accounts !== null) {
        return (
            <View style={s.section}>
                <LoadingState
                    status="loading"
                    loadingLabel={`Reading proxy lists · ${groupThousands(String(accounts))} so far`}
                />
                <AppButton
                    variant="neutral"
                    label="Stop"
                    onPress={() => controller.current?.abort()}
                    testID="find-proxies-stop"
                />
            </View>
        );
    }

    return (
        <View style={s.section}>
            {stopped && (
                <InlineNotice
                    tone="info"
                    text="Search stopped. Nothing from it was kept."
                    testID="find-proxies-stopped"
                />
            )}
            {failed && (
                <InlineNotice tone="error" text="Could not read every proxy list. Try again." />
            )}
            {result && !result.complete && (
                <InlineNotice
                    tone="warning"
                    text="There were too many lists to read them all; some accounts may be missing."
                />
            )}
            {result && (
                <View style={s.rows}>
                    {shown.length === 0 ? (
                        <Text style={s.empty}>No accounts found that this phone can act for.</Text>
                    ) : (
                        shown.map(offer => {
                            const address = accountSs58(offer.real);
                            const watched = rowOf(address);
                            return (
                                <AccountListRow
                                    key={offer.real}
                                    address={address}
                                    label={labelOf(address)}
                                    // Unnamed, the address is the label: said once.
                                    {...(watched ? {} : { caption: null })}
                                    // The relation as Account details says it, its wait included.
                                    note={`${relationNote(offer.via.proxyType, offer.via.delay)} · ${offer.hops === 1 ? 'direct' : `${offer.hops} steps`}`}
                                    badge={
                                        watched ? (
                                            <AccountBadge
                                                wallet={watched}
                                                proxyMark={proxyMarks(watched)}
                                            />
                                        ) : undefined
                                    }
                                    onPress={() => onPick(address, accountSs58(offer.via.delegate))}
                                    testID={`find-proxies-offer-${offer.real}`}
                                />
                            );
                        })
                    )}
                </View>
            )}
            <AppButton
                variant="accent"
                label={result ? 'Search again' : 'Search'}
                icon="search"
                disabled={from.length === 0}
                onPress={() => void start()}
                testID="find-proxies-start"
            />
            {from.length === 0 && <Text style={s.empty}>Add an account with a key first.</Text>}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        section: { gap: layout.sectionGap },
        rows: { gap: spacing.sm },
        empty: { ...textStyles(colors).caption, paddingTop: spacing.sm },
    })
);
