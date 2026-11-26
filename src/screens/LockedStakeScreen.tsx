/**
 * Locked stake: the account's conviction locks, one per subnet, read from the chain and
 * shown from the session's last good copy while a refresh runs behind it. Miner collateral
 * is listed beneath — held stake too, released only by what the miner earns.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { StaleNotice } from '@/src/components/ui/StaleNotice';
import { Icon } from '@/src/components/icons';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { BottomModal } from '@/src/components/BottomModal';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { AccountInline, inlineMarkSize } from '@/src/components/ui/AccountInline';
import { DetailsAccountRow, DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import { AppButton } from '@/src/components/ui/AppButton';
import { Divider } from '@/src/components/ui/Divider';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { AmountText } from '@/src/components/ui/AmountText';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { StatusBadge, type BadgeVariant } from '@/src/components/ui/StatusBadge';
import { useActionModals } from '@/src/contexts/action-modals';
import {
    lockToOpenOnArrival,
    useLockSheetHost,
    type LockSnapshotData,
} from '@/src/hooks/useLockSheetHost';
import { useLockSnapshot } from '@/src/hooks/useLockSnapshot';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { useWallet } from '@/src/hooks/useWallet';
import { useValidatorIdentities } from '@/src/backendless/useValidatorIdentities';
import { LOCKS_NOT_HERE } from '@/src/backendless/wording';
import { validatorNameOr } from '@/src/lib/swap/execution';
import { subnetUnitSymbol } from '@/src/lib/format-utils';
import { groupThousands } from '@/src/lib/group-thousands';
import {
    estimateDecayDaysToHalf,
    lockModeBadge,
    type LockActionKind,
    type LockEntry,
    type SubnetLockAvailability,
} from '@/src/lib/stake-locks';
import { TAO_DECIMALS } from '@/src/lib/amount-input';
import { formatRaoFixedDown, formatRaoFixedUp } from '@/src/lib/swap/amount';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    amountFigures,
    dataListLeadingMarkSlot,
    dataListRow,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function LockedStakeScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'LockedStake'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'LockedStake'>>();
    const askedNetuid = route.params?.netuid ?? null;
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { activeWallet } = useWallet();
    const address = activeWallet?.address ?? null;
    const { openAccountSheet } = useActionModals();
    const feed = useLockSnapshot(address);
    const snapshot = feed.data;

    const { presentationSubnets } = useValuationInputs();
    // One read of the subnet list answers both what a subnet is called and what its alpha is
    // written as.
    const subnetByNetuid = useMemo(
        () => new Map(presentationSubnets.map(subnet => [subnet.netuid, subnet])),
        [presentationSubnets]
    );
    const collateral = snapshot !== null && snapshot.kind === 'data' ? snapshot.collateral : [];
    const unitOf = useCallback(
        (netuid: number) => subnetUnitSymbol(subnetByNetuid.get(netuid)?.tokenSymbol),
        [subnetByNetuid]
    );
    const hotkeys = useMemo(() => {
        if (snapshot === null || snapshot.kind !== 'data') return null;
        return [
            ...new Set([
                ...snapshot.locks.map(lock => lock.hotkey),
                ...snapshot.collateral.map(entry => entry.hotkey),
            ]),
        ];
    }, [snapshot]);
    const names = useValidatorIdentities(hotkeys).byHotkey;
    // Named as the swap names validators: identity, else the short hotkey (TAO.app by its label).
    const nameFor = useCallback(
        (hotkey: string) => validatorNameOr(hotkey, names.get(hotkey)?.name),
        [names]
    );

    // A lock's sheet closes before its command opens the page: the page is pushed once
    // the sheet is gone, and the sheet keeps its last frame until then.
    const openAction = useCallback(
        (netuid: number, intent: LockActionKind) =>
            navigation.navigate('LockAction', { netuid, intent }),
        [navigation]
    );
    const { openLock, sheet } = useLockSheetHost({
        snapshot: snapshot !== null && snapshot.kind === 'data' ? snapshot : null,
        openAction,
    });

    // Came from a position's Locked row: its lock's sheet opens once the page has come in,
    // not while it slides, and once — a return from a page over it is not an arrival, and
    // the page leaving is not one either (as Send and Move lock).
    const [arrivedFor, setArrivedFor] = useState<number | null>(null);
    const arrived = useRef(false);
    useEffect(() => {
        if (askedNetuid === null) return;
        return navigation.addListener('transitionEnd', event => {
            if (event.data.closing || arrived.current) return;
            arrived.current = true;
            setArrivedFor(askedNetuid);
        });
    }, [askedNetuid, navigation]);
    useEffect(() => {
        if (arrivedFor === null) return;
        const decision = lockToOpenOnArrival(arrivedFor, snapshot);
        if (decision === 'wait') return;
        setArrivedFor(null);
        if (decision === 'open') openLock(arrivedFor);
    }, [arrivedFor, snapshot, openLock]);

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Locked stake"
                testID="LockedStakeTitle"
                onBack={() => navigation.goBack()}
                help="locked-stake"
            />
            {activeWallet ? (
                <>
                    <Divider />
                    <View style={s.accountRow}>
                        <AccountHeaderRow onPress={() => openAccountSheet({ view: 'switcher' })} />
                    </View>
                    <Divider />
                </>
            ) : null}
            <View style={s.body}>
                {address === null ? (
                    <PageMessage text="Add or watch an account to see its locks." />
                ) : snapshot === null ? (
                    <LoadingState
                        status={feed.failed ? 'failed' : 'loading'}
                        loadingLabel="Reading your locks"
                        failedLabel="Could not read your locks"
                        onRetry={() => void feed.refresh()}
                    />
                ) : snapshot.kind === 'unsupported' ? (
                    <PageMessage text={LOCKS_NOT_HERE} alert testID="LockedStakeUnsupported" />
                ) : (
                    <ScrollView
                        contentContainerStyle={[
                            s.content,
                            activeWallet && s.contentUnderRow,
                            {
                                flexGrow: 1,
                                paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg,
                            },
                        ]}
                        showsVerticalScrollIndicator={false}
                    >
                        {feed.failed ? (
                            <StaleNotice what="figures" onRetry={() => void feed.refresh()} />
                        ) : null}
                        {snapshot.locks.length === 0 && collateral.length === 0 ? (
                            <PageMessage
                                text="No locks on this account."
                                testID="LockedStakeEmpty"
                            />
                        ) : (
                            <View>
                                {snapshot.locks.map(lock => (
                                    <HeldRow
                                        key={lock.netuid}
                                        netuid={lock.netuid}
                                        hotkey={lock.hotkey}
                                        subnetName={subnetByNetuid.get(lock.netuid)?.subnetName}
                                        validatorName={nameFor(lock.hotkey)}
                                        amount={lockedAmountText(lock, unitOf(lock.netuid))}
                                        badge={lockModeBadge(lock.perpetual)}
                                        onOpen={() => openLock(lock.netuid)}
                                        testID={`lock-row-${lock.netuid}`}
                                    />
                                ))}
                            </View>
                        )}
                        {collateral.length > 0 && (
                            // Held by the chain for a miner, not a lock: the same row, under its
                            // own caption, nothing to open.
                            <View testID="LockedStakeCollateral">
                                <GroupTitle title="Miner collateral" help="miner-collateral" />
                                {collateral.map(entry => (
                                    <HeldRow
                                        key={`${entry.netuid}:${entry.hotkey}`}
                                        netuid={entry.netuid}
                                        hotkey={entry.hotkey}
                                        subnetName={subnetByNetuid.get(entry.netuid)?.subnetName}
                                        validatorName={nameFor(entry.hotkey)}
                                        amount={`${formatRaoFixedUp(entry.lockedRao, TAO_DECIMALS)} ${unitOf(entry.netuid)}`}
                                    />
                                ))}
                            </View>
                        )}
                    </ScrollView>
                )}
            </View>
            {address !== null && snapshot !== null && snapshot.kind === 'data' ? (
                <ScreenFooter testID="LockedStakeFooter">
                    <AppButton
                        label="Lock stake"
                        variant="accent"
                        testID="LockStakeCta"
                        onPress={() => navigation.navigate('LockAction', {})}
                    />
                </ScreenFooter>
            ) : null}
            {sheet ? (
                <LockSheet
                    {...sheet}
                    subnetName={subnetByNetuid.get(sheet.lock.netuid)?.subnetName}
                    unit={unitOf(sheet.lock.netuid)}
                    validatorName={nameFor(sheet.lock.hotkey)}
                />
            ) : null}
        </ScreenWrapper>
    );
}

/** A lock's mass as the row and its sheet both write it: up to the rao, never smaller than held. */
function lockedAmountText(lock: LockEntry, unit: string): string {
    return `${formatRaoFixedUp(lock.lockedMassRao, TAO_DECIMALS)} ${unit}`;
}

