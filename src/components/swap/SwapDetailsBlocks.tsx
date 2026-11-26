/**
 * The body of the swap's details, the live sheet's and the frozen review's alike, so the two
 * cannot lay one trade out differently (2026-10-27): everything about the side sold —
 * its amount, how far its pool moves, its price and the validator it leaves — then the same
 * about the side bought, then the guard, the fees and how it is sent. Each block is captioned
 * by its side's name and logo; a dotted line parts the blocks, and the unfold closes the list.
 * Every money figure is in τ; a rate and a limit are a ratio of the two tokens and stay one.
 *
 * Folded, the sheet is the decision: amounts, impact, prices, the guard and the total fee. The
 * validators, the fee's parts, a partial fill and the delivery unfold on request; the
 * validators only in Advanced — Simple picks them by policy.
 */
import React from 'react';
import { type Animated } from 'react-native';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import {
    DetailsAccountRow,
    DetailsDisclosure,
    DetailsDisclosureRow,
    DetailsGroup,
    DetailsRow,
    DetailsSubRow,
    SwapFeesGroup,
} from '@/src/components/swap/DetailsGroup';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import type { HelpContent, HelpTopicId } from '@/src/lib/help-topics';
import type { SwapExecution } from '@/src/lib/swap/execution';
import type { SwapCostRow } from '@/src/lib/swap/fee-costs';
import type { ProtectionRow } from '@/src/lib/swap/limit-price';
import type { PriceImpactRow, SwapPriceRow } from '@/src/lib/swap/price-impact';
import type { Ratio } from '@/src/lib/swap/rational';
import { formatRaoDown } from '@/src/lib/swap/amount';
import { taoWorthText } from '@/src/lib/swap/tao-worth';
import type { SwapSide } from '@/src/lib/swap/types';

/** One side of the trade as its block states it. */
export interface SwapSideBlock {
    readonly side: SwapSide;
    readonly name: string;
    /** What changes hands on this side — the review's; the live sheet has no amount yet. */
    readonly amount?: {
        readonly label: string;
        readonly value: string;
        readonly flash?: Animated.Value;
        readonly help?: HelpContent;
    };
}

