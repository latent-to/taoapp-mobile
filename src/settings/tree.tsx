/**
 * Settings, whole: every page, section and item, in the order they are shown. The screens
 * are drawn from this — to add, move, rename or hide a setting is to change it here.
 *
 * The first level is a map, the way the browser extension keeps it: every row opens a
 * page and says what is set behind it. What cannot be undone stands last, on its own.
 */
import {
    SettingsMevRelaySection,
    useMevShieldLine,
} from '@/src/components/SettingsMevRelaySection';
import { SettingsLedgerAdd, SettingsLedgerDevices } from '@/src/components/SettingsLedgerDevices';
import {
    SettingsNotificationsSection,
    SettingsPushTestToken,
} from '@/src/components/SettingsNotificationsSection';
import { SettingsWalletReset } from '@/src/components/SettingsWalletReset';
import { SettingsChangePin } from '@/src/components/SettingsChangePin';
import { SettingsWatchSection } from '@/src/components/SettingsWatchSection';
import { SettingsConnectedSitesSection } from '@/src/components/SettingsConnectedSitesSection';
import { SettingsDevAccounts } from '@/src/components/SettingsDevAccounts';
import { flagMark } from '@/src/components/ui/FlagMark';
import { DEFAULT_PAGE_OPTIONS } from '@/src/lib/default-page';
import { TAB_BAR_ICONS } from '@/src/navigation/tab-icons';
import { FIAT_CURRENCIES, fiatFlag } from '@/src/lib/fiat-currencies';
import {
    useAdvancedControlsSwitch,
    useAdvancedEffect,
    useAdvancedLine,
    useAllowDevicePasscodeSwitch,
    useAppLockLine,
    useAppLockSwitch,
    useBiometricUnlockSwitch,
    useConfirmTransactionsSwitch,
    useLedgerAutoConnectSwitch,
    useSavantLine,
    useAskSavantStyleChoice,
    useAskSavantSwitch,
    useAccountPagesBackgroundSwitch,
    useBackgroundLine,
    useOtherPagesBackgroundSwitch,
    useClipboardChoice,
    useCurrencyChoice,
    useFiatCurrencyLine,
    useFiatCurrencyOption,
    useNotificationsLine,
    useScreenshotProtectionSwitch,
    useSecurityLine,
    useStartPageLine,
    useStartPageOption,
    useThemeChoice,
} from './items';
import type { SettingsContext, SettingsItem, SettingsPage, SettingsPageId } from './schema';
import { offers } from '@/src/backendless/features';

/** On its own page the title bar names the subject; the section keeps no caption. */
function MevShieldSettings() {
    return <SettingsMevRelaySection standalone />;
}

const onIOS = (context: SettingsContext) => context.platformOS === 'ios';
const withShield = (context: SettingsContext) => offers(context.capabilities, 'mevShield');
const withSavant = (context: SettingsContext) => offers(context.capabilities, 'savant');
const withSites = (context: SettingsContext) => offers(context.capabilities, 'dappConnect');

