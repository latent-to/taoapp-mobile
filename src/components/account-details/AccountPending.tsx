/**
 * What is pending on an account — its own announcements, those against it, and its multisigs'
 * operations — under the Pending list's own name (2026-10-27), each row as that list
 * draws it, opening the item where it is acted on.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { PendingItemView } from '@/src/components/pending/PendingItemView';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import type { PendingRowGroup } from '@/src/hooks/usePendingRows';
import { spacing } from '@/src/theme';

export function AccountPending({
    groups,
    onOpen,
}: {
    groups: readonly PendingRowGroup[];
    /** The item's page, read on the account it runs as. */
    onOpen: (account: string, key: string) => void;
}) {
    const count = groups.reduce((sum, group) => sum + group.rows.length, 0);
    return (
        <View style={styles.block} testID="account-details-pending">
            <GroupTitle title={`Pending · ${count}`} />
            {groups.flatMap(group =>
                group.rows.map(entry => (
                    <PendingItemView
                        key={entry.key}
                        mode="row"
                        kind={entry.kind}
                        title={entry.title}
                        badge={entry.badge}
                        mark={entry.mark}
                        line={entry.line}
                        subject={entry.subject}
                        onPress={() => onOpen(group.wallet.address, entry.key)}
                        testID={`account-details-pending-${entry.key}`}
                    />
                ))
            )}
        </View>
    );
}

const styles = StyleSheet.create({ block: { gap: spacing.xs } });