export function SwapDetailsBlocks({
    source,
    dest,
    impact,
    prices,
    priceFlash,
    protection,
    costs,
    totalFees,
    feeFlash,
    execution,
    sourceTaoRate,
    sourceUnit,
    showValidators,
    mevHelp,
    expanded,
    onToggle,
    stacked,
    idPrefix,
}: {
    source: SwapSideBlock;
    dest: SwapSideBlock;
    impact: readonly PriceImpactRow[];
    /** The traded tokens' τ prices and, for two subnets, the rate between them. */
    prices: readonly SwapPriceRow[];
    priceFlash?: Animated.Value;
    protection: readonly ProtectionRow[];
    costs: readonly SwapCostRow[];
    /** The sum of the fees as the sheet states it — "Unavailable" included, never a bare zero. */
    totalFees: string;
    feeFlash?: Animated.Value;
    execution: SwapExecution;
    /** τ per source token, for the positions a sale draws from; null where it is not read. */
    sourceTaoRate: Ratio | null;
    /** The source token's own sign, for a position while its price is not read. */
    sourceUnit: string;
    showValidators: boolean;
    /** Where the MEV Shield row points for its explanation. */
    mevHelp?: HelpTopicId;
    expanded: boolean;
    onToggle: () => void;
    stacked: boolean;
    idPrefix: string;
}) {
    const validators = expanded && showValidators;

    const sideRows = (key: 'source' | 'dest', block: SwapSideBlock) => {
        const rows: React.ReactElement[] = [];
        if (block.amount) {
            rows.push(
                <DetailsRow
                    key="amount"
                    label={block.amount.label}
                    value={block.amount.value}
                    {...(block.amount.flash ? { flash: block.amount.flash } : {})}
                    {...(block.amount.help ? { help: block.amount.help } : {})}
                    stacked={stacked}
                />
            );
        }
        for (const row of impact.filter(entry => entry.key === key)) {
            rows.push(
                <DetailsRow
                    key="impact"
                    label="Price impact"
                    value={row.value}
                    tone={row.severity}
                    help="swap-price-impact"
                    stacked={stacked}
                />
            );
        }
        for (const row of prices.filter(entry => entry.key === key)) {
            rows.push(
                <DetailsRow
                    key="price"
                    label="Price"
                    value={row.value}
                    warning={row.live === false ? 'swap-price-not-live' : undefined}
                    {...(priceFlash ? { flash: priceFlash } : {})}
                    stacked={stacked}
                />
            );
        }
        if (validators && key === 'source' && execution.source?.kind === 'single') {
            rows.push(
                <DetailsAccountRow
                    key="validator"
                    label="From validator"
                    address={execution.source.hotkey}
                    name={execution.source.name}
                    testID={`${idPrefix}-from-validator`}
                />
            );
        }
        if (validators && key === 'source' && execution.source?.kind === 'multi') {
            rows.push(
                <DetailsDisclosureRow
                    key="validators"
                    label="From validators"
                    value={`${execution.source.count}`}
                    stacked={stacked}
                    testID={`${idPrefix}-from-validators`}
                >
                    {execution.source.entries.map(entry => (
                        <DetailsSubRow
                            key={entry.hotkey}
                            address={entry.hotkey}
                            name={entry.name}
                            // A held position's worth: down; its own token while unpriced.
                            value={
                                sourceTaoRate
                                    ? taoWorthText(entry.amountRao, sourceTaoRate, 'down')
                                    : `${formatRaoDown(entry.amountRao)} ${sourceUnit}`
                            }
                        />
                    ))}
                </DetailsDisclosureRow>
            );
        }
        if (validators && key === 'dest' && execution.dest) {
            rows.push(
                <DetailsAccountRow
                    key="validator"
                    label="To validator"
                    address={execution.dest.hotkey}
                    name={execution.dest.name}
                    testID={`${idPrefix}-to-validator`}
                />
            );
        }
        return rows;
    };

    const sideBlock = (key: 'source' | 'dest', block: SwapSideBlock) => {
        const rows = sideRows(key, block);
        return rows.length === 0 ? null : (
            <DetailsGroup
                key={key}
                title={block.name}
                mark={
                    <SubnetLogo
                        netuid={block.side.kind === 'netuid' ? block.side.netuid : 0}
                        size="md"
                    />
                }
            >
                {rows}
            </DetailsGroup>
        );
    };

    const guard = [
        ...prices
            .filter(row => row.key === 'rate')
            .map(row => (
                <DetailsRow
                    key="rate"
                    label={row.label}
                    value={row.value}
                    {...(priceFlash ? { flash: priceFlash } : {})}
                    stacked={stacked}
                />
            )),
        ...protection.map(row => (
            <DetailsRow
                key={row.key}
                label={row.label}
                value={row.value}
                warning={row.warning}
                stacked={stacked}
            />
        )),
        ...(validators && execution.allowPartial
            ? [<DetailsRow key="partial" label="Partial fill" value="Allowed" stacked={stacked} />]
            : []),
    ];

    const blocks = [
        sideBlock('source', source),
        sideBlock('dest', dest),
        guard.length > 0 ? (
            <DetailsGroup key="protection" title="Protection">
                {guard}
            </DetailsGroup>
        ) : null,
        <SwapFeesGroup
            key="fees"
            costs={costs}
            totalValue={totalFees}
            expanded={expanded}
            stacked={stacked}
            {...(feeFlash ? { flash: feeFlash } : {})}
        />,
        expanded ? (
            <DetailsGroup key="delivery" title="Delivery">
                <DetailsRow
                    label="MEV Shield"
                    value={execution.mevShield}
                    help={mevHelp}
                    stacked={stacked}
                />
            </DetailsGroup>
        ) : null,
        <DetailsDisclosure
            key="disclosure"
            expanded={expanded}
            onToggle={onToggle}
            testID={`${idPrefix}-more`}
        />,
    ].filter(block => block !== null);

    return <SheetBlocks ruledAbove>{blocks}</SheetBlocks>;
}
