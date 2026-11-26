/**
 * Choosing the validator stake is delegated to, or a lock points at.
 *
 * In the swap only reachable with the "Recommended validator" preference turned off, so
 * everyone who gets here asked for the choice; the lock form asks it of everyone. The list comes from the backend; on an endpoint without
 * one the picker degrades to entering a hotkey by hand rather than pretending the list is
 * empty.
 *
 * Every validator is an account, so each is the app's account row — identicon, name, its short
 * hotkey and the stake behind it — under the app's one search, the loupe beside the ✕.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { StatusBadge } from '@/src/components/ui/StatusBadge';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { DeferredTail, FIRST_SCREEN_ROWS } from '@/src/components/ui/DeferredTail';
import { formatCompactNumber } from '@/src/lib/format-utils';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { useRootValidators } from '@/src/backendless/useRootValidators';
import { ROOT_NETUID } from '@/src/lib/swap/types';
import { rootValidatorChoices } from '@/src/lib/validator-lists';
import { useSubnetValidators } from '@/src/backendless/useSubnetValidators';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { recommendedValidatorFor } from '@/src/backendless/availability';
import {
    filterValidatorChoices,
    manualHotkeyReason,
    pickerChoices,
    validatorDisplayName,
    type ManualHotkeyReason,
    type ValidatorChoice,
} from '@/src/lib/swap/validators';
import { truncateAddress } from '@/src/lib/address-format';
import { isolateUnit } from '@/src/lib/swap/amount';
import {
    amountFigures,
    type ColorPalette,
    listRowHeight,
    spacing,
    textStyles,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { AmountText } from '@/src/components/ui/AmountText';
import { useKeyboardDone } from '@/src/components/ui/KeyboardDoneBar';

/** Why the sheet is asking for an address, in the words the person needs. */
const MANUAL_REASON_TEXT: Record<ManualHotkeyReason, string> = {
    load_failed: 'The validator list could not be loaded. Enter a hotkey instead.',
    // Root's list or a subnet's: the chain named no validator.
    no_validators: 'No validators listed here. Enter a hotkey instead.',
    no_other_validator: 'No other validator earns on this subnet. Enter a hotkey instead.',
};

interface SwapValidatorPickerProps {
    /** What the stakes are counted in — the destination subnet's symbol, or τ on Root. */
    unit: string;
    visible: boolean;
    onClose: () => void;
    netuid: number | null;
    selectedHotkey: string;
    /** Excluded when the destination must differ from the source position's validator. */
    excludeHotkey?: string;
    /**
     * False where the choice is not a stake: a lock gives its validator weight toward the
     * subnet's ownership, so no one is put forward there.
     */
    recommends?: boolean;
    /**
     * Validators listed whatever the subnet's list holds — the account's own here, which a
     * list of the validators the subnet pays can leave out.
     */
    alsoList?: readonly ValidatorChoice[];
    onSelect: (hotkey: string) => void;
}

