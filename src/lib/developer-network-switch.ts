import type { KnownTaoNetworkId, TaoNetworkId } from '@/src/config/tao-network';

export function getDeveloperNetworkFailureMessage(message: string): string {
    return `${message} Keep TAOApp open and unlocked. If the target is not active, try again. If it is already active, switch to another network before trying again.`;
}

export type DeveloperNetworkSwitchResult =
    | { readonly status: 'unchanged' }
    | { readonly status: 'switched' }
    | { readonly status: 'failed'; readonly message: string };

export class DeveloperNetworkSwitchController {
    private pending: Promise<DeveloperNetworkSwitchResult> | null = null;

    constructor(
        private readonly currentNetwork: () => TaoNetworkId,
        private readonly switchNetwork: (networkId: KnownTaoNetworkId) => Promise<void>
    ) {}

    select(networkId: KnownTaoNetworkId): Promise<DeveloperNetworkSwitchResult> {
        if (networkId === this.currentNetwork()) {
            return Promise.resolve({ status: 'unchanged' });
        }
        if (this.pending) return this.pending;
        this.pending = this.perform(networkId).finally(() => {
            this.pending = null;
        });
        return this.pending;
    }

    private async perform(networkId: KnownTaoNetworkId): Promise<DeveloperNetworkSwitchResult> {
        try {
            await this.switchNetwork(networkId);
            return { status: 'switched' };
        } catch (error) {
            return {
                status: 'failed',
                message:
                    error instanceof Error
                        ? error.message
                        : 'Could not switch network. Check the connection and try again.',
            };
        }
    }
}

export class DeveloperMenuSessionController {
    private epoch = 0;
    private visible: boolean;

    constructor(visible = false) {
        this.visible = visible;
    }

    setVisible(visible: boolean): number {
        if (visible !== this.visible) {
            this.visible = visible;
            this.epoch += 1;
        }
        return this.epoch;
    }

    capture(): number {
        return this.epoch;
    }

    canPublish(epoch: number): boolean {
        return this.visible && epoch === this.epoch;
    }
}