function decayCaption(unlockRateBlocks: bigint): string {
    const days = Math.round(estimateDecayDaysToHalf(unlockRateBlocks));
    return `~${groupThousands(String(days))}d to 50% unlock`;
}

/**
 * One holding the chain keeps back on a subnet — a lock (its mode, opens its sheet) or a
 * miner's collateral (neither) — drawn as the wallet's data rows are.
 */
function HeldRow({
    netuid,
    hotkey,
    subnetName,
    validatorName,
    amount,
    badge,
    onOpen,
    testID,
}: {
    netuid: number;
    hotkey: string;
    subnetName: string | undefined;
    validatorName: string;
    amount: string;
    badge?: { label: string; variant: BadgeVariant };
    onOpen?: () => void;
    testID?: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const name = subnetName ?? `Subnet ${netuid}`;
    // One element to VoiceOver: it says everything the row shows, the mode included.
    const spoken = [name, validatorName, amount, badge?.label].filter(Boolean).join(', ');
    const content = (
        <>
            <View style={s.lockMark}>
                <SubnetLogo netuid={netuid} size="lg" />
            </View>
            <View style={s.lockText}>
                <Text style={s.rowTitle} numberOfLines={1}>
                    {name}
                </Text>
                {/* A validator is an account: its identicon in front, at the caption's size. */}
                <AccountInline
                    address={hotkey}
                    label={validatorName}
                    style={s.rowCaption}
                    size={inlineMarkSize(typography.fontSize.sm)}
                />
            </View>
            <View style={s.lockValue}>
                <AmountText style={s.rowValue} {...figureFitProps}>
                    {amount}
                </AmountText>
                {/* The badge alone: the decay's pace is one network constant, said once in
                    the sheet's Mode row rather than repeated under every lock. */}
                {badge ? <StatusBadge label={badge.label} variant={badge.variant} /> : null}
            </View>
            {onOpen ? <Icon name="open" role="control" color={colors.text.tertiary} /> : null}
        </>
    );
    // A row with nothing to open is read, not pressed: no button, and never "dimmed".
    return onOpen ? (
        <TouchableOpacity
            style={s.lockRow}
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={spoken}
            testID={testID}
        >
            {content}
        </TouchableOpacity>
    ) : (
        <View style={s.lockRow} accessible accessibilityLabel={spoken} testID={testID}>
            {content}
        </View>
    );
}

function LockSheet({
    visible,
    lock,
    snapshot,
    subnetName,
    unit,
    validatorName,
    onClose,
    onCloseComplete,
    onAction,
}: {
    visible: boolean;
    lock: LockEntry;
    snapshot: LockSnapshotData;
    subnetName: string | undefined;
    unit: string;
    validatorName: string;
    onClose: () => void;
    onCloseComplete: () => void;
    onAction: (netuid: number, intent: LockActionKind) => void;
}) {
    const availability: SubnetLockAvailability | undefined = snapshot.availability.get(lock.netuid);
    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onCloseComplete={onCloseComplete}
            title={`Lock · ${subnetName ?? `Subnet ${lock.netuid}`}`}
            // The commands stay in reach under the figures, as every sheet with commands does.
            footer={
                <View style={sheetStyles.actions}>
                    <AppButton
                        label="Lock more"
                        variant="accent"
                        testID="LockSheetLockMore"
                        onPress={() => onAction(lock.netuid, 'lock')}
                    />
                    <AppButton
                        label="Move lock"
                        variant="neutral"
                        testID="LockSheetMove"
                        onPress={() => onAction(lock.netuid, 'move')}
                    />
                    <AppButton
                        label={lock.perpetual ? 'Switch to decaying' : 'Switch to perpetual'}
                        variant="neutral"
                        testID="LockSheetMode"
                        onPress={() => onAction(lock.netuid, 'mode')}
                    />
                </View>
            }
        >
            <SheetBlocks>
                <DetailsGroup title="Details">
                    {/* The account the lock points at: identicon and name, a tap copies it. */}
                    <DetailsAccountRow
                        label="Validator"
                        address={lock.hotkey}
                        name={validatorName}
                        testID="LockSheetValidator"
                    />
                    <DetailsRow
                        label="Locked"
                        value={lockedAmountText(lock, unit)}
                        help="locked-stake"
                    />
                    {availability !== undefined && (
                        <>
                            <DetailsRow
                                label="Available"
                                value={`${formatRaoFixedDown(availability.availableRao, TAO_DECIMALS)} ${unit}`}
                            />
                            <DetailsRow
                                label="Total stake"
                                value={`${formatRaoFixedDown(availability.totalRao, TAO_DECIMALS)} ${unit}`}
                            />
                        </>
                    )}
                    <DetailsRow
                        label="Conviction"
                        value={`${formatRaoFixedDown(lock.convictionRao, TAO_DECIMALS)} ${unit}`}
                        help="lock-conviction"
                    />
                    <DetailsRow
                        label="Mode"
                        value={lockModeBadge(lock.perpetual).label}
                        {...(lock.perpetual
                            ? { warning: 'lock-perpetual' as const }
                            : { help: 'lock-decay' as const })}
                        note={lock.perpetual ? undefined : decayCaption(snapshot.unlockRateBlocks)}
                    />
                </DetailsGroup>
            </SheetBlocks>
        </BottomModal>
    );
}

const sheetStyles = StyleSheet.create({
    actions: { gap: spacing.sm },
});

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        body: { flex: 1 },
        content: { gap: layout.sectionGap },
        accountRow: { paddingTop: spacing.sm },
        contentUnderRow: { paddingTop: spacing.sm },
        // The row of every data list: the wallet's positions wear the same rhythm.
        lockRow: dataListRow,
        lockMark: dataListLeadingMarkSlot,
        lockText: { flex: 1, minWidth: 0, gap: spacing.xs },
        lockValue: { maxWidth: '50%', alignItems: 'flex-end', gap: spacing.xs },
        rowTitle: textStyles(colors).rowTitle,
        rowValue: {
            ...textStyles(colors).rowTitle,
            ...amountFigures,
            // A subnet's sign can be a right-to-left letter; the line keeps it after the
            // figure, as the wallet's asset rows do.
            writingDirection: 'ltr',
        },
        rowCaption: {
            ...textStyles(colors).caption,
            flexShrink: 1,
        },
    })
);
