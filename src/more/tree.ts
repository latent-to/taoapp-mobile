/**
 * The More tab's map: every place the fifth tab leads, declared in the order it is
 * shown. A row is a door and nothing else — the screens behind the doors own their
 * state — so adding a destination to the app is one entry here, never a new tab.
 *
 * This is deliberately not a page of the Settings tree: Settings keeps its own root and
 * its schema, and More only holds the door to it.
 */
import { offers } from '@/src/backendless/features';
import { isShown, type SettingsContext, type SettingsIcon } from '@/src/settings/schema';

/** A door in the More list: where it leads, and how the row is drawn. */
export interface MoreRow {
    id: string;
    title: string;
    /** Its icon from the one set, by meaning. */
    icon: SettingsIcon;
    /**
     * One line under the title where a group lists its doors as rows (Root); the hub shows the
     * title alone, as tiles or as rows.
     */
    description?: string;
    testID: string;
    /**
     * Absent, the door is always there. Asked as Settings asks its own rules, of the same
     * context; a section with no door left is not drawn.
     */
    visible?: (context: SettingsContext) => boolean;
    target:
        | { kind: 'more'; route: 'Settings' }
        | {
              kind: 'root';
              route:
                  | 'Accounts'
                  | 'ClaimRoot'
                  | 'Baskets'
                  | 'MyValidators'
                  | 'SubnetAdmin'
                  | 'Developer'
                  | 'AppAbout'
                  | 'ConnectSite'
                  | 'Pending'
                  | 'LockedStake'
                  | 'Activity';
          }
        | { kind: 'root'; route: 'IdentityEdit'; params: { target: 'coldkey' } }
        // A page of the Settings tree that lives in the hub; the page itself is drawn from
        // the tree's declaration, so it is never written twice.
        | { kind: 'root'; route: 'SettingsPage'; params: { page: 'Ledger' | 'BackupRestore' } }
        // A group of doors behind one door, drawn as a flat list on a page of the tab's stack.
        | { kind: 'group'; group: MoreGroupId };
}

/** The groups that sit behind a door of their own rather than on the hub. */
export type MoreGroupId = 'root';

export interface MoreSection {
    id: string;
    /** Every section is named, as Chase names its groups: its tiles or rows have no other anchor. */
    title: string;
    rows: MoreRow[];
}

const withSites = (context: SettingsContext) => offers(context.capabilities, 'dappConnect');
const withRoutes = (context: SettingsContext) => offers(context.capabilities, 'routedSigning');

/**
 * Root dividends and the baskets behind them: the way into a validator's basket and the way
 * out of it, two sides of one mechanism, behind the Root door in Tools. Not gated: whether a
 * runtime previews root claims is learned from the runtime itself, so the screen says "not
 * available" rather than the door guessing from the network profile.
 */
export const MORE_GROUPS: Record<MoreGroupId, MoreSection> = {
    root: {
        id: 'root',
        title: 'Root',
        rows: [
            {
                id: 'claim-root',
                title: 'Claim dividends',
                description: 'Paid into your root stake',
                icon: 'claim',
                testID: 'claim-root-door',
                target: { kind: 'root', route: 'ClaimRoot' },
            },
            {
                // The way into a basket; claiming dividends beside it is the way out. Not
                // gated either: the screen learns from the runtime whether baskets exist here.
                id: 'baskets',
                title: 'Baskets',
                description: "Buy into a validator's basket",
                icon: 'baskets',
                testID: 'baskets-door',
                target: { kind: 'root', route: 'Baskets' },
            },
        ],
    },
};

/**
 * What waits on chain for every account on this phone: approvals and announcements. Not a tile
 * of the hub: its own section heads the hub while something waits, and there is no door to an
 * empty page. Savant names it always.
 */
export const PENDING_DOOR: MoreRow = {
    id: 'pending',
    title: 'Pending',
    icon: 'pending',
    testID: 'pending-door',
    visible: withRoutes,
    target: { kind: 'root', route: 'Pending' },
};

