import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { createStackNavigator } from '@react-navigation/stack';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { ModeTabNavigator, type ModeTabParamList } from './ModeTabNavigator';
import { WalletSetupNavigator } from './WalletSetupNavigator';
import { default as SubnetDetailPage } from '@/src/components/SubnetDetailPage';
import { useTheme } from '@/src/theme';
import type { SubnetScreenerItem } from '@/src/types/api';
import type { SubnetDetailTab } from '@/src/components/subnet-detail';
import { AddAccountScreen } from '@/src/screens/AddAccountScreen';
import { AddProxyScreen } from '@/src/screens/AddProxyScreen';
import { StartOptionsScreen } from '@/src/screens/StartOptionsScreen';
import { AccountsScreen } from '@/src/screens/AccountsScreen';
import { AccountDetailsScreen } from '@/src/screens/AccountDetailsScreen';
import { PortfolioScreen } from '@/src/screens/PortfolioScreen';
import { BackupExportScreen } from '@/src/screens/BackupExportScreen';
import { KeptRecordsScreen } from '@/src/screens/KeptRecordsScreen';
import { RevealSecretScreen } from '@/src/screens/RevealSecretScreen';
import { WalletPinScreen } from '@/src/screens/WalletPinScreen';
import { AppAboutScreen } from '@/src/screens/AppAboutScreen';
import { SettingsPageScreen } from '@/src/screens/SettingsPageScreen';
import type { SettingsPageId } from '@/src/settings/schema';
import { ValidatorsScreen } from '@/src/screens/ValidatorsScreen';
import { HalvingsScreen } from '@/src/screens/HalvingsScreen';
import { ClaimRootScreen } from '@/src/screens/ClaimRootScreen';
import { LockedStakeScreen } from '@/src/screens/LockedStakeScreen';
import { LockActionScreen } from '@/src/screens/LockActionScreen';
import { BasketsScreen } from '@/src/screens/BasketsScreen';
import { BasketBuyScreen } from '@/src/screens/BasketBuyScreen';
import { SendScreen } from '@/src/screens/SendScreen';
import { MyValidatorsScreen } from '@/src/screens/MyValidatorsScreen';
import { SubnetAdminScreen } from '@/src/screens/SubnetAdminScreen';
import { DeveloperScreen } from '@/src/screens/DeveloperScreen';
import { IdentityEditScreen } from '@/src/screens/IdentityEditScreen';
import { ValidatorDetailScreen } from '@/src/screens/ValidatorDetailScreen';
import { WelcomeScreen } from '@/src/screens/WelcomeScreen';
import { SavantChatScreen } from '@/src/screens/SavantChatScreen';
import { SavantChatsScreen } from '@/src/screens/SavantChatsScreen';
import { ConnectSiteScreen } from '@/src/screens/ConnectSiteScreen';
import { AccountOperationScreen } from '@/src/screens/AccountOperationScreen';
import { ActAsAccountScreen } from '@/src/screens/ActAsAccountScreen';
import { FindAccountsToActForScreen } from '@/src/screens/FindAccountsToActForScreen';
import { PureAddExistingScreen } from '@/src/screens/PureAddExistingScreen';
import { PendingScreen } from '@/src/screens/PendingScreen';
import { ActivityScreen } from '@/src/screens/ActivityScreen';
import { PendingItemScreen } from '@/src/screens/PendingItemScreen';
import { MultisigShareScreen } from '@/src/screens/MultisigShareScreen';
import { AddMultisigScreen } from '@/src/screens/AddMultisigScreen';
import { MultisigCreateScreen } from '@/src/screens/MultisigCreateScreen';
import { MultisigImportScreen } from '@/src/screens/MultisigImportScreen';
import { PickAccountsScreen } from '@/src/screens/PickAccountsScreen';
import { welcomePreferenceRepository, type WelcomePreference } from '@/src/lib/welcome-preference';
import {
    createForcedWelcomeSession,
    isForcedWelcomeEnabled,
    resolveWelcomePreference,
} from '@/src/lib/welcome-routing';
import { getDurableWallets } from '@/src/lib/wallet-store';
import { setLaunchKind } from '@/src/lib/launch-reveal';
import { isProduction } from '@/src/config/env';
import { notificationNavigationQueue } from '@/src/lib/notification-navigation';
import type { AccountPurpose } from '@/src/lib/account-choices';

