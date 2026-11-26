/**
 * Everything else about the account, in one sheet as the Pending item's (2026-10-22): the
 * default route drawn account by account, what it holds, and its technical rows — each its own
 * block, a line between them and none between a block's rows. The route's accounts copy. What is
 * done with the account — a pure's metadata given away, a multisig's setup shared — is its menu's
 * (⋯), never a second door here (2026-10-30).
 */
import React from 'react';
import { BottomModal } from '@/src/components/BottomModal';
import { CallPath } from '@/src/components/proxy/CallPath';
import { DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import type { AccountDetailsModel, DetailRow } from '@/src/lib/account-details';

export function AccountDetailsSheet({
    visible,
    onClose,
    onCloseComplete,
    sheet,
    labelOf,
}: {
    visible: boolean;
    onClose: () => void;
    /** After the sheet has gone: where its row leads opens then. */
    onCloseComplete: () => void;
    sheet: AccountDetailsModel['sheet'];
    labelOf: (account: string) => string;
}) {
    const row = (entry: DetailRow) => (
        <DetailsRow
            key={entry.label}
            label={entry.label}
            value={entry.value}
            {...(entry.help ? { help: entry.help } : {})}
        />
    );
    const group = (title: string, rows: readonly DetailRow[]) =>
        rows.length > 0 ? (
            <DetailsGroup title={title} touchTarget>
                {rows.map(row)}
            </DetailsGroup>
        ) : null;
    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onCloseComplete={onCloseComplete}
            title="Details"
        >
            <SheetBlocks testID="account-details-sheet">
                {sheet.route ? (
                    <CallPath
                        hops={sheet.route.hops}
                        accounts={sheet.route.accounts}
                        labelOf={labelOf}
                        copyable
                        testID="account-details-path"
                    />
                ) : null}
                {group('Holdings', sheet.holdings)}
                {group('Technical', sheet.technical)}
            </SheetBlocks>
        </BottomModal>
    );
}
