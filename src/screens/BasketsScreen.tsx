/**
 * Every root validator's basket, behind More's Holders door: what each fund is worth and
 * what the account's part of it would pay on a claim, largest first. A row opens the
 * validator's page, where its basket card takes the buy — one way in, one sheet.
 *
 * Opens on its last chain snapshot and refreshes on every visit, Root validators only —
 * only they take a buy. Names and logos come from the validators directory where the
 * network has one; elsewhere a row is its address.
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { StaleNotice } from '@/src/components/ui/StaleNotice';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SettingsSection, settingsSectionStyles } from '@/src/components/SettingsRow';
import { AmountText } from '@/src/components/ui/AmountText';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { ActionSearchHeader } from '@/src/components/ui/ActionSearchHeader';
import { ValidatorLogo } from '@/src/components/ui/ValidatorLogo';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { truncateAddress } from '@/src/lib/address-format';
import { basketListFeed } from '@/src/lib/chain-feeds';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import { formatRaoFixedDown } from '@/src/lib/swap/amount';
import { matchesQuery } from '@/src/lib/text-search';
import { WHOLE_CHAIN } from '@/src/lib/validator-feeds';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    dataListMarkSlot,
    figureFitProps,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { BASKETS_NOT_HERE } from '@/src/backendless/wording';
import { Icon } from '@/src/components/icons';

export function BasketsScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { address } = useWallet();
    const { getBasketList } = useSubtensor();

    const {
        data: list,
        failed,
        refresh,
    } = useCachedFeed(basketListFeed, address ?? WHOLE_CHAIN, owner =>
        getBasketList(owner === WHOLE_CHAIN ? null : owner)
    );

    // Names and logos of the baskets' validators — from the backend, or the chain without one.
    const identityFor = useValidatorIdentities(
        list?.kind === 'ready' ? list.baskets.map(basket => basket.hotkey) : null
    ).byHotkey;
    const rows = useMemo(() => (list?.kind === 'ready' ? list.baskets : []), [list]);
    // Found by the validator's name or its hotkey, by the rule every list's search follows.
    const [query, setQuery] = useState('');
    const shownRows = useMemo(
        () =>
            rows.filter(basket =>
                matchesQuery(query, identityFor.get(basket.hotkey)?.name, basket.hotkey)
            ),
        [rows, query, identityFor]
    );

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ActionSearchHeader
                title="Baskets"
                placeholder="Search by name or hotkey..."
                query={query}
                onQueryChange={setQuery}
                actions={[]}
                onBack={() => navigation.goBack()}
                help="basket"
                searchTestID="BasketsSearchInput"
                clearTestID="BasketsClearSearch"
            />
            {list === null || (list.kind === 'unavailable' && failed) ? (
                <LoadingState
                    status={failed ? 'failed' : 'loading'}
                    loadingLabel="Reading the baskets"
                    failedLabel="Could not read the baskets"
                    onRetry={() => void refresh()}
                />
            ) : list.kind === 'unavailable' ? (
                <PageMessage text={BASKETS_NOT_HERE} testID="BasketsUnavailable" />
            ) : (
                <ScrollView
                    contentContainerStyle={[
                        {
                            flexGrow: shownRows.length === 0 ? 1 : 0,
                            paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg,
                        },
                    ]}
                    showsVerticalScrollIndicator={false}
                >
                    {failed ? (
                        <StaleNotice
                            what="baskets"
                            onRetry={() => void refresh()}
                            style={s.stale}
                        />
                    ) : null}
                    {list.seeding ? (
                        <Text style={s.note}>The baskets are still being set up.</Text>
                    ) : null}
                    {rows.length === 0 ? (
                        <PageMessage text="No baskets yet." testID="BasketsEmpty" />
                    ) : shownRows.length === 0 ? (
                        <PageMessage text="No baskets found" testID="BasketsNoMatch" />
                    ) : (
                        <>
                            <Text style={s.note}>Open a basket to buy into it.</Text>
                            <SettingsSection testID="BasketsList">
                                {shownRows.map(entry => (
                                    <BasketRow
                                        key={entry.hotkey}
                                        hotkey={entry.hotkey}
                                        navRao={BigInt(entry.navRao)}
                                        positionRao={
                                            entry.positionRao === null
                                                ? null
                                                : BigInt(entry.positionRao)
                                        }
                                        identity={identityFor.get(entry.hotkey)}
                                        onPress={() =>
                                            navigation.navigate('ValidatorDetail', {
                                                hotkey: entry.hotkey,
                                                name: identityFor.get(entry.hotkey)?.name,
                                            })
                                        }
                                    />
                                ))}
                            </SettingsSection>
                        </>
                    )}
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

/**
 * One basket, as the wallet lists an asset: the validator's mark and name over its
 * address; on the trailing edge what the fund is worth and, when there is one, the
 * account's part of it — both floored, as held amounts are.
 */
function BasketRow({
    hotkey,
    navRao,
    positionRao,
    identity,
    onPress,
}: {
    hotkey: string;
    navRao: bigint;
    positionRao: bigint | null;
    identity: { name: string; image?: string } | undefined;
    onPress: () => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const row = settingsSectionStyles(colors, layout);
    const s = styles(colors, layout);
    const name = identity?.name ?? truncateAddress(hotkey);
    const worth = `${formatRaoFixedDown(navRao, 2)} ${TAO_SYMBOL}`;
    const part =
        positionRao === null
            ? null
            : `Your part ${formatRaoFixedDown(positionRao, 4)} ${TAO_SYMBOL}`;
    return (
        <TouchableOpacity
            style={row.row}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={`${name} basket, worth ${worth}${part ? `, ${part}` : ''}`}
            accessibilityHint="Opens the validator, where you can buy into its basket"
            testID={`basket-row-${hotkey}`}
        >
            <View style={dataListMarkSlot}>
                <ValidatorLogo hotkey={hotkey} url={identity?.image} />
            </View>
            <View style={s.text}>
                <Text style={s.name} numberOfLines={1}>
                    {name}
                </Text>
                {identity ? (
                    <Text style={s.address} numberOfLines={1}>
                        {truncateAddress(hotkey)}
                    </Text>
                ) : null}
            </View>
            <View style={s.side}>
                <AmountText style={s.worth} {...figureFitProps}>
                    {worth}
                </AmountText>
                {part ? (
                    <AmountText style={s.part} {...figureFitProps}>
                        {part}
                    </AmountText>
                ) : null}
            </View>
            <Icon name="open" role="control" color={colors.text.tertiary} />
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, _layout: ModeLayout) =>
    StyleSheet.create({
        // The stale line's breath before the next block: this page stacks without a gap.
        stale: { marginBottom: spacing.md },
        note: {
            ...textStyles(colors).caption,

            marginBottom: spacing.md,
        },
        text: {
            flex: 1,
            minWidth: 0,
            gap: spacing.xs,
        },
        name: textStyles(colors).rowTitle,
        address: textStyles(colors).label,
        side: {
            alignItems: 'flex-end',
            gap: spacing.xs,
            maxWidth: '50%',
        },
        worth: {
            ...textStyles(colors).rowTitle,
            ...amountFigures,
            textAlign: 'right',
        },
        part: {
            ...textStyles(colors).label,
            ...amountFigures,
            textAlign: 'right',
        },
    })
);
