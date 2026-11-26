import type { TaoNetworkId } from '@/src/config/tao-network';

/** A network's name as the app says it. Dependency-free, so pure modules can name one. */
export function getNetworkDisplayName(
    networkId: TaoNetworkId
): 'Finney' | 'Testnet' | 'Custom Network' {
    switch (networkId) {
        case 'finney':
            return 'Finney';
        case 'testnet':
            return 'Testnet';
        case 'custom':
            return 'Custom Network';
    }
}