// The account's own things first, the on-chain tools after them, and the app itself last —
// the hub is a place to go somewhere, and Settings is where you end up least often.
export const MORE_SECTIONS: MoreSection[] = [
    {
        // Everything about the accounts on this device: which they are, the sites they sign
        // for, the Ledgers that hold their keys, and how they are kept.
        id: 'wallet',
        title: 'Wallet',
        rows: [
            {
                id: 'manage-accounts',
                title: 'Manage accounts',
                icon: 'accounts',
                testID: 'manage-accounts-door',
                target: { kind: 'root', route: 'Accounts' },
            },
            {
                // A site's QR code or link, read here; its proposal opens over whatever is
                // shown. Only where sites can connect at all.
                id: 'connect-site',
                title: 'Connect to site',
                icon: 'scan-qr',
                testID: 'connect-site-door',
                visible: withSites,
                target: { kind: 'root', route: 'ConnectSite' },
            },
            {
                id: 'ledger',
                title: 'Ledger devices',
                icon: 'ledger',
                testID: 'ledger-door',
                target: { kind: 'root', route: 'SettingsPage', params: { page: 'Ledger' } },
            },
            {
                id: 'backup-restore',
                title: 'Backup & Restore',
                icon: 'restore',
                testID: 'backup-restore-door',
                target: { kind: 'root', route: 'SettingsPage', params: { page: 'BackupRestore' } },
            },
            {
                // What this phone signed and how it ended, on any network. A record, not a
                // to-do like Pending: an empty page is itself an answer, so no gate.
                id: 'activity',
                title: 'Activity',
                icon: 'activity',
                testID: 'activity-door',
                target: { kind: 'root', route: 'Activity' },
            },
        ],
    },
    {
        // On-chain tools for any account, not only an operator's: the web sidebar's OPERATORS
        // section, with the account's own on-chain profile first. Shown to everyone, as the
        // web shows it: the screens explain themselves to a non-operator.
        id: 'tools',
        title: 'Tools',
        rows: [
            {
                // Claiming root dividends and buying into baskets: a holder's, not an
                // operator's, kept here behind one door.
                id: 'root',
                title: 'Root',
                icon: 'root',
                testID: 'root-door',
                target: { kind: 'group', group: 'root' },
            },
            {
                // Conviction locks: place, deepen, move, switch mode. Not gated: whether a
                // runtime locks stake is learned from the runtime itself, as Root's doors are.
                id: 'locked-stake',
                title: 'Locked stake',
                icon: 'locked-stake',
                testID: 'locked-stake-door',
                target: { kind: 'root', route: 'LockedStake' },
            },
            {
                // The account's own public profile on chain: a tool, kept with the others, and
                // beside it the profile of each subnet the account owns (2026-10-28).
                id: 'coldkey-identity',
                title: 'Coldkey identity',
                icon: 'identity',
                testID: 'coldkey-identity-door',
                target: { kind: 'root', route: 'IdentityEdit', params: { target: 'coldkey' } },
            },
            {
                id: 'subnet-admin',
                title: 'Subnet identity',
                // As each owned subnet is drawn on the screen it opens.
                icon: 'subnet-identity',
                testID: 'subnet-admin-door',
                target: { kind: 'root', route: 'SubnetAdmin' },
            },
            {
                id: 'my-validators',
                title: 'My validators',
                icon: 'validators',
                testID: 'my-validators-door',
                target: { kind: 'root', route: 'MyValidators' },
            },
        ],
    },
    {
        id: 'app',
        title: 'App',
        rows: [
            {
                id: 'settings',
                title: 'Settings',
                icon: 'settings',
                testID: 'settings-door',
                target: { kind: 'more', route: 'Settings' },
            },
            {
                // The networks the app can be pointed at and the tools for them: the app's
                // own switch, next to its settings.
                id: 'developer',
                title: 'Developers',
                icon: 'developers',
                testID: 'developer-door',
                target: { kind: 'root', route: 'Developer' },
            },
            {
                id: 'about',
                title: 'About',
                icon: 'about',
                testID: 'about-door',
                target: { kind: 'root', route: 'AppAbout' },
            },
        ],
    },
];

/**
 * The hub as one network draws it: each door its `visible` rule allows, asked of the same
 * context Settings asks its own, and no group left without a door.
 */
export function visibleSections(
    sections: readonly MoreSection[],
    context: SettingsContext
): MoreSection[] {
    return sections
        .map(section => ({
            ...section,
            rows: section.rows.filter(
                row =>
                    isShown(row, context) &&
                    (row.target.kind !== 'group' ||
                        visibleSections([MORE_GROUPS[row.target.group]], context).length > 0)
            ),
        }))
        .filter(section => section.rows.length > 0);
}

/** Every door one network opens: Pending, then the hub's in order, each group's doors after its own. */
export function moreDoors(context: SettingsContext): MoreRow[] {
    const pending = isShown(PENDING_DOOR, context) ? [PENDING_DOOR] : [];
    return [
        ...pending,
        ...visibleSections(MORE_SECTIONS, context).flatMap(section =>
            section.rows.flatMap(row =>
                row.target.kind === 'group'
                    ? [
                          row,
                          ...visibleSections([MORE_GROUPS[row.target.group]], context).flatMap(
                              group => group.rows
                          ),
                      ]
                    : [row]
            )
        ),
    ];
}