export const SETTINGS_ROOT: SettingsPage = {
    title: 'Settings',
    sections: [
        {
            // What guards the wallet. Its accounts and their backups are kept in More.
            title: 'Wallet',
            items: [
                {
                    kind: 'page',
                    id: 'security-door',
                    // The extension's Security mark: the plain shield.
                    title: 'Security',
                    icon: 'security',
                    page: 'Security',
                    useDescription: useSecurityLine,
                    summary: true,
                    accessibilityHint: 'App Lock and screenshot protection',
                },
            ],
        },
        {
            title: 'Appearance',
            items: [
                {
                    kind: 'choice',
                    id: 'theme-toggle',
                    title: 'Theme',
                    icon: 'theme',
                    presentation: 'disclosure',
                    useChoice: useThemeChoice,
                },
                {
                    kind: 'page',
                    id: 'background-door',
                    title: 'Background',
                    icon: 'effects',
                    page: 'Background',
                    useDescription: useBackgroundLine,
                    summary: true,
                },
            ],
        },
        {
            title: 'Amounts',
            items: [
                {
                    kind: 'choice',
                    id: 'currency-display-toggle',
                    title: 'Show amounts in',
                    icon: 'amounts',
                    presentation: 'disclosure',
                    useChoice: useCurrencyChoice,
                },
                {
                    kind: 'page',
                    id: 'fiat-currency-door',
                    title: 'Fiat currency',
                    icon: 'fiat',
                    page: 'FiatCurrency',
                    useDescription: useFiatCurrencyLine,
                    summary: true,
                    help: 'fiat-currency',
                },
            ],
        },
        {
            title: 'App',
            items: [
                {
                    kind: 'page',
                    id: 'default-page-dropdown',
                    title: 'Start page',
                    icon: 'start-page',
                    page: 'StartPage',
                    useDescription: useStartPageLine,
                    summary: true,
                },
                {
                    kind: 'page',
                    id: 'savant-door',
                    title: 'Savant',
                    icon: 'savant',
                    page: 'Savant',
                    useDescription: useSavantLine,
                    summary: true,
                    visible: withSavant,
                },
                {
                    kind: 'page',
                    id: 'notifications-door',
                    title: 'Notifications',
                    icon: 'notifications',
                    page: 'Notifications',
                    useDescription: useNotificationsLine,
                    summary: true,
                },
            ],
        },
        {
            title: 'Trading',
            items: [
                {
                    kind: 'page',
                    id: 'advanced-controls-door',
                    title: 'Advanced controls',
                    icon: 'advanced',
                    page: 'AdvancedControls',
                    useDescription: useAdvancedLine,
                    summary: true,
                },
                {
                    kind: 'page',
                    id: 'mev-shield-door',
                    title: 'MEV Shield',
                    icon: 'mev-shield',
                    page: 'MevShield',
                    useDescription: useMevShieldLine,
                    summary: true,
                    visible: withShield,
                },
            ],
        },
        {
            tone: 'destructive',
            items: [
                {
                    kind: 'custom',
                    id: 'wallet-reset',
                    Component: SettingsWalletReset,
                },
            ],
        },
    ],
};

/** What Advanced changes, each as it reads at either level — mirrored from the rules it names. */
const ADVANCED_EFFECTS: ReadonlyArray<{
    id: string;
    label: string;
    advanced: string;
    simple: string;
    visible?: (context: SettingsContext) => boolean;
}> = [
    // SubnetsScreen: the full sideways table, or the three-column list.
    { id: 'subnets', label: 'Subnets', advanced: 'Full table', simple: 'Three columns' },
    // lib/swap/level-policy: what the level leaves to the user.
    {
        id: 'validator',
        label: 'Swap validator',
        advanced: 'Your choice',
        simple: 'Recommended',
    },
    { id: 'positions', label: 'Positions sold', advanced: 'Your choice', simple: 'All' },
    { id: 'partial', label: 'Partial fills', advanced: 'Your choice', simple: 'Off' },
    {
        id: 'same-subnet',
        label: 'Moves within a subnet',
        advanced: 'Any validator',
        simple: 'Onto TAOApp',
    },
    {
        id: 'mev',
        label: 'MEV Shield',
        advanced: 'Swap gear and Settings',
        simple: 'Settings',
        visible: withShield,
    },
    // SwapForm: the review's full or compact reading.
    { id: 'review', label: 'Swap review', advanced: 'Full', simple: 'Compact' },
];

