export const CHAIN_PALLETS = {
    adminUtils: 'AdminUtils',
    balances: 'Balances',
    multisig: 'Multisig',
    proxy: 'Proxy',
    subtensorModule: 'SubtensorModule',
    sudo: 'Sudo',
    system: 'System',
} as const;

export const CHAIN_CALLS = {
    addProxy: 'add_proxy',
    approveAsMulti: 'approve_as_multi',
    addStake: 'add_stake',
    burnedRegister: 'burned_register',
    registerNetwork: 'register_network',
    startCall: 'start_call',
    sudo: 'sudo',
    sudoSetNetworkRateLimit: 'sudo_set_network_rate_limit',
    transferKeepAlive: 'transfer_keep_alive',
} as const;

export const CHAIN_STORAGE = {
    announcements: 'Announcements',
    multisigs: 'Multisigs',
    networkRateLimit: 'NetworkRateLimit',
    networksAdded: 'NetworksAdded',
    networkRegisteredAt: 'NetworkRegisteredAt',
    proxies: 'Proxies',
    systemAccount: 'Account',
    uids: 'Uids',
} as const;

export const CHAIN_CONSTANTS = {
    announcementDepositBase: 'AnnouncementDepositBase',
    announcementDepositFactor: 'AnnouncementDepositFactor',
    initialStartCallDelay: 'InitialStartCallDelay',
} as const;