export function SwapValidatorPicker({
    unit,
    visible,
    onClose,
    netuid,
    selectedHotkey,
    excludeHotkey,
    recommends = true,
    alsoList,
    onSelect,
}: SwapValidatorPickerProps) {
    const { colors } = useTheme();
    const { inputAccessoryViewID, doneBar } = useKeyboardDone();
    const s = styles(colors);

    const [manualHotkey, setManualHotkey] = useState('');
    const [search, setSearch] = useState('');

    // Only while open. Root answers from its own membership — TAO staked there earns only on
    // the hotkeys registered on it — and a subnet with its validators. Both lists come from
    // the backend where there is one and from the chain otherwise (`src/backendless`).
    const isRoot = netuid === ROOT_NETUID;
    const asking = visible && netuid !== null;
    // Marked only where the chain has a recommendation (TAO.app on Finney's chain).
    const profileRecommends = recommendedValidatorFor(useNetwork().profile);
    const recommendedHotkey = recommends ? profileRecommends : null;
    const root = useRootValidators(asking && isRoot);
    const subnet = useSubnetValidators(asking && !isRoot ? netuid : null, recommendedHotkey);

    // The search and a half-typed hotkey start over on each opening, as they did when
    // this was a page.
    useEffect(() => {
        if (!visible) return;
        setSearch('');
        setManualHotkey('');
    }, [visible]);

    const validators = useMemo<ValidatorChoice[] | null>(() => {
        if (!asking) return null;
        if (isRoot) {
            return root.loading ? null : rootValidatorChoices(root.validators, recommendedHotkey);
        }
        return subnet.choices;
    }, [asking, isRoot, root.loading, root.validators, subnet.choices, recommendedHotkey]);

    const manualValid = isValidSubstrateAddress(manualHotkey.trim());
    const failed = isRoot ? root.failed : subnet.failed;

    // What the sheet offers is the list with its own validators: only that whole list being
    // empty, or holding no one but the excluded, sends it to a typed hotkey. A list that could
    // not be read offers its own validators all the same, beside the typed hotkey.
    const offered = useMemo(() => {
        const read = validators ?? (failed ? [] : null);
        return read === null ? null : pickerChoices(read, alsoList ?? [], undefined);
    }, [validators, failed, alsoList]);
    const available = useMemo(
        () => (offered === null ? null : pickerChoices(offered, [], excludeHotkey)),
        [offered, excludeHotkey]
    );
    const manualReason = manualHotkeyReason({ failed, listed: offered, available });
    const showManual = manualReason !== null;

    const shown = useMemo(
        () => (available === null ? [] : filterValidatorChoices(available, search)),
        [available, search]
    );

    // Every validator is an account: the app's account row (2026-10-27), a dotted line
    // between rows as in every list of accounts, selection a fill inside the page gutter.
    const renderRow = (validator: (typeof shown)[number], at: number) => {
        const isSelected = validator.hotkey === selectedHotkey;
        const name = validatorDisplayName(validator.hotkey, validator.name);
        return (
            <React.Fragment key={validator.hotkey}>
                {at > 0 && <AccountListDivider />}
                <AccountListRow
                    address={validator.hotkey}
                    label={name || truncateAddress(validator.hotkey)}
                    // An unnamed validator is its short hotkey already: said once.
                    {...(name === '' ? { caption: null } : {})}
                    badge={
                        validator.hotkey === recommendedHotkey ? (
                            // Our pick, said loudly: the accent pill, as Pending's SIGN.
                            <StatusBadge label="Recommended" variant="accent" />
                        ) : undefined
                    }
                    selected={isSelected}
                    onPress={() => onSelect(validator.hotkey)}
                    accessibilityState={{ selected: isSelected }}
                    trailing={
                        // A dash, not a zero: the amount is unknown for the recommended
                        // validator on a subnet that does not pay it.
                        <AmountText style={s.rowAmount} numberOfLines={1}>
                            {validator.totalStake === null
                                ? '—'
                                : `${formatCompactNumber(validator.totalStake)} ${isolateUnit(unit)}`}
                        </AmountText>
                    }
                    testID={`swap-validator-row-${validator.hotkey}`}
                />
            </React.Fragment>
        );
    };

    // A list that could not be read, or offers no one else, gives way to a hotkey typed in.
    const manualEntry = (
        <View style={s.manualBlock}>
            {manualReason !== null ? (
                <InlineNotice tone="warning" text={MANUAL_REASON_TEXT[manualReason]} />
            ) : null}
            <AccountAddressField
                title="Validator hotkey"
                placeholder="Enter validator hotkey"
                value={manualHotkey}
                onChangeText={setManualHotkey}
                surface="sheet"
                inputAccessoryViewID={inputAccessoryViewID}
                testID="swap-validator-manual-input"
            />
            {doneBar}
            <AppButton
                label="Use this validator"
                variant="accent"
                onPress={() => onSelect(manualHotkey.trim())}
                disabled={!manualValid}
                testID="swap-validator-manual-confirm"
            />
        </View>
    );

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            title="Select validator"
            // The app's one search: folded into a loupe beside the ✕.
            titleSearch={
                showManual
                    ? undefined
                    : {
                          query: search,
                          onQueryChange: setSearch,
                          placeholder: 'Search validators',
                          loupeLabel: 'Search validators',
                          loupeTestID: 'swap-validator-search',
                          fieldTestID: 'swap-validator-search-field',
                          clearTestID: 'swap-validator-search-close',
                      }
            }
            keyboardAvoiding
        >
            {showManual ? (
                // Its own validators, where it has any, stand above the typed hotkey.
                <View style={s.manualWithOwn}>
                    {available !== null && available.length > 0 && (
                        <View>{available.map(renderRow)}</View>
                    )}
                    {manualEntry}
                </View>
            ) : validators === null ? (
                <View style={s.skeletons}>
                    {[0, 1, 2, 3, 4, 5].map(index => (
                        <SkeletonBox key={index} width="100%" height={listRowHeight} />
                    ))}
                </View>
            ) : (
                <>
                    {shown.slice(0, FIRST_SCREEN_ROWS).map(renderRow)}
                    {/* Below the fold, once the sheet settles: their mount never delays its slide. */}
                    {shown.length > FIRST_SCREEN_ROWS && (
                        <DeferredTail>
                            {shown
                                .slice(FIRST_SCREEN_ROWS)
                                .map((row, at) => renderRow(row, FIRST_SCREEN_ROWS + at))}
                        </DeferredTail>
                    )}

                    {shown.length === 0 && (
                        <Text style={s.empty}>
                            {search.trim() === ''
                                ? 'No validators on this subnet'
                                : 'No validator matches that name or address'}
                        </Text>
                    )}
                </>
            )}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        skeletons: {
            gap: spacing.sm,
        },
        rowAmount: {
            ...textStyles(colors).caption,
            ...amountFigures,
            color: colors.text.secondary,
            writingDirection: 'ltr',
        },
        empty: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            textAlign: 'center',
            paddingVertical: spacing.xl,
        },
        manualBlock: {
            gap: spacing.sm,
        },
        manualWithOwn: {
            gap: spacing.base,
        },
    })
);
