import { isDustHolding } from './holdings-valuation';
import type { SwapPositionEntry } from './swap/positions';
import { ROOT_NETUID } from './swap/types';

/** One validator's share of the position, in the subnet's own units and in TAO. */
export interface AssetValidatorRow {
    readonly hotkey: string;
    /** The identity name when one is known; empty otherwise — the caller truncates the hotkey. */
    readonly name: string;
    readonly alphaRao: bigint;
    /** Null when the subnet has no price: unknown, not nothing. */
    readonly taoValueRao: bigint | null;
}

export interface AssetDetail {
    /** Root holds TAO itself; its amounts wear τ, not α. */
    readonly isRoot: boolean;
    readonly validators: AssetValidatorRow[];
}

/**
 * Per-validator rows for one subnet, which the Assets list aggregates away. Built from the
 * valued positions (holdings-valuation), so every figure is the rao the wallet row sums,
 * and it works with no backend — only the identity names degrade. Largest stake first.
 */
export function selectAssetDetail({
    positions,
    netuid,
    nameByHotkey,
    minStakeRao,
}: {
    positions: readonly SwapPositionEntry[];
    netuid: number;
    nameByHotkey: ReadonlyMap<string, string>;
    /** The display dust rule's threshold; null falls back to its floor (isDustHolding). */
    minStakeRao: bigint | null;
}): AssetDetail {
    const byHotkey = new Map<string, { alphaRao: bigint; taoValueRao: bigint | null }>();
    for (const position of positions) {
        if (position.netuid !== netuid || position.alphaRao <= 0n) continue;
        const held = byHotkey.get(position.hotkey);
        byHotkey.set(
            position.hotkey,
            held
                ? {
                      alphaRao: held.alphaRao + position.alphaRao,
                      taoValueRao:
                          held.taoValueRao === null || position.taoValueRao === null
                              ? null
                              : held.taoValueRao + position.taoValueRao,
                  }
                : { alphaRao: position.alphaRao, taoValueRao: position.taoValueRao }
        );
    }

    // The same dust rule as the wallet rows, per validator. The sheet's header keeps the
    // subnet's whole alpha, so the drawn rows may undershoot it by the dust's worth —
    // but never all the way to an empty sheet: when every validator is dust while their
    // sum is not, the rows stay, because hiding all of them would explain nothing.
    const entries = [...byHotkey.entries()];
    const kept = entries.filter(([, held]) => !isDustHolding(held, minStakeRao));
    const validators = (kept.length > 0 ? kept : entries)
        .map(([hotkey, held]) => ({ hotkey, name: nameByHotkey.get(hotkey) ?? '', ...held }))
        .sort((left, right) =>
            left.alphaRao === right.alphaRao
                ? left.hotkey.localeCompare(right.hotkey)
                : left.alphaRao > right.alphaRao
                  ? -1
                  : 1
        );

    return { isRoot: netuid === ROOT_NETUID, validators };
}
