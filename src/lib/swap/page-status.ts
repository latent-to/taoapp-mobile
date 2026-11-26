export type SwapPageStatus =
    | { kind: 'ready' }
    | { kind: 'loading'; what: 'balances' | 'subnets' }
    | {
          kind: 'failed';
          source: 'balances' | 'subnets';
          retry: 'portfolio' | 'subnet-trade';
      };

export interface SwapBalancesSourceInput {
    walletHydrated: boolean;
    hasActiveWallet: boolean;
    hasVisibleCurrentSnapshot: boolean;
    liveReadFailed: boolean;
}

export type SwapSubnetsSourceInput =
    | {
          mode: 'backend';
          hasVisibleSource: boolean;
          liveReadFailed: boolean;
      }
    | {
          mode: 'chain';
          hasVisibleSource: boolean;
          liveReadFailed: boolean;
      };

type SourceState = 'ready' | 'loading' | 'failed';

function resolveBalancesState(input: SwapBalancesSourceInput): SourceState {
    if (!input.walletHydrated) return 'loading';
    if (!input.hasActiveWallet) return 'ready';
    if (input.hasVisibleCurrentSnapshot) return 'ready';
    if (input.liveReadFailed) return 'failed';
    return 'loading';
}

function resolveSubnetsState(input: SwapSubnetsSourceInput): SourceState {
    if (input.hasVisibleSource) return 'ready';
    if (input.liveReadFailed) return 'failed';
    return 'loading';
}

export function resolveSwapPageStatus(args: {
    balances: SwapBalancesSourceInput;
    subnets: SwapSubnetsSourceInput;
}): SwapPageStatus {
    const balances = resolveBalancesState(args.balances);
    if (args.balances.walletHydrated && !args.balances.hasActiveWallet) return { kind: 'ready' };
    if (balances === 'failed') return { kind: 'failed', source: 'balances', retry: 'portfolio' };
    if (balances === 'loading') return { kind: 'loading', what: 'balances' };

    const subnets = resolveSubnetsState(args.subnets);
    if (subnets === 'failed') {
        return {
            kind: 'failed',
            source: 'subnets',
            retry: args.subnets.mode === 'backend' ? 'portfolio' : 'subnet-trade',
        };
    }
    if (subnets === 'loading') return { kind: 'loading', what: 'subnets' };

    return { kind: 'ready' };
}

export function shouldShowSwapHeaderBalance(args: {
    pageStatus: SwapPageStatus;
    hasActiveWallet: boolean;
    hasVisibleCurrentSnapshot: boolean;
}): boolean {
    return (
        args.pageStatus.kind === 'ready' && args.hasActiveWallet && args.hasVisibleCurrentSnapshot
    );
}
