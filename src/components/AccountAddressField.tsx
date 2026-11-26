/**
 * The one field an account's address is brought into, wherever the app asks for one: Send's
 * recipient, a proxy, a pure proxy, a multisig's signatories, a watched account, a validator's
 * hotkey. The ways in sit inside the field, on the right — paste, scan, one of my accounts — and
 * nothing hangs under it, so nothing moves when the address is in.
 *
 * Paste shows only while the clipboard holds text, asked without reading it; on iOS 16 it is the
 * system's own paste control, which pastes without the "Allow Paste" prompt. A pasted text that is
 * no address is said so and left out of the field. An address is judged once it is whole, the
 * field is left, or it was pasted or scanned — never letter by letter. A valid one becomes the
 * account it names, a card that clears with a tap; in `entry` mode (a list's draft, as a
 * multisig's signatories) it stays text and is added with "+" or the return key.
 *
 * The camera is the host's (`onScan`): it takes a whole sheet or screen, and a sheet cannot open
 * a second modal. What the address means, and any word about it beyond its format, is the host's
 * too (`error`).
 */
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View, type TextInputInstance } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { useClipboardHasText } from '@/src/hooks/useClipboardHasText';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { accountLabelOf } from '@/src/lib/account-label';
import { isSameAccount, SS58_ADDRESS_LENGTH, truncateAddress } from '@/src/lib/address-format';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import type { StoredWallet } from '@/src/types/wallet';
import {
    componentSizes,
    inputCentered,
    listRowHeight,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon, type IconName } from '@/src/components/icons';

const NOT_AN_ADDRESS = 'Not a valid address.';
const NO_ADDRESS_PASTED = 'There’s no address in the clipboard.';

export interface AccountAddressFieldProps {
    readonly title: string;
    /** A `(?)` beside the title. */
    readonly help?: HelpTopicId;
    readonly placeholder: string;
    /** The text in the field; the host keeps it (an address may come from elsewhere too). */
    readonly value: string;
    readonly onChangeText: (text: string) => void;
    /** The address the field holds, or null while it holds none that is valid. */
    readonly onAddress?: (address: string | null) => void;
    /** What the host says of the address beyond its format ("This is the account itself."). */
    readonly error?: string | null;
    /** The accounts on this phone, to name the card and badge one of them. */
    readonly wallets?: readonly StoredWallet[];
    /**
     * Opens the account picker for this field (PickAccounts); the picked account comes back
     * through `value`. None, no button.
     */
    readonly onPickAccounts?: () => void;
    /** Opens the host's camera; the scanned address comes back through `value`. */
    readonly onScan?: () => void;
    /** 'entry': a list's draft — no card; a valid address is added with "+" or return. */
    readonly mode?: 'single' | 'entry';
    readonly onAdd?: (address: string) => void;
    readonly addLabel?: string;
    /** The ground it sits on: a sheet's, or a screen's (an input on a screen is a well). */
    readonly surface?: 'sheet' | 'screen';
    readonly busy?: boolean;
    readonly autoFocus?: boolean;
    /** The input itself, for a host that gives it the typing at a moment of its own. */
    readonly inputRef?: React.RefObject<TextInputInstance | null>;
    readonly onSubmitEditing?: () => void;
    readonly onFocus?: () => void;
    readonly onBlur?: () => void;
    /** The keyboard's own bar (a sheet's "Done"), where the host draws one. */
    readonly inputAccessoryViewID?: string;
    readonly testID: string;
    readonly cardTestID?: string;
    readonly choicesTestID?: string;
    readonly scanTestID?: string;
    readonly pasteTestID?: string;
}

