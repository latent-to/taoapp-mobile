/**
 * What the app says where a network lacks something Finney has. One place, so the same
 * absence reads the same on every screen that meets it. The decision of whether a thing is
 * there is `features.ts`; this is only how its absence is put.
 */
import type { KnownTaoNetworkId, TaoNetworkId, TaoNetworkProfile } from '@/src/config/tao-network';
import { getNetworkDisplayName } from '@/src/lib/network-name';

/** A site's account kept for another network, out of view on this one (Manage site). */
export const keptOnNetwork = (networkId: KnownTaoNetworkId): string =>
    `On ${getNetworkDisplayName(networkId)}`;

/** A feature, page or tab the network does not offer. */
export const unavailableOnNetwork = (networkId: TaoNetworkId): string =>
    `Unavailable on ${getNetworkDisplayName(networkId)}`;

/**
 * An account that acts through others (a proxy's real, a multisig, a pure proxy) with no route
 * on the network in view: it is not watch-only, its relations are another network's (§7.8).
 */
export const NO_ACCESS_HERE = 'No access here';

/** The same account where the route search was cut short: access is not proven either way. */
export const ACCESS_NOT_PROVEN = 'Could not prove access';

/** A site's connection link, opened on a network where sites cannot connect. */
export const DAPP_CONNECT_UNAVAILABLE_HERE = 'Connecting sites is not available on this network';

/** The runtime has no call for the operation (a custom node). */
export const OPERATION_UNAVAILABLE_HERE = 'Unavailable on this network';
export const SEND_UNAVAILABLE_HERE = 'Send unavailable here';
export const SEND_UNAVAILABLE_ERROR = 'Send is unavailable on the active network.';

export type CustomDirectOperation = 'send' | 'stake' | 'trade';

export function getCustomDirectOperationUnavailableMessage(
    operation: CustomDirectOperation
): string {
    if (operation === 'send') {
        return 'Send is unavailable: this Custom Network runtime does not expose a supported Balances transfer call.';
    }
    if (operation === 'stake') {
        return 'Stake and Unstake are unavailable: this Custom Network runtime does not expose the required Subtensor calls.';
    }
    return 'Buy and Sell are unavailable: this Custom Network runtime does not expose the required Subtensor calls and runtime APIs.';
}

/** Why a transfer was refused before signing, for the error the send flow raises. */
export const sendUnavailableMessage = (profile: Pick<TaoNetworkProfile, 'kind'>): string =>
    profile.kind === 'custom'
        ? getCustomDirectOperationUnavailableMessage('send')
        : SEND_UNAVAILABLE_ERROR;

/** Under the balance: the backend keeps an account's balance history. */
export const balanceHistoryUnavailable = (networkId: TaoNetworkId): string =>
    `Balance history unavailable on ${getNetworkDisplayName(networkId)}`;

/** In a position's chart, which draws the same backend history. */
export const historyUnavailable = (networkId: TaoNetworkId): string =>
    `History unavailable on ${getNetworkDisplayName(networkId)}`;

/** Where the network runs no TAO.app relay. */
export const RELAY_NOT_HERE = 'Not on this network';
export const NO_RELAY_CHOOSE_ACCOUNT = 'No relay on this network — choose an account';

/** Above the subnet list read from the chain; a custom node is named by what it is. */
export const onChainSubnetsTitle = (networkId: TaoNetworkId): string =>
    `${networkId === 'custom' ? 'Custom RPC' : getNetworkDisplayName(networkId)} on-chain data`;
export const ON_CHAIN_SUBNETS_NOTE =
    'Current TAO prices are shown directly from the selected RPC. Backend analytics and subnet detail are unavailable on this network.';

/** A pure proxy's creation block the node no longer holds: off Finney the node is its own archive. */
export const CREATION_BLOCK_NOT_HELD =
    'This node no longer holds that block. Enter the creation point instead.';

/** The runtime has no pallet for these (an older or foreign node). */
export const BASKETS_NOT_HERE = 'Baskets are not available on this network.';
export const ROOT_CLAIMS_NOT_HERE = 'Root claims are not available on this network.';
export const LOCKS_NOT_HERE = 'Locked stake is not available on this network.';

/** The developer's switch sheet: the heading over what Testnet lacks, and a custom node's note. */
export const TESTNET_SWITCH_HEADING = 'Off on Testnet:';
export const CUSTOM_NETWORK_SWITCH_NOTE =
    'A node proven to be on Finney’s or Testnet’s chain works as that network; any other is kept on this phone until you leave.';

/** Your own node, on the Developers screen: the network it was proven to be, or neither. */
export const ownNodeMatches = (networkId: KnownTaoNetworkId): string =>
    `Matches ${getNetworkDisplayName(networkId)}`;
export const OWN_NODE_KEPT_HERE = 'Kept on this phone until you leave';

/**
 * A removal view's chain facts are read on the network in view alone: said beside them,
 * naming no network.
 */
export const REMOVAL_CHECKED_HERE = 'Checked on this network only.';

/**
 * Why "This phone and chain" is inactive for a proxy account, and why its page has nothing to end:
 * a fresh read found no key here its proxy. A gone pure says it in its own removal line.
 */
export const NO_CHAIN_REMOVAL = 'No key on this phone is its proxy on the chain.';

/** The network's name where it is not Finney — a page that says which chain it reads. */
export const otherNetworkName = (networkId: TaoNetworkId): string | null =>
    networkId === 'finney' ? null : getNetworkDisplayName(networkId);
