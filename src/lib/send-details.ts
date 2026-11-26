/**
 * What a transfer takes from the account it sends from, as its details sheet totals it: the
 * amount and the fees that account pays now. A fee paid by another account on the route, or
 * later by whoever runs an announced call, is listed with its payer and never added; a deposit
 * is held, not spent, and never added either. All in rao (Amount Invariant).
 */
import type { PublicKeyHex } from './proxy-relations';
import type { StageKind } from './route-calls';
import { costCardShape, routeCostRows, type CostRow } from './route-cost-rows';
import type { CostLine, CostWarning, RouteCosts } from './route-costs';
import type { ResolvedRoute } from './route-resolver';
import { routeOutcome, type ChooserInput, type RouteOutcome } from './route-chooser';
import type { RouteHop } from './route-preferences';
import { routeAnnounceWait } from './signing-route';

export function sendTotalRao(input: {
    readonly amountRao: bigint;
    /** Without a route: the network fee, null while it is unknown. */
    readonly feeRao?: bigint | null;
    /** Through a route: its cost lines, the kind of each stage, the account it sends from. */
    readonly route?: {
        readonly lines: readonly CostLine[];
        readonly stages: readonly StageKind[];
        readonly sender: PublicKeyHex;
    };
}): bigint | null {
    if (!input.route) return input.feeRao == null ? null : input.amountRao + input.feeRao;
    const { lines, stages, sender } = input.route;
    const own = lines.filter(
        line =>
            (line.kind === 'fee' || line.kind === 'envelope-fee') &&
            line.account === sender &&
            stages[line.stage] !== 'execute-announced'
    );
    // Another account pays every fee: the amount is all that leaves, and needs no total.
    if (own.length === 0) return null;
    return own.reduce((sum, line) => sum + line.rao, input.amountRao);
}

/**
 * What the details sheet shows of a transfer signed through a route, said once from its plan:
 * the path, how it signs ("Signs now", or what it waits for — the route chooser's own line), its
 * cost rows and the total. The sheet gets these and never the
 * plan itself — a plan carries bigint arrays (its stage fees), and React's development build
 * throws on one when it logs a changed prop, which leaves the page frozen.
 */
export interface SendRouteDetails {
    readonly hops: readonly RouteHop[];
    readonly accounts: readonly PublicKeyHex[];
    readonly outcome: RouteOutcome | null;
    readonly costTitle: string;
    readonly costRows: readonly CostRow[];
    readonly amountFunding: CostRow | null;
    readonly totalRao: bigint | null;
}

export function sendRouteDetails(input: {
    readonly plan: { readonly route: ResolvedRoute; readonly costs: RouteCosts };
    readonly amountRao: bigint;
    /** Current plan's warnings only when the displayed figures come from a retained plan. */
    readonly warnings?: readonly CostWarning[];
    /** The account it sends from, as the route's cost lines name it. */
    readonly sender: PublicKeyHex | null;
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly thresholdOf: ChooserInput['thresholdOf'];
}): SendRouteDetails {
    const { route, costs } = input.plan;
    const stages = route.stages.map(stage => stage.kind);
    const rows = routeCostRows({
        lines: costs.lines,
        warnings: input.warnings ?? costs.warnings,
        withAmount: true,
        stages,
        labelOf: input.labelOf,
        networkHelp: 'send-network-fee',
        wait: routeAnnounceWait(route),
    });
    const costRows = rows.filter(row => row.kind !== 'amount');
    return {
        hops: route.hops,
        accounts: route.accounts,
        outcome: routeOutcome(route, input.thresholdOf, input.labelOf),
        costTitle: costCardShape(costRows, true).title,
        costRows,
        amountFunding: rows.find(row => row.kind === 'amount' && row.warning) ?? null,
        totalRao:
            input.sender === null
                ? null
                : sendTotalRao({
                      amountRao: input.amountRao,
                      route: { lines: costs.lines, stages, sender: input.sender },
                  }),
    };
}
