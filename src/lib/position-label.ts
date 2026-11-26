/**
 * How a staked position is named and which unit it is counted in — one rule for Pro's
 * holdings, Lite's assets and the position sheet both open.
 */

/** The fields of a subnet's presentation that naming needs. */
export interface PositionLabelSource {
    subnetName?: string | null;
    tokenSymbol?: string | null;
}

export interface PositionLabel {
    name: string;
    symbol: string;
}

/**
 * Root is TAO itself and is always "Root" in τ. Any other subnet uses its presentation
 * name and token, falling back to "Subnet N" and α when either is missing or blank.
 */
export function positionLabel(netuid: number, subnet?: PositionLabelSource | null): PositionLabel {
    if (netuid === 0) return { name: 'Root', symbol: 'τ' };
    return {
        name: subnet?.subnetName?.trim() || `Subnet ${netuid}`,
        symbol: subnet?.tokenSymbol?.trim() || 'α',
    };
}
