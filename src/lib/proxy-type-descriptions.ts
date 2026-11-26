/**
 * One line on what each proxy type lets its proxy do — the words the TAO.app extension shows
 * (`PROXY_TYPE_DESCRIPTIONS`, wallet-tao-app src/domain/proxy.ts), and its types since.
 *
 * Which types exist is the runtime's word (`get_proxy_types`); these are only their captions. The
 * runtime carries no words of its own for them yet — a type it adds before this list does goes
 * without a caption, never with a guess.
 */
export const PROXY_TYPE_DESCRIPTIONS: Readonly<Record<string, string>> = {
    Any: 'Full access — can perform any operation',
    Owner: 'Manage subnet identity and settings',
    NonCritical: 'Everything except critical operations',
    NonTransfer: 'Everything except token transfers',
    NonFungible: 'Everything except tokens and registrations',
    Staking: 'Add, remove, swap, and move stake',
    Registration: 'Register neurons on subnets',
    Transfer: 'Transfer TAO between accounts',
    SmallTransfer: 'Transfer small amounts of TAO',
    ChildKeys: 'Manage child key relationships',
    SudoUncheckedSetCode: 'Runtime code updates',
    SwapHotkey: 'Swap hotkeys',
    SubnetLeaseBeneficiary: 'Subnet management and configuration',
    RootClaim: 'Root claim operations',
    BasketTrading: 'Rebalance a validator’s own beta basket',
    Validate: 'Manage validator weights, serving endpoints, EVM key association, and commitments',
    Weights: 'Set, commit, and reveal weights only',
};

/** A proxy type's caption, or null for a type this app has no words for. */
export function proxyTypeDescription(type: string): string | null {
    return Object.prototype.hasOwnProperty.call(PROXY_TYPE_DESCRIPTIONS, type)
        ? PROXY_TYPE_DESCRIPTIONS[type]
        : null;
}
