export interface PortfolioSourceObservations {
    walletObservedAt: number | null;
    screenerObservedAt: number | null;
}

export interface PortfolioRefreshOutcome {
    walletSucceeded: boolean;
    screenerSucceeded: boolean;
}

/** Advances only sources that succeeded in this refresh; failed sources retain their age. */
export function advancePortfolioSourceObservations(
    current: PortfolioSourceObservations,
    outcome: PortfolioRefreshOutcome,
    observedAt: number
): PortfolioSourceObservations {
    if (!Number.isSafeInteger(observedAt) || observedAt < 0) {
        throw new Error('Invalid portfolio observation timestamp');
    }
    return {
        walletObservedAt: outcome.walletSucceeded ? observedAt : current.walletObservedAt,
        screenerObservedAt: outcome.screenerSucceeded ? observedAt : current.screenerObservedAt,
    };
}