export type RootStackParamList = {
    Welcome: undefined;
    Main: NavigatorScreenParams<ModeTabParamList> | undefined;
    /** `initialTab` opens the page on that tab; the page starts on Social otherwise. */
    SubnetDetail: {
        subnetData: SubnetScreenerItem;
        initialTab?: SubnetDetailTab;
        /** Pushed by the Subnets tab when its second pane folded away (`useListDetail`). */
        fromPane?: string;
    };
    WalletSetup: {
        initialRoute:
            | 'CreateIntro'
            | 'ImportIntro'
            | 'RestoreBackup'
            | 'TransferFromExtension'
            | 'WatchAccount'
            | 'ConnectLedger';
        entry?: 'welcome';
        existingWalletId?: string;
        /** Ledger accounts that name no device yet: the Ledger flow finds theirs. */
        linkWalletIds?: string[];
    };
    Accounts: undefined;
    /** Account details: identity, kind and the default route, from Manage accounts. */
    AccountDetails: { walletId: string };
    AddAccount: undefined;
    /** Add account → Advanced → Add Proxy: create or import a proxy or a pure proxy. */
    AddProxy: undefined;
    /** The first-start list: where "Add an account first" lands from Welcome. */
    StartOptions: undefined;
    /** Every account shown in the portfolio, and their sum. */
    Portfolio: undefined;
    BackupExport: undefined;
    RemoveKeptRecords: undefined;
    RevealSecret: { walletId: string };
    /** Choosing (create) or replacing (change) the wallet PIN behind App Lock. */
    WalletPin: { mode: 'create' | 'change' };
    /** Savant pushed over the Lite tabs; the question itself travels in the ask-savant mailbox. */
    AppAbout: undefined;
    /** A page of the Settings tree, drawn from `src/settings/tree`. */
    SettingsPage: {
        page: SettingsPageId;
        /** Pushed by Settings when its second pane folded away (`useListDetail`). */
        fromPane?: string;
    };
    Validators: undefined;
    Halvings: undefined;
    ClaimRoot: undefined;
    /** The account's conviction locks, and the form that places, deepens or moves one. */
    /** `netuid`: the lock whose sheet opens once the page has come in (from a position). */
    LockedStake: { netuid?: number } | undefined;
    LockAction: { netuid?: number; intent?: 'lock' | 'move' | 'mode' } | undefined;
    Baskets: undefined;
    BasketBuy: { hotkey: string; validatorName: string };
    /** A transfer of free TAO from the account in the header; `picked` comes back from PickAccounts. */
    Send: { picked?: readonly string[] } | undefined;
    ValidatorDetail: { hotkey: string; name?: string };
    /** The hotkeys the selected account owns and their subnet registrations. */
    MyValidators: undefined;
    /** The subnets owned by the selected account. */
    SubnetAdmin: undefined;
    /** Developer mode and the dev networks it opens. */
    Developer: undefined;
    IdentityEdit: { target: 'coldkey' } | { target: 'subnet'; netuid: number };
    /** Savant's own page; the question itself travels in the ask-savant mailbox. */
    SavantChat:
        | {
              chatAction?: {
                  nonce: string;
                  address: string;
                  /** Null starts a new chat; otherwise open this saved session. */
                  sessionId: string | null;
              };
          }
        | undefined;
    SavantChats: {
        currentSessionId: string | null;
        address: string;
        refreshNonce?: number;
    };
    /** Connecting a site to this app: its QR code or a link copied from it. */
    ConnectSite: undefined;
    /** One operation on the account in view, reviewed with its route and costs, then signed. */
    AccountOperation: AccountOperationParams;
    /** Import Proxy: an account a delegate acts for, by the pair, typed or found. */
    ActAsAccount:
        | {
              address?: string;
              /** The delegate found with it, on Find accounts to act for. */
              delegate?: string;
              from?: 'add-account';
              picked?: readonly string[];
          }
        | undefined;
    /** The chain searched for accounts this phone can act for; a pick opens Import Proxy on it. */
    FindAccountsToActFor: { from?: 'add-account' } | undefined;
    /** Adding a pure proxy made elsewhere, by its address and its creation point. */
    PureAddExisting:
        { address?: string; from?: 'add-account'; picked?: readonly string[] } | undefined;
    /** The ways to a multisig, as the extension lists them: create one, or import a setup. */
    AddMultisig: undefined;
    /** Creating a multisig; `picked` brings back the accounts chosen on the picker. */
    MultisigCreate: { picked?: readonly string[] } | undefined;
    /**
     * Adding a multisig, or what a setup carries for one here, from a co-signer's share; `address`
     * when it is opened for a multisig already here: a setup of another multisig is refused.
     */
    MultisigImport: { address?: string } | undefined;
    /** The wallet's accounts an address field may take, by what it is for; `exclude` is its own. */
    PickAccounts: { purpose: AccountPurpose; title: string; exclude?: readonly string[] };
    /** What waits on chain for every account on this phone. */
    Pending: undefined;
    /** `open`: the extrinsic hash of the row whose details sheet opens (`openActivity`). */
    Activity: { open?: string } | undefined;
    /** One item waiting, by its key (`itemKey`), for the account its row is for. */
    PendingItem: { account: string; key: string };
    /** A multisig's setup, encrypted for its other signatories. */
    MultisigShare: { address: string } | undefined;
};

