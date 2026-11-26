import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { ScrollView, StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SettingsRow, settingsSectionStyles } from '@/src/components/SettingsRow';
import { DetailsAccountRow, DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import { KeptBadge } from '@/src/components/ui/AccountBadge';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { ListEmptyState } from '@/src/components/ui/PaginatedListShell';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { ToggleRow } from '@/src/components/ui/ToggleRow';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useToast } from '@/src/contexts/ToastContext';
import { accountLabelOf } from '@/src/lib/account-label';
import { getNetworkDisplayName } from '@/src/lib/network-name';
import { watchKeptAccount, whyNotSignedHere } from '@/src/lib/unsignable-account';
import { backupRows, keptBadgeOf, type BackupRow } from '@/src/lib/backup-export';
import { groupThousands } from '@/src/lib/group-thousands';
import { captureError } from '@/src/lib/sentry-utils';
import {
    countUnownedRelations,
    dropUnownedRelations,
    forgetRelationshipsNaming,
    relationshipsForExport,
} from '@/src/lib/proxy-relationships-store';
import {
    countedEntries,
    keptRecordFacts,
    keptRemovalLead,
    keptSheetLines,
    offersUnreadableSwitch,
    removeKeptRecord,
    sweepHasTarget,
    sweepLine,
    sweepUnowned,
    type KeptRecordStores,
    type UnownedStores,
} from '@/src/lib/removal-facts';
import { type RecoveryPackage, type UnownedCounts } from '@/src/lib/wallet-recovery';
import {
    countUnownedPackage,
    dropUnownedPackage,
    forgetAccountRecords,
    isFreshOwnMark,
    loadRecoveryPackage,
    subscribeRecoveryPackage,
} from '@/src/lib/wallet-recovery-store';
import { spacing, useTheme, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

type Read =
    | { kind: 'loading' }
    | { kind: 'unreadable' }
    | {
          kind: 'ready';
          pkg: RecoveryPackage;
          /** The durable proxy records, or null when their store could not be read. */
          relations: Record<string, readonly unknown[]> | null;
          /** The stores' own counts: the same owners and judge the sweep will use. */
          unowned: UnownedCounts;
          /** Whether the relations half can be counted and swept at all. */
          relationsReadable: boolean;
      };

/** A record's details, its removal (switched to inline in the same sheet), or the sweep. */
type Sheet =
    | { kind: 'details'; row: BackupRow }
    | { kind: 'record'; row: BackupRow }
    | { kind: 'unowned' }
    | null;

const KEPT_STORES: KeptRecordStores = {
    forgetRecord: address => forgetAccountRecords(address, 'durable'),
    forgetRelations: address => forgetRelationshipsNaming(address, 'durable'),
};
const UNOWNED_STORES: UnownedStores = {
    dropPackage: dropUnownedPackage,
    dropRelations: dropUnownedRelations,
};
const report = (cause: unknown, where: string) => captureError(cause, 'wallet', where);

/**
 * What past backups kept: records a restore kept that are no accounts on this phone. Each opens
 * its details — what it is, why this phone does not sign for it — and can be watched from there,
 * or removed behind its own confirmation naming exactly what goes; behind one more, the data no
 * account and no kept record owns. Nothing here is ever removed silently.
 */
export function KeptRecordsScreen() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const navigation = useNavigation();
    const wallet = useWallet();
    const { showToast } = useToast();
    const s = styles(layout);
    const section = settingsSectionStyles(colors, layout);

    const [read, setRead] = useState<Read>({ kind: 'loading' });
    const [sheet, setSheet] = useState<Sheet>(null);
    const [includeUnreadable, setIncludeUnreadable] = useState(false);
    const [busy, setBusy] = useState(false);
    // Gates a second tap before the state's render catches up.
    const busyNow = useRef(false);
    // The last action's failure, said on the page: a write that kept nothing is never success.
    const [failure, setFailure] = useState<string | null>(null);
    // Reads may overlap (an action's reload and the subscription's): the last one started wins.
    const readRun = useRef(0);

    const reload = useCallback(() => {
        const run = ++readRun.current;
        void (async () => {
            const relations = await relationshipsForExport().catch(cause => {
                captureError(cause, 'wallet', 'kept_records_relations');
                return null;
            });
            const relationCounts =
                relations === null ? null : await countUnownedRelations().catch(() => null);
            try {
                const pkg = await loadRecoveryPackage();
                const packageCounts = await countUnownedPackage();
                if (readRun.current !== run) return;
                setRead({
                    kind: 'ready',
                    pkg,
                    relations,
                    relationsReadable: relationCounts !== null,
                    unowned: {
                        orphaned: packageCounts.orphaned + (relationCounts?.orphaned ?? 0),
                        unreadable: packageCounts.unreadable + (relationCounts?.unreadable ?? 0),
                    },
                });
            } catch (cause) {
                captureError(cause, 'wallet', 'kept_records_package');
                if (readRun.current === run) setRead({ kind: 'unreadable' });
            }
        })();
    }, []);
    useEffect(() => reload(), [reload]);
    useEffect(() => subscribeRecoveryPackage(() => reload()), [reload]);

    const rows = useMemo(
        () =>
            read.kind === 'ready'
                ? backupRows(wallet.walletsDurable, read.pkg).kept
                : ([] as BackupRow[]),
        [read, wallet.walletsDurable]
    );

    const facts = useMemo(() => {
        if ((sheet?.kind !== 'record' && sheet?.kind !== 'details') || read.kind !== 'ready')
            return null;
        return keptRecordFacts(
            sheet.row.address,
            read.pkg,
            wallet.walletsDurable,
            read.relations ?? {},
            isFreshOwnMark
        );
    }, [sheet, read, wallet.walletsDurable]);

    const removeRecord = async (row: BackupRow) => {
        if (busyNow.current) return;
        busyNow.current = true;
        setBusy(true);
        setFailure(null);
        try {
            setFailure(await removeKeptRecord(row.address, KEPT_STORES, report));
        } finally {
            busyNow.current = false;
            setBusy(false);
            setSheet(null);
            reload();
        }
    };

    // Watched through the app's one watch path; the record stays kept, so the next backup still
    // writes what it is, and it leaves this list as the account it now is.
    const watchRecord = async (row: BackupRow) => {
        const definition = row.definition;
        if (busyNow.current || !definition) return;
        busyNow.current = true;
        setBusy(true);
        setFailure(null);
        try {
            await watchKeptAccount(wallet.addViewOnlyWallet, {
                address: definition.address,
                label: definition.label,
                kept: {
                    id: definition.id,
                    createdAt: definition.createdAt,
                    ...(definition.pinned === false ? { pinned: false as const } : {}),
                },
            });
            showToast(`${definition.label} added as watch-only`, { type: 'success' });
        } catch (cause) {
            captureError(cause, 'wallet', 'kept_record_watch');
            setFailure(cause instanceof Error ? cause.message : 'Could not add the account.');
        } finally {
            busyNow.current = false;
            setBusy(false);
            setSheet(null);
        }
    };

    const removeUnowned = async () => {
        if (busyNow.current || read.kind !== 'ready') return;
        busyNow.current = true;
        setBusy(true);
        setFailure(null);
        try {
            setFailure(
                await sweepUnowned(
                    { includeUnreadable, relationsReadable: read.relationsReadable },
                    UNOWNED_STORES,
                    report
                )
            );
        } finally {
            busyNow.current = false;
            setBusy(false);
            setSheet(null);
            setIncludeUnreadable(false);
            reload();
        }
    };

    const lines = facts === null ? null : keptSheetLines(facts);
    const goneRows = lines?.gone ?? [];
    const staysRows = lines?.stays ?? [];
    const relatedLines = lines?.related ?? [];

    const unowned = read.kind === 'ready' ? read.unowned : null;
    const relationsUnread = read.kind === 'ready' && !read.relationsReadable;

    const closeSheet = () => {
        setSheet(null);
        setIncludeUnreadable(false);
    };
    const definition = sheet?.kind === 'details' ? sheet.row.definition : undefined;
    const nameOf = accountLabelOf(wallet.walletsDurable);
    // What the record holds beyond its address: a multisig's signers, a pure's creation point.
    const multisig = definition?.signer.kind === 'multisig' ? definition.signer : null;
    const pureFacts = definition?.signer.kind === 'pure_proxy' ? facts : null;
    const networks = pureFacts?.creationNetworks ?? [];
    const creator = pureFacts?.creator ?? null;
    // Pinned under what the sheet says, as an account's removal sheet pins its own.
    const footer =
        sheet?.kind === 'details' ? (
            <View style={s.form}>
                {/* Every row here is a definition the package keeps: watching it keeps its kind. */}
                <AppButton
                    label="Add as watch-only"
                    variant="accent"
                    disabled={busy}
                    onPress={() => void watchRecord(sheet.row)}
                    testID="kept-record-watch"
                />
                <AppButton
                    label="Remove record"
                    variant="neutral"
                    disabled={busy}
                    onPress={() => setSheet({ kind: 'record', row: sheet.row })}
                    testID="kept-record-remove"
                />
            </View>
        ) : sheet?.kind === 'record' ? (
            <View style={s.form}>
                <AppButton
                    label="Remove record"
                    variant="danger"
                    disabled={busy}
                    onPress={() => void removeRecord(sheet.row)}
                    testID="remove-kept-record-confirm"
                />
                <AppButton label="Cancel" variant="plain" disabled={busy} onPress={closeSheet} />
            </View>
        ) : sheet?.kind === 'unowned' && unowned !== null ? (
            <View style={s.form}>
                <AppButton
                    label="Remove data"
                    variant="danger"
                    disabled={busy || !sweepHasTarget(unowned, includeUnreadable)}
                    onPress={() => void removeUnowned()}
                    testID="remove-unowned-confirm"
                />
                <AppButton label="Cancel" variant="plain" disabled={busy} onPress={closeSheet} />
            </View>
        ) : undefined;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader title="Remove kept records" onBack={() => navigation.goBack()} />
            {read.kind === 'loading' ? (
                <LoadingState status="loading" loadingLabel="Reading records" />
            ) : read.kind === 'unreadable' ? (
                // Words, no commands: removing from a file that does not read could lose more
                // than was asked.
                <InlineNotice
                    tone="error"
                    text="Saved data could not be read. Nothing can be removed until it can."
                />
            ) : (
                <>
                    {/* Above the list: scrolled down, a failure still shows. */}
                    {(failure !== null || relationsUnread) && (
                        <View style={s.notices}>
                            {failure !== null && <InlineNotice tone="error" text={failure} />}
                            {relationsUnread && (
                                <InlineNotice
                                    tone="warning"
                                    text="Proxy records could not be read; they are left as they are."
                                />
                            )}
                        </View>
                    )}
                    <ScrollView>
                        <View style={section.section}>
                            <View style={section.sectionTitle}>
                                <GroupTitle title="From earlier backups" help="kept-record" />
                            </View>
                            {rows.length === 0 ? (
                                <ListEmptyState
                                    icon="restore"
                                    text="Nothing is kept from earlier backups."
                                />
                            ) : (
                                rows.map((row, index) => (
                                    <React.Fragment key={row.key}>
                                        {index > 0 && <AccountListDivider flush />}
                                        <AccountListRow
                                            flush="both"
                                            address={row.address}
                                            label={row.label}
                                            // A kept row is always a definition: that is the section.
                                            badge={
                                                row.definition ? (
                                                    <KeptBadge
                                                        {...keptBadgeOf(row.definition.signer.kind)}
                                                    />
                                                ) : undefined
                                            }
                                            onPress={() => setSheet({ kind: 'details', row })}
                                            accessibilityHint="Opens the record’s details"
                                        />
                                    </React.Fragment>
                                ))
                            )}
                        </View>
                        <View style={section.section}>
                            <View style={section.sectionTitle}>
                                <GroupTitle title="Unowned data" help="remove-unowned-data" />
                            </View>
                            {unowned !== null && unowned.orphaned + unowned.unreadable > 0 ? (
                                <SettingsRow
                                    title="Leftover data"
                                    valueLabel={countedEntries(
                                        unowned.orphaned + unowned.unreadable
                                    )}
                                    trailing="chevron"
                                    onPress={() => setSheet({ kind: 'unowned' })}
                                    accessibilityLabel="Leftover data"
                                    accessibilityHint="Opens the removal confirmation"
                                    testID="unowned-data-row"
                                />
                            ) : (
                                <ListEmptyState icon="delete" text="No unowned data to remove." />
                            )}
                        </View>
                    </ScrollView>
                </>
            )}

            {/* One sheet, its content switched inline: never a nested modal. */}
            <BottomModal
                visible={sheet !== null}
                onClose={() => {
                    if (!busy) closeSheet();
                }}
                title={
                    sheet?.kind === 'details'
                        ? 'Record details'
                        : sheet?.kind === 'record'
                          ? 'Remove this record?'
                          : 'Remove unowned data?'
                }
                footer={footer}
            >
                {sheet?.kind === 'details' && definition !== undefined && (
                    <SheetBlocks
                        // The record named in a head: Record details is its subject.
                        head={
                            <AccountListRow
                                flush="both"
                                address={sheet.row.address}
                                label={sheet.row.label}
                                badge={<KeptBadge {...keptBadgeOf(definition.signer.kind)} />}
                            />
                        }
                    >
                        {/* Nothing to list for an address-only record: no group at all. */}
                        {(multisig !== null || networks.length > 0 || creator !== null) && (
                            <DetailsGroup title="Record" touchTarget>
                                {networks.length > 0 && (
                                    <DetailsRow
                                        label="Network"
                                        value={networks.map(getNetworkDisplayName).join(', ')}
                                    />
                                )}
                                {multisig !== null && (
                                    <>
                                        <DetailsRow
                                            label="Approvals"
                                            value={`${multisig.threshold} of ${multisig.signatories.length}`}
                                        />
                                        {multisig.signatories.map((signatory, index) => (
                                            <DetailsAccountRow
                                                key={signatory}
                                                label={index === 0 ? 'Signatories' : ''}
                                                spokenRole="Signatory"
                                                address={signatory}
                                                name={nameOf(signatory)}
                                            />
                                        ))}
                                    </>
                                )}
                                {creator !== null && (
                                    <DetailsAccountRow
                                        label="Created by"
                                        address={creator}
                                        name={nameOf(creator)}
                                    />
                                )}
                            </DetailsGroup>
                        )}
                        <InlineNotice
                            tone="info"
                            text={whyNotSignedHere(
                                definition.signer,
                                definition.address,
                                definition.cryptoType
                            )}
                            helpTopic="kept-record"
                        />
                    </SheetBlocks>
                )}
                {sheet?.kind === 'record' && (
                    <View style={s.form}>
                        <AccountListRow
                            flush="both"
                            address={sheet.row.address}
                            label={sheet.row.label}
                            badge={
                                sheet.row.definition ? (
                                    <KeptBadge {...keptBadgeOf(sheet.row.definition.signer.kind)} />
                                ) : undefined
                            }
                        />
                        {facts !== null && (
                            <InlineNotice
                                tone="warning"
                                text={keptRemovalLead(
                                    sheet.row.definition!.signer.kind,
                                    facts.creationPoints
                                )}
                            />
                        )}
                        {relatedLines.map(line => (
                            <InlineNotice key={line} tone="info" text={line} />
                        ))}
                        {goneRows.length > 0 && (
                            <DetailsGroup title="Also removed">
                                {goneRows.map(row => (
                                    <DetailsRow
                                        key={row.label}
                                        label={row.label}
                                        value={groupThousands(String(row.count))}
                                    />
                                ))}
                            </DetailsGroup>
                        )}
                        {staysRows.length > 0 && (
                            <DetailsGroup title="Stays on this phone">
                                {staysRows.map(row => (
                                    <DetailsRow
                                        key={row.label}
                                        label={row.label}
                                        value={groupThousands(String(row.count))}
                                        note={row.note}
                                    />
                                ))}
                            </DetailsGroup>
                        )}
                    </View>
                )}
                {sheet?.kind === 'unowned' && unowned !== null && (
                    <View style={s.form}>
                        <InlineNotice tone="warning" text={sweepLine(unowned)} />
                        {offersUnreadableSwitch(unowned) && (
                            <ToggleRow
                                label={`Also remove ${countedEntries(unowned.unreadable)} this app cannot use`}
                                value={includeUnreadable}
                                onValueChange={setIncludeUnreadable}
                                disabled={busy}
                                testID="unowned-include-unreadable"
                            />
                        )}
                    </View>
                )}
            </BottomModal>
        </ScreenWrapper>
    );
}

const styles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({
        notices: { gap: spacing.sm, marginBottom: layout.sectionGap },
        form: { gap: spacing.md },
    })
);