export function AccountAddressField({
    title,
    help,
    placeholder,
    value,
    onChangeText,
    onAddress,
    error = null,
    wallets = [],
    onPickAccounts,
    onScan,
    mode = 'single',
    onAdd,
    addLabel = 'Add',
    surface = 'screen',
    busy = false,
    autoFocus = false,
    inputRef: hostInputRef,
    onSubmitEditing,
    onFocus,
    onBlur,
    inputAccessoryViewID,
    testID,
    cardTestID = `${testID}-card`,
    choicesTestID = `${testID}-choices`,
    scanTestID = `${testID}-scan`,
    pasteTestID = `${testID}-paste`,
}: AccountAddressFieldProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const clipboardHasText = useClipboardHasText();
    const proxyMarks = useProxyMarks();
    const ownInputRef = useRef<TextInputInstance>(null);
    const inputRef = hostInputRef ?? ownInputRef;
    const [focused, setFocused] = useState(false);
    const [pasteNote, setPasteNote] = useState<string | null>(null);
    // Cleared from its card, the field takes the typing back.
    const [refocus, setRefocus] = useState(false);

    const entered = value.trim();
    const valid = entered !== '' && isValidSubstrateAddress(entered);
    const judged = entered.length >= SS58_ADDRESS_LENGTH || !focused;
    const formatError = entered !== '' && !valid && judged ? NOT_AN_ADDRESS : null;
    const shownError = pasteNote ?? error ?? formatError;
    const ground = surface === 'sheet' ? colors.background.primary : colors.background.tertiary;

    // A word about a paste is about the field as it was: any address brought in since —
    // typed, scanned or picked — takes it away. A paste that brought nothing changes nothing.
    useEffect(() => setPasteNote(null), [entered]);

    useEffect(() => {
        onAddress?.(valid ? entered : null);
        // `onAddress` is the host's callback; only a change of the address asks it again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [valid, entered]);

    const change = (text: string) => {
        setPasteNote(null);
        onChangeText(text);
    };
    const bringIn = (text: string) => {
        const address = text.trim();
        if (isValidSubstrateAddress(address)) {
            setPasteNote(null);
            onChangeText(address);
        } else setPasteNote(NO_ADDRESS_PASTED);
    };

    if (mode === 'single' && valid) {
        const own = wallets.find(wallet => isSameAccount(wallet.address, entered)) ?? null;
        return (
            <View style={s.group}>
                <FieldLabel title={title} {...(help ? { help } : {})} />
                {/* Flush: it stands on the title's column. */}
                <AccountListRow
                    flush="both"
                    fieldValue
                    address={entered}
                    label={accountLabelOf(wallets)(entered)}
                    caption={own ? truncateAddress(entered) : null}
                    badge={
                        own ? <AccountBadge wallet={own} proxyMark={proxyMarks(own)} /> : undefined
                    }
                    onPress={() => {
                        setRefocus(true);
                        onChangeText('');
                    }}
                    disabled={busy}
                    accessibilityHint="Clears the address"
                    trailing={<Icon name="close" role="control" color={colors.text.tertiary} />}
                    testID={cardTestID}
                />
                {shownError ? (
                    <Text style={s.error} accessibilityRole="alert">
                        {shownError}
                    </Text>
                ) : null}
            </View>
        );
    }

    const iconColor = busy ? colors.text.tertiary : colors.accent.primary;
    const icon = (name: IconName, label: string, onPress: () => void, id: string) => (
        <TouchableOpacity
            key={id}
            style={s.icon}
            onPress={onPress}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: busy }}
            testID={id}
        >
            <Icon name={name} role="control" color={iconColor} />
        </TouchableOpacity>
    );
    const adding = mode === 'entry' && valid;
    return (
        <View style={s.group}>
            <FieldLabel title={title} {...(help ? { help } : {})} />
            <View style={[s.field, { backgroundColor: ground }, shownError !== null && s.invalid]}>
                <AppTextInput
                    ref={inputRef}
                    style={[s.input, { backgroundColor: ground }]}
                    value={value}
                    onChangeText={change}
                    placeholder={placeholder}
                    placeholderTextColor={colors.text.tertiary}
                    accessibilityLabel={title}
                    autoCapitalize="none"
                    autoCorrect={false}
                    multiline={false}
                    numberOfLines={1}
                    autoFocus={autoFocus || refocus}
                    returnKeyType={onSubmitEditing ? 'next' : 'done'}
                    enablesReturnKeyAutomatically
                    // A field with a next step keeps the keyboard for it; any other lets it go.
                    submitBehavior={onSubmitEditing ? 'submit' : 'blurAndSubmit'}
                    onSubmitEditing={onSubmitEditing}
                    onFocus={() => {
                        setFocused(true);
                        onFocus?.();
                    }}
                    onBlur={() => {
                        setFocused(false);
                        onBlur?.();
                    }}
                    editable={!busy}
                    {...(inputAccessoryViewID ? { inputAccessoryViewID } : {})}
                    testID={testID}
                />
                {adding ? (
                    icon('add', addLabel, () => onAdd?.(entered), `${testID}-add`)
                ) : (
                    <>
                        {clipboardHasText &&
                            (Clipboard.isPasteButtonAvailable && !busy ? (
                                <View style={s.icon} testID={pasteTestID}>
                                    <Clipboard.ClipboardPasteButton
                                        style={s.systemPaste}
                                        displayMode="iconOnly"
                                        cornerStyle="capsule"
                                        acceptedContentTypes={['plain-text']}
                                        backgroundColor={ground}
                                        foregroundColor={colors.accent.primary}
                                        onPress={data =>
                                            bringIn(data.type === 'text' ? data.text : '')
                                        }
                                    />
                                </View>
                            ) : (
                                icon(
                                    'paste',
                                    'Paste address',
                                    () =>
                                        void Clipboard.getStringAsync().then(bringIn, () =>
                                            setPasteNote(NO_ADDRESS_PASTED)
                                        ),
                                    pasteTestID
                                )
                            ))}
                        {onScan && icon('scan-qr', 'Scan QR code', onScan, scanTestID)}
                        {onPickAccounts &&
                            icon(
                                'person',
                                'Choose one of my accounts',
                                onPickAccounts,
                                choicesTestID
                            )}
                    </>
                )}
            </View>
            {shownError ? (
                <Text style={s.error} accessibilityRole="alert">
                    {shownError}
                </Text>
            ) : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        group: {
            gap: spacing.sm,
        },
        field: {
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: layout.radius.control,
            borderWidth: componentSizes.stroke,
            borderColor: 'transparent',
        },
        invalid: {
            borderColor: colors.status.error,
        },
        input: {
            flex: 1,
            fontFamily: typography.fontFamily.display,
            // As tall as the account card a whole address becomes, its edge included:
            // nothing below the field moves when it turns into the card, or back.
            ...inputCentered(typography.fontSize.sm, listRowHeight - 2 * componentSizes.stroke),
            color: colors.text.primary,
            borderRadius: layout.radius.control,
            paddingHorizontal: spacing.base,
        },
        icon: {
            minWidth: componentSizes.touchTarget,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        // The system draws nothing without a size of its own.
        systemPaste: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
        },
        error: { ...textStyles(colors).caption, color: colors.status.error },
    })
);
