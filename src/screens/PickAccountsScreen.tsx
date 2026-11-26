/**
 * The wallet's accounts an address field may take, on a page of their own: what the field is
 * for decides which (`accountChoices`), and its title is the field's. A tap on a row takes that
 * one account back to the field. A multisig's signatories gather several: the boxes on the
 * right tick them, and the button that appears under the list takes them all (§7.6).
 */
import React, { useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity } from 'react-native';
import { CommonActions, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { AccountBadge, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useWallet } from '@/src/hooks/useWallet';
import { accountChoices } from '@/src/lib/account-choices';
import { truncateAddress } from '@/src/lib/address-format';
import { MAX_SIGNATORIES } from '@/src/lib/multisig-signatories';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { componentSizes, spacing, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function PickAccountsScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'PickAccounts'>>();
    const { params, key } = useRoute<RouteProp<RootStackParamList, 'PickAccounts'>>();
    const { colors } = useTheme();
    const s = styles(colors);
    const { wallets } = useWallet();
    const proxyMarks = useProxyMarks();
    const exclude = params.exclude ?? [];
    const choices = accountChoices(params.purpose, wallets, exclude);
    // Only a multisig's signatories are gathered several at a time.
    const several = params.purpose === 'signatories';
    const [checked, setChecked] = useState<readonly string[]>([]);
    // Room left under the chain's limit: a box past it cannot be ticked.
    const room = several ? MAX_SIGNATORIES - exclude.length : 1;

    /**
     * Back to the field below this page with these accounts, in the order given (`picked`).
     * Found from this page's own place in the stack, and only while the page is the one in
     * view: a second tap landing as it leaves cannot hand the pick to the screen under the field.
     */
    const pickAndReturn = (picked: readonly string[]) => {
        if (!navigation.isFocused()) return;
        const { routes } = navigation.getState();
        const at = routes.findIndex(route => route.key === key);
        if (at < 1) return;
        navigation.dispatch({ ...CommonActions.setParams({ picked }), source: routes[at - 1].key });
        navigation.goBack();
    };

    const toggle = (address: string) =>
        setChecked(current =>
            current.includes(address)
                ? current.filter(entry => entry !== address)
                : current.length < room
                  ? [...current, address]
                  : current
        );

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title={params.title}
                testID="PickAccountsTitle"
                onBack={() => navigation.goBack()}
            />
            <ScrollView contentContainerStyle={s.list} showsVerticalScrollIndicator={false}>
                {choices.length === 0 ? (
                    // True of every field: none left for it, or none of the kind it takes.
                    <PageMessage text="None of your accounts can be chosen here." />
                ) : (
                    choices.map((wallet, at) => {
                        const isChecked = checked.includes(wallet.address);
                        const blocked = !isChecked && checked.length >= room;
                        return (
                            <React.Fragment key={wallet.id}>
                                {at > 0 && <AccountListDivider flush />}
                                <AccountListRow
                                    flush="start"
                                    address={wallet.address}
                                    label={wallet.label}
                                    caption={truncateAddress(wallet.address)}
                                    badge={
                                        <AccountBadge
                                            wallet={wallet}
                                            proxyMark={proxyMarks(wallet)}
                                        />
                                    }
                                    // The row takes this one account at once; a box is for
                                    // gathering several.
                                    onPress={() => pickAndReturn([wallet.address])}
                                    disabled={room <= 0}
                                    // Its badge in words after its name, as the row draws it.
                                    accessibilityLabel={[
                                        several ? `Add ${wallet.label}` : `Choose ${wallet.label}`,
                                        accountBadgeSpeech({
                                            wallet,
                                            form: 'icon',
                                            proxyMark: proxyMarks(wallet),
                                        }),
                                    ]
                                        .filter(Boolean)
                                        .join(', ')}
                                    {...(several
                                        ? {
                                              accessibilityActions: [
                                                  {
                                                      name: 'toggle',
                                                      label: isChecked ? 'Unselect' : 'Select',
                                                  },
                                              ],
                                              onAccessibilityAction: (name: string) => {
                                                  if (name === 'toggle' && !blocked)
                                                      toggle(wallet.address);
                                              },
                                              accessibilityState: {
                                                  checked: isChecked,
                                                  disabled: room <= 0,
                                              },
                                              trailing: (
                                                  <TouchableOpacity
                                                      style={s.box}
                                                      onPress={() => toggle(wallet.address)}
                                                      disabled={blocked}
                                                      accessible={false}
                                                      testID={`pick-account-box-${wallet.address}`}
                                                  >
                                                      <CheckboxMark
                                                          checked={isChecked}
                                                          disabled={blocked}
                                                      />
                                                  </TouchableOpacity>
                                              ),
                                          }
                                        : {})}
                                    testID={`pick-account-${wallet.address}`}
                                />
                            </React.Fragment>
                        );
                    })
                )}
            </ScrollView>
            {checked.length > 0 && (
                <ScreenFooter testID="pick-accounts-footer">
                    <AppButton
                        variant="accent"
                        label="Add accounts"
                        onPress={() => pickAndReturn(checked)}
                        testID="pick-accounts-add"
                    />
                </ScreenFooter>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({
        list: { flexGrow: 1, paddingBottom: spacing.lg },
        // The box is a control of its own: a touch target square at the row's end.
        box: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
