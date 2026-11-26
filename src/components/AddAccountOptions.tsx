import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import { Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** A flow Add account opens: the setup flow, or a page of the app's own stack. */
export type AddAccountDestination =
    | {
          name: 'WalletSetup';
          params: {
              initialRoute:
                  | 'CreateIntro'
                  | 'ImportIntro'
                  | 'WatchAccount'
                  | 'ConnectLedger'
                  | 'RestoreBackup'
                  | 'TransferFromExtension';
              entry?: 'welcome';
          };
      }
    | { name: 'AccountOperation'; params: { op: 'add-proxy' | 'create-pure'; from: 'add-account' } }
    | { name: 'ActAsAccount'; params: { from: 'add-account' } }
    | { name: 'PureAddExisting'; params: { from: 'add-account' } }
    | { name: 'FindAccountsToActFor'; params: { from: 'add-account' } }
    | { name: 'AddProxy' }
    | { name: 'AddMultisig' }
    | { name: 'MultisigCreate' }
    | { name: 'MultisigImport' };

/** The existing account flows, hosted by the Add account page. */
export function AddAccountOptions({
    variant = 'add',
    entry,
    advanced = false,
    onNavigate,
}: {
    /**
     * 'add' — Add account: the standard ways in, then Advanced (proxies, multisigs), then the
     * external ones (the extension's codes, a Ledger); no backup restore — that is the
     * first-start screen's and Settings'. 'start' — the first start: standard, external, then
     * Recovery. 'proxy' — the Add Proxy page: create or import a proxy or a pure proxy.
     * 'multisig' — the Add Multisig page: create one, or import a co-signer's setup.
     */
    variant?: 'add' | 'start' | 'proxy' | 'multisig';
    entry?: 'welcome';
    /** Proxies, pure proxies and multisigs: only where the network signs through them. */
    advanced?: boolean;
    onNavigate: (route: AddAccountDestination) => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    type AddOption = {
        key: string;
        icon: IconName;
        title: string;
        description: string;
        onPress: () => void;
    };

    // Keep the action keys stable for the existing flows and their e2e selectors.
    const ownAccountOptions: AddOption[] = [
        {
            key: 'create',
            icon: 'create-account',
            title: 'Create',
            description: 'New account on this device',
            onPress: () =>
                onNavigate({ name: 'WalletSetup', params: { initialRoute: 'CreateIntro', entry } }),
        },
        {
            key: 'import',
            icon: 'import-account',
            title: 'Import Existing',
            description: 'From a seed phrase or secret key',
            onPress: () =>
                onNavigate({ name: 'WalletSetup', params: { initialRoute: 'ImportIntro', entry } }),
        },
        {
            key: 'watch',
            icon: 'watch-only',
            title: 'Watch Only',
            description: 'Follow any address, no signing',
            onPress: () =>
                onNavigate({
                    name: 'WalletSetup',
                    params: { initialRoute: 'WatchAccount', entry },
                }),
        },
    ];
    const externalSignerOptions: AddOption[] = [
        {
            // One scanner for one account or the whole wallet: the codes say which.
            key: 'transfer-from-extension',
            icon: 'transfer-from-extension',
            title: 'Transfer from extension',
            description: 'Scan QR codes from the TAOApp browser extension',
            onPress: () =>
                onNavigate({
                    name: 'WalletSetup',
                    params: { initialRoute: 'TransferFromExtension', entry },
                }),
        },
        {
            key: 'ledger',
            icon: 'ledger',
            title: 'Ledger',
            description: 'Connect via Bluetooth',
            onPress: () =>
                onNavigate({
                    name: 'WalletSetup',
                    params: { initialRoute: 'ConnectLedger', entry },
                }),
        },
    ];

    const advancedOptions: AddOption[] = [
        {
            key: 'add-proxy',
            icon: 'proxy',
            title: 'Add Proxy',
            description: 'Create or import a proxy or a pure proxy',
            onPress: () => onNavigate({ name: 'AddProxy' }),
        },
        {
            key: 'multisig',
            icon: 'multisig',
            title: 'Add Multisig',
            description: 'One account, several signers',
            onPress: () => onNavigate({ name: 'AddMultisig' }),
        },
    ];

    // The extension's Add Proxy page, in its order: create, then import.
    const proxyOptions: AddOption[] = [
        {
            key: 'proxy',
            icon: 'proxy-create',
            title: 'Create Proxy',
            description: 'Give another account rights over one of yours',
            onPress: () =>
                onNavigate({
                    name: 'AccountOperation',
                    params: { op: 'add-proxy', from: 'add-account' },
                }),
        },
        {
            key: 'pure-proxy',
            icon: 'pure-proxy-create',
            title: 'Create Pure Proxy',
            description: 'A keyless account your keys control',
            onPress: () =>
                onNavigate({
                    name: 'AccountOperation',
                    params: { op: 'create-pure', from: 'add-account' },
                }),
        },
        {
            key: 'import-proxy',
            icon: 'proxy-import',
            title: 'Import Proxy',
            description: 'An account that made one of yours its proxy',
            onPress: () => onNavigate({ name: 'ActAsAccount', params: { from: 'add-account' } }),
        },
        {
            key: 'import-pure-proxy',
            icon: 'pure-proxy-import',
            title: 'Import Pure Proxy',
            description: 'A pure proxy made elsewhere that you control',
            onPress: () => onNavigate({ name: 'PureAddExisting', params: { from: 'add-account' } }),
        },
        {
            key: 'find-accounts-to-act-for',
            icon: 'search',
            title: 'Find accounts to act for',
            description: 'Search the whole chain, no address needed',
            onPress: () =>
                onNavigate({ name: 'FindAccountsToActFor', params: { from: 'add-account' } }),
        },
    ];

    // The extension's Add Multisig page, in its order: create, then import a shared setup.
    const multisigOptions: AddOption[] = [
        {
            key: 'create-multisig',
            icon: 'multisig-create',
            title: 'Create Multisig',
            description: 'Create a new multisig account',
            onPress: () => onNavigate({ name: 'MultisigCreate' }),
        },
        {
            key: 'import-multisig',
            icon: 'multisig-import',
            title: 'Import Multisig Setup',
            description: 'Import shared multisig configuration',
            onPress: () => onNavigate({ name: 'MultisigImport' }),
        },
    ];

    const backupOptions: AddOption[] = [
        {
            key: 'restore-backup',
            // The approved backup mark — the same one the More hub's
            // Backup & Restore door wears.
            icon: 'restore',
            title: 'Restore from Backup',
            description: 'Accounts from a TAOApp backup file',
            onPress: () =>
                onNavigate({
                    name: 'WalletSetup',
                    params: { initialRoute: 'RestoreBackup', entry },
                }),
        },
    ];

    const groups: Array<{ title?: string; options: AddOption[] }> =
        variant === 'proxy'
            ? [{ options: proxyOptions }]
            : variant === 'multisig'
              ? [{ options: multisigOptions }]
              : variant === 'start'
                ? // The first-start sections: the standard ways in, the external
                  // signers, and Recovery from a backup file.
                  [
                      { title: 'Standard accounts', options: ownAccountOptions },
                      { title: 'External', options: externalSignerOptions },
                      { title: 'Recovery', options: backupOptions },
                  ]
                : [
                      { title: 'Standard accounts', options: ownAccountOptions },
                      ...(advanced ? [{ title: 'Advanced', options: advancedOptions }] : []),
                      { title: 'External', options: externalSignerOptions },
                  ];

    const renderOption = (option: AddOption) => (
        <TouchableOpacity
            key={option.key}
            style={s.optionRow}
            testID={'add-option-' + option.key}
            onPress={option.onPress}
            accessibilityRole="button"
            accessibilityLabel={option.title}
        >
            <View style={s.optionIcon}>
                <Icon name={option.icon} role="mark" color={colors.accent.primary} />
            </View>
            <View style={s.rowText}>
                <Text style={s.rowTitle}>{option.title}</Text>
                <Text style={s.secondary}>{option.description}</Text>
            </View>
        </TouchableOpacity>
    );

    return (
        <View style={s.optionList}>
            {groups.map((group, groupIndex) => (
                <View key={group.title ?? 'all'}>
                    {groupIndex > 0 && (
                        <View style={s.groupDivider}>
                            <Divider />
                        </View>
                    )}
                    {group.title ? (
                        <View style={s.optionGroupLabel}>
                            <GroupTitle title={group.title} />
                        </View>
                    ) : null}
                    {group.options.map((option, index) => (
                        <React.Fragment key={option.key}>
                            {index > 0 && <Divider />}
                            {renderOption(option)}
                        </React.Fragment>
                    ))}
                </View>
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        rowText: { flex: 1, minWidth: 0, gap: spacing.xs },
        rowTitle: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
        },
        secondary: { ...textStyles(colors).caption },
        optionList: { gap: spacing.sm },
        groupDivider: { marginVertical: layout.sectionGap },
        optionGroupLabel: {
            marginBottom: spacing.sm,
        },
        optionRow: {
            minHeight: componentSizes.touchTarget * 1.5,

            paddingVertical: spacing.md,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
        },
        optionIcon: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
