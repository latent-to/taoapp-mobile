export type SubnetsPageStatus =
    | { kind: 'ready' }
    | { kind: 'loading' }
    | { kind: 'failed'; source: 'backend' | 'chain'; retry: 'portfolio' | 'subnet-trade' };

export type SubnetsSourceInput =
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

export function resolveSubnetsPageStatus(input: SubnetsSourceInput): SubnetsPageStatus {
    if (input.hasVisibleSource) return { kind: 'ready' };
    if (input.liveReadFailed) {
        return input.mode === 'backend'
            ? { kind: 'failed', source: 'backend', retry: 'portfolio' }
            : { kind: 'failed', source: 'chain', retry: 'subnet-trade' };
    }
    return { kind: 'loading' };
}