export const SETTINGS_PAGES: Record<SettingsPageId, SettingsPage> = {
    ConnectedSites: {
        title: 'Connected sites',
        visible: withSites,
        sections: [
            {
                items: [
                    {
                        kind: 'custom',
                        id: 'connected-sites',
                        Component: SettingsConnectedSitesSection,
                    },
                ],
            },
        ],
    },
    Ledger: {
        title: 'Ledger devices',
        sections: [
            {
                // The devices the Ledger accounts last connected through, each with a way
                // to remove it and its accounts.
                title: 'Devices',
                items: [
                    {
                        kind: 'custom',
                        id: 'ledger-devices',
                        Component: SettingsLedgerDevices,
                    },
                ],
            },
            {
                // How the app connects to them: another kind of thing, parted by a line.
                title: 'Connection',
                ruledAbove: true,
                items: [
                    {
                        kind: 'switch',
                        id: 'ledger-auto-connect',
                        title: 'Auto-connect Ledger',
                        useSwitch: useLedgerAutoConnectSwitch,
                    },
                ],
            },
            {
                // Last on the page, so an empty page still has a way forward.
                items: [{ kind: 'custom', id: 'ledger-add', Component: SettingsLedgerAdd }],
            },
        ],
    },
    BackupRestore: {
        // Backup & Restore, as the browser extension keeps it: writing a backup file, and
        // bringing accounts back from one. Its door is in More, beside the accounts. Three
        // flows, not settings, so each wears its mark as Add account draws the same ones.
        title: 'Backup & Restore',
        sections: [
            {
                items: [
                    {
                        kind: 'route',
                        id: 'accounts-backup-row',
                        title: 'Back up accounts',
                        icon: 'backup',
                        route: { name: 'BackupExport' },
                        description: 'Export an encrypted backup file',
                        accessibilityHint:
                            'Write an encrypted backup file of the accounts on this device',
                    },
                    {
                        kind: 'route',
                        id: 'accounts-transfer-row',
                        title: 'Transfer from extension',
                        icon: 'transfer-from-extension',
                        route: {
                            name: 'WalletSetup',
                            params: { initialRoute: 'TransferFromExtension' },
                        },
                        description: 'Scan QR codes from the TAOApp browser extension',
                        accessibilityHint:
                            'Add accounts by scanning QR codes from the TAOApp browser extension',
                    },
                    {
                        kind: 'route',
                        id: 'accounts-restore-row',
                        title: 'Restore accounts',
                        icon: 'restore',
                        route: { name: 'WalletSetup', params: { initialRoute: 'RestoreBackup' } },
                        description: 'Restore from a backup file',
                        accessibilityHint: 'Bring accounts back from a TAOApp backup file',
                    },
                    {
                        // A door to a list, not itself the irreversible act: each removal
                        // stands behind its own confirmation on the page.
                        kind: 'route',
                        id: 'accounts-kept-records-row',
                        title: 'Remove kept records',
                        icon: 'delete',
                        route: { name: 'RemoveKeptRecords' },
                        description: 'Remove records kept by earlier restores',
                        accessibilityHint:
                            'Remove records earlier restores kept, and data no account here owns',
                    },
                ],
            },
        ],
    },
    Security: {
        // Everything that guards the app, on one page.
        title: 'Security',
        sections: [
            {
                items: [
                    {
                        kind: 'page',
                        id: 'app-lock-door',
                        title: 'App Lock',
                        page: 'AppLock',
                        useDescription: useAppLockLine,
                        accessibilityHint:
                            'Wallet PIN, biometric unlock and transaction confirmation',
                    },
                    {
                        kind: 'switch',
                        id: 'screenshot-protection-toggle',
                        title: 'Screenshot protection',
                        help: 'screenshot-protection',
                        useSwitch: useScreenshotProtectionSwitch,
                        accessibilityHint: 'Block captures on screens that show a seed phrase',
                    },
                    {
                        kind: 'choice',
                        id: 'clipboard-auto-clear',
                        title: 'Clear clipboard',
                        help: 'clipboard-auto-clear',
                        useChoice: useClipboardChoice,
                        visible: onIOS,
                    },
                ],
            },
        ],
    },
    AppLock: {
        // The lock as one place: the PIN, what may answer for it, and what it
        // additionally confirms. The sub-rows appear once the lock is on.
        title: 'App Lock',
        sections: [
            {
                items: [
                    {
                        kind: 'switch',
                        id: 'app-lock-toggle',
                        title: 'App Lock',
                        help: 'app-lock',
                        useSwitch: useAppLockSwitch,
                        // Turning it on opens a screen, not a system prompt — the
                        // row's switch role alone would promise a plain toggle.
                        accessibilityHint: 'Set a wallet PIN that TAOApp asks for before it opens',
                    },
                    {
                        kind: 'switch',
                        id: 'app-lock-biometric',
                        // The live title names this phone's biometrics.
                        title: 'Unlock with Face ID',
                        useSwitch: useBiometricUnlockSwitch,
                        accessibilityHint: 'Let your biometrics answer for your wallet PIN',
                    },
                    {
                        kind: 'custom',
                        id: 'app-lock-change-pin',
                        Component: SettingsChangePin,
                    },
                    {
                        kind: 'switch',
                        id: 'app-lock-device-passcode',
                        title: 'Allow device passcode',
                        help: 'allow-device-passcode',
                        useSwitch: useAllowDevicePasscodeSwitch,
                        accessibilityHint: "Let the phone's passcode answer when biometrics fail",
                    },
                    {
                        kind: 'switch',
                        id: 'confirm-transactions',
                        title: 'Confirm transactions',
                        help: 'confirm-transactions',
                        useSwitch: useConfirmTransactionsSwitch,
                        accessibilityHint: 'Ask your biometrics or PIN again before signing',
                    },
                ],
            },
        ],
    },
    Savant: {
        title: 'Savant',
        // What the Ask Savant field can do besides asking, beside the page's title.
        help: 'savant-commands',
        visible: withSavant,
        sections: [
            {
                items: [
                    {
                        kind: 'switch',
                        id: 'ask-savant-bar-toggle',
                        title: 'Show Savant button',
                        useSwitch: useAskSavantSwitch,
                    },
                    {
                        kind: 'choice',
                        id: 'ask-savant-style',
                        title: 'Show as',
                        useChoice: useAskSavantStyleChoice,
                    },
                ],
            },
        ],
    },
    AdvancedControls: {
        title: 'Advanced controls',
        sections: [
            {
                items: [
                    {
                        kind: 'switch',
                        id: 'advanced-controls-toggle',
                        title: 'Advanced controls',
                        useSwitch: useAdvancedControlsSwitch,
                    },
                ],
            },
            {
                title: 'What it changes',
                items: ADVANCED_EFFECTS.map((effect): SettingsItem => ({
                    kind: 'value',
                    id: `advanced-effect-${effect.id}`,
                    title: effect.label,
                    useValue: () => useAdvancedEffect(effect.advanced, effect.simple),
                    visible: effect.visible,
                })),
            },
        ],
    },
    FiatCurrency: {
        // Every fiat the app can speak, alphabetically. Chosen here, it is what every
        // fiat figure and the τ/fiat toggle speak; the page opens scrolled to the choice.
        title: 'Fiat currency',
        search: { placeholder: 'Search by name or code...', noun: 'currencies' },
        sections: [
            {
                items: FIAT_CURRENCIES.map((currency): SettingsItem => ({
                    kind: 'option',
                    id: `fiat-currency-option-${currency.code}`,
                    icon: flagMark(fiatFlag(currency)),
                    title: `${currency.name} (${currency.code.toUpperCase()})`,
                    useOption: () => useFiatCurrencyOption(currency.code),
                    keywords: [currency.code, currency.name.toLowerCase(), currency.symbol],
                })),
            },
        ],
    },
    Background: {
        // The colour wash at the top of the screens: an account's own pages, and the rest.
        // Each switch names, in one line under it, the pages it colours.
        title: 'Background',
        sections: [
            {
                items: [
                    {
                        kind: 'switch',
                        id: 'background-account-pages',
                        title: 'Account pages',
                        descriptionLines: 1,
                        useSwitch: useAccountPagesBackgroundSwitch,
                    },
                    {
                        kind: 'switch',
                        id: 'background-other-pages',
                        title: 'Other pages',
                        descriptionLines: 1,
                        useSwitch: useOtherPagesBackgroundSwitch,
                    },
                ],
            },
        ],
    },
    StartPage: {
        // Every tab the app can open on, in its tab-bar glyph, and Auto — explained here, under
        // its own name, with the mark cameras give their automatic mode.
        title: 'Start page',
        sections: [
            {
                items: DEFAULT_PAGE_OPTIONS.map((page): SettingsItem => ({
                    kind: 'option',
                    id: `default-page-option-${page.toLowerCase()}`,
                    title: page,
                    icon: page === 'Auto' ? 'auto' : TAB_BAR_ICONS[page],
                    description: page === 'Auto' ? 'Wallet once you have an account' : undefined,
                    useOption: () => useStartPageOption(page),
                })),
            },
        ],
    },
    MevShield: {
        title: 'MEV Shield',
        visible: withShield,
        sections: [
            {
                items: [
                    {
                        kind: 'custom',
                        id: 'mev-shield',
                        Component: MevShieldSettings,
                    },
                ],
            },
        ],
    },
    Notifications: {
        // What the app tells its owner, and where: on the phone and on the wrist.
        title: 'Notifications',
        sections: [
            {
                title: 'Development',
                visible: () => __DEV__,
                items: [
                    { kind: 'custom', id: 'push-test-token', Component: SettingsPushTestToken },
                ],
            },
            {
                title: 'Transactions',
                items: [
                    {
                        kind: 'custom',
                        id: 'transaction-notifications',
                        Component: SettingsNotificationsSection,
                    },
                ],
            },
            {
                title: 'Apple Watch',
                visible: onIOS,
                items: [
                    {
                        kind: 'custom',
                        id: 'apple-watch',
                        Component: SettingsWatchSection,
                    },
                ],
            },
        ],
    },
    DevAccounts: {
        // Its door is on the Developers screen, as the browser extension keeps it.
        title: 'Dev accounts',
        help: 'dev-accounts',
        visible: context => context.devAccountsShown,
        sections: [
            {
                items: [{ kind: 'custom', id: 'dev-accounts', Component: SettingsDevAccounts }],
            },
        ],
    },
};
