/**
 * The transfer's details, as Swap's trade has them: the row under the form
 * (`TransactionDetailsRow`) and the sheet it opens. Every figure of the transfer is in the sheet
 * and none on the page — who sends to whom and how much, who signs it through a route and what
 * it waits for, each fee and deposit with who pays it, and what leaves the account in all.
 * Every money figure is in τ, to the rao: what is shown is what the chain takes.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { CallPath } from '@/src/components/proxy/CallPath';
import { RouteOutcomeLine } from '@/src/components/proxy/RouteOutcomeLine';
import {
    CostRowLine,
    DetailsAccountRow,
    DetailsGroup,
    DetailsRow,
} from '@/src/components/swap/DetailsGroup';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import {
    TransactionDetailsRow,
    TransactionDetailsTitle,
    type DetailsNote,
} from '@/src/components/ui/TransactionDetailsRow';
import {
    feeBreakdownValue,
    formatFeeAmount,
    type FeeBreakdownState,
} from '@/src/lib/fee-breakdown';
import { sendTotalRao, type SendRouteDetails } from '@/src/lib/send-details';
import { spacing, stackFontScale } from '@/src/theme';
import { useFontScale } from '@/src/hooks/useFontScale';

export interface SendTransactionDetailsProps {
    /** Ready once the transfer is priced; the row opens nothing before. */
    state: FeeBreakdownState;
    /** Asks for the fee again when it could not be established. */
    onRetry?: () => void;
    sender: string;
    senderName: string;
    /** The recipient once its address is whole; null before. */
    recipient: string | null;
    recipientName: string;
    amountRao: bigint;
    /** Without a route: the network fee, null while it is unknown. */
    feeRao: bigint | null;
    /** Through a route: its path and costs as `sendRouteDetails` says them; null for a direct send. */
    route: SendRouteDetails | null;
    labelOf: (account: string) => string;
    /**
     * What the sheet says before its figures: the slider's one sentence first, then why the
     * signer must be chosen — ordered by the screen.
     */
    notes?: readonly DetailsNote[];
    /** True while a transfer is in the air: the sheet closes and the row opens nothing. */
    blocked?: boolean;
    testID?: string;
}

export function SendTransactionDetails({
    state,
    onRetry,
    sender,
    senderName,
    recipient,
    recipientName,
    amountRao,
    feeRao,
    route,
    labelOf,
    notes = [],
    blocked = false,
    testID = 'send-details',
}: SendTransactionDetailsProps) {
    const [open, setOpen] = useState(false);
    // At large type each row stacks, as Swap's sheet does.
    const stacked = useFontScale() >= stackFontScale;
    useEffect(() => {
        if (blocked) setOpen(false);
    }, [blocked]);

    const totalRao = route ? route.totalRao : sendTotalRao({ amountRao, feeRao });

    return (
        <>
            <TransactionDetailsRow
                state={state}
                onPress={() => setOpen(true)}
                onRetry={onRetry}
                blocked={blocked}
                hasNote={notes.length > 0 || !!route?.amountFunding}
                testID={testID}
            />
            <BottomModal
                visible={open && !blocked}
                onClose={() => setOpen(false)}
                title={<TransactionDetailsTitle />}
            >
                <SheetBlocks testID={`${testID}-sheet`}>
                    {notes.map(note => (
                        <InlineNotice
                            key={note.key}
                            tone={note.tone}
                            text={note.text}
                            {...(note.helpTopic ? { helpTopic: note.helpTopic } : {})}
                            testID={`${testID}-note-${note.key}`}
                        />
                    ))}
                    <DetailsGroup key="transfer" title="Transfer">
                        <DetailsAccountRow
                            label="From"
                            address={sender}
                            name={senderName}
                            testID={`${testID}-from`}
                        />
                        {recipient !== null && (
                            <DetailsAccountRow
                                label="To"
                                address={recipient}
                                name={recipientName}
                                testID={`${testID}-to`}
                            />
                        )}
                        <DetailsRow
                            label="Amount"
                            value={formatFeeAmount(amountRao)}
                            warning={route?.amountFunding?.warning}
                            note={route?.amountFunding?.note}
                            stacked={stacked}
                            testID={`${testID}-amount`}
                        />
                    </DetailsGroup>
                    {route && (
                        <View key="route" style={styles.route}>
                            <CallPath
                                hops={route.hops}
                                accounts={route.accounts}
                                labelOf={labelOf}
                                actorRole="signs"
                                copyable
                                testID={`${testID}-route`}
                            />
                            {/* How it signs, as the route chooser says it: now, or what it
                                waits for. */}
                            <RouteOutcomeLine
                                outcome={route.outcome}
                                labelOf={labelOf}
                                testID={`${testID}-route-outcome`}
                            />
                        </View>
                    )}
                    <DetailsGroup key="costs" title={route ? route.costTitle : 'Fees'}>
                        {route
                            ? route.costRows.map((row, at) => (
                                  <CostRowLine
                                      key={`cost-${row.label}-${at}`}
                                      row={row}
                                      stacked={stacked}
                                  />
                              ))
                            : [
                                  <DetailsRow
                                      key="fee"
                                      label="Network fee"
                                      value={feeBreakdownValue(state, feeRao)}
                                      help="send-network-fee"
                                      stacked={stacked}
                                  />,
                              ]}
                        {totalRao !== null && (
                            <DetailsRow
                                label="Total"
                                value={formatFeeAmount(totalRao)}
                                help="send-total"
                                total
                                stacked={stacked}
                                testID={`${testID}-total`}
                            />
                        )}
                    </DetailsGroup>
                </SheetBlocks>
            </BottomModal>
        </>
    );
}

const styles = StyleSheet.create({
    route: {
        gap: spacing.sm,
    },
});