/**
 * `walletId`: the account the page is for, opened from its page or its menu — the page works on it
 * only while it is the active one, and says so otherwise (`pageSubject`). Add account's two
 * have none: they follow the active account.
 */
export type AccountOperationParams = (
    | { op: 'add-proxy' }
    | { op: 'remove-proxy'; delegate: string; proxyType: string; delay: number; walletId: string }
    | { op: 'give-up-proxy'; walletId: string }
    | { op: 'fee-consent'; delegate: string; on: boolean; walletId: string }
    | { op: 'create-pure' }
    | { op: 'hand-over'; walletId: string }
    | { op: 'kill-pure'; walletId: string }
) & {
    /** Opened from Add account: the account it is for is chosen on the page, and it ends there. */
    from?: 'add-account';
    /** An account picked on PickAccounts for the address field. */
    picked?: readonly string[];
};

const Stack = createStackNavigator<RootStackParamList>();

const forcedWelcomeSession = createForcedWelcomeSession();

export function RootNavigator() {
    const { colors } = useTheme();
    const [forceWelcomeInDevSession] = useState(() =>
        forcedWelcomeSession.consume(
            isForcedWelcomeEnabled(process.env.EXPO_PUBLIC_FORCE_WELCOME_IN_DEV, isProduction)
        )
    );
    const [welcomePreference, setWelcomePreference] = useState<WelcomePreference | null>(null);

    useEffect(() => {
        let active = true;
        void (async () => {
            // Accounts outrank the marker: a flow abandoned after creating an
            // account must not bring Welcome back over a populated wallet.
            const [stored, wallets] = await Promise.all([
                welcomePreferenceRepository.read(),
                getDurableWallets().catch(() => []),
            ]);
            const preference = resolveWelcomePreference(stored, wallets.length > 0);
            if (preference !== stored) void welcomePreferenceRepository.complete();
            if (active) setWelcomePreference(preference);
        })();
        return () => {
            active = false;
        };
    }, []);

    const shouldShowWelcome =
        welcomePreference === null || forceWelcomeInDevSession || welcomePreference === 'unseen';

    // The launch reveal plays only once Welcome is behind them: a launch that opens on
    // Welcome goes straight to it. The reveal waits until it knows which this is.
    useEffect(() => {
        if (welcomePreference !== null) setLaunchKind(shouldShowWelcome ? 'first' : 'returning');
    }, [shouldShowWelcome, welcomePreference]);

    useEffect(() => {
        notificationNavigationQueue.setWelcomeReady(
            welcomePreference !== null && !shouldShowWelcome
        );
        return () => notificationNavigationQueue.setWelcomeReady(false);
    }, [shouldShowWelcome, welcomePreference]);

    if (welcomePreference === null) {
        return <View style={{ flex: 1, backgroundColor: colors.background.primary }} />;
    }

    return (
        <Stack.Navigator
            initialRouteName={shouldShowWelcome ? 'Welcome' : 'Main'}
            screenOptions={{
                headerShown: false,
                cardStyle: { backgroundColor: colors.background.primary },
            }}
        >
            <Stack.Screen name="Welcome" component={WelcomeScreen} />
            <Stack.Screen name="Main" component={ModeTabNavigator} />
            <Stack.Screen
                name="SubnetDetail"
                component={SubnetDetailPage}
                // A page a fold handed over keeps its own id: a subnet opened over it (Savant, a
                // notification) stands on top instead of taking its params and its token.
                getId={({ params }) => params.fromPane}
                options={{
                    presentation: 'card',
                    animationTypeForReplace: 'push',
                }}
            />
            <Stack.Screen
                name="WalletSetup"
                component={WalletSetupNavigator}
                // Pushed like every other screen — create, import and restore slide in from
                // the right and go back with the chevron, never a sheet of their own.
                options={{ headerShown: false }}
            />
            <Stack.Screen name="Accounts" component={AccountsScreen} />
            <Stack.Screen name="AccountDetails" component={AccountDetailsScreen} />
            <Stack.Screen name="AddAccount" component={AddAccountScreen} />
            <Stack.Screen name="AddProxy" component={AddProxyScreen} />
            <Stack.Screen name="StartOptions" component={StartOptionsScreen} />
            <Stack.Screen name="Portfolio" component={PortfolioScreen} />
            <Stack.Screen name="BackupExport" component={BackupExportScreen} />
            <Stack.Screen name="RemoveKeptRecords" component={KeptRecordsScreen} />
            <Stack.Screen name="RevealSecret" component={RevealSecretScreen} />
            <Stack.Screen name="WalletPin" component={WalletPinScreen} />
            <Stack.Screen name="AppAbout" component={AppAboutScreen} />
            {/* One route per page of the tree, keyed by the page: a door on a page opens
                the next page over it instead of swapping the one it stands on. */}
            <Stack.Screen
                name="SettingsPage"
                component={SettingsPageScreen}
                getId={({ params }) => params.fromPane ?? params.page}
            />
            <Stack.Screen name="Validators" component={ValidatorsScreen} />
            <Stack.Screen name="Halvings" component={HalvingsScreen} />
            <Stack.Screen name="ClaimRoot" component={ClaimRootScreen} />
            <Stack.Screen name="LockedStake" component={LockedStakeScreen} />
            <Stack.Screen name="LockAction" component={LockActionScreen} />
            <Stack.Screen name="Baskets" component={BasketsScreen} />
            <Stack.Screen name="BasketBuy" component={BasketBuyScreen} />
            <Stack.Screen name="Send" component={SendScreen} />
            <Stack.Screen name="ValidatorDetail" component={ValidatorDetailScreen} />
            <Stack.Screen name="MyValidators" component={MyValidatorsScreen} />
            <Stack.Screen name="SubnetAdmin" component={SubnetAdminScreen} />
            <Stack.Screen name="Developer" component={DeveloperScreen} />
            <Stack.Screen name="IdentityEdit" component={IdentityEditScreen} />
            <Stack.Screen name="SavantChat" component={SavantChatScreen} />
            <Stack.Screen name="SavantChats" component={SavantChatsScreen} />
            <Stack.Screen name="ConnectSite" component={ConnectSiteScreen} />
            <Stack.Screen name="AccountOperation" component={AccountOperationScreen} />
            <Stack.Screen name="ActAsAccount" component={ActAsAccountScreen} />
            <Stack.Screen name="FindAccountsToActFor" component={FindAccountsToActForScreen} />
            <Stack.Screen name="PureAddExisting" component={PureAddExistingScreen} />
            <Stack.Screen name="AddMultisig" component={AddMultisigScreen} />
            <Stack.Screen name="MultisigCreate" component={MultisigCreateScreen} />
            <Stack.Screen name="MultisigImport" component={MultisigImportScreen} />
            <Stack.Screen name="PickAccounts" component={PickAccountsScreen} />
            <Stack.Screen name="Pending" component={PendingScreen} />
            <Stack.Screen name="Activity" component={ActivityScreen} />
            <Stack.Screen name="PendingItem" component={PendingItemScreen} />
            <Stack.Screen name="MultisigShare" component={MultisigShareScreen} />
        </Stack.Navigator>
    );
}
