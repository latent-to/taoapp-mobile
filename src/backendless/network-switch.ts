/** What a developer is told is off before switching away from Finney. */
import type { TaoNetworkProfile } from '@/src/config/tao-network';
import { hasTaoAppRelay, offers } from '@/src/backendless/features';

export { CUSTOM_NETWORK_SWITCH_NOTE, TESTNET_SWITCH_HEADING } from '@/src/backendless/wording';

/**
 * Takes the profile rather than its capabilities because the relay is described by the
 * profile: encryption is a chain feature and never goes away, only our relay does.
 */
export function getNetworkSwitchUnavailableServices(profile: TaoNetworkProfile): string[] {
    const capabilities = profile.capabilities;
    const unavailable: string[] = [];
    if (
        !capabilities.api ||
        !offers(capabilities, 'subnetAnalytics') ||
        !capabilities.backendTransactions
    ) {
        unavailable.push('TAOApp API, analytics and transaction history');
    }
    if (!offers(capabilities, 'savant')) unavailable.push('Savant and MCP');
    if (!offers(capabilities, 'push')) unavailable.push('Alerts and push notifications');
    if (!offers(capabilities, 'usd')) unavailable.push('USD values');
    // Naming the relay, not the shield: encrypted submission still works here, the user
    // just signs and pays for the wrapper themselves instead of the relay doing it.
    if (!offers(capabilities, 'mevShield')) {
        unavailable.push('MEV Shield (this runtime has no shield pallet)');
    } else if (!hasTaoAppRelay(profile)) {
        unavailable.push('MEV Shield relay (encryption still works)');
    }
    return unavailable;
}
