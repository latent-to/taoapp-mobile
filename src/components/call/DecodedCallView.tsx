/**
 * A call read out: what it does, its arguments, and the calls it carries — a batch's, a
 * proxy's — nested under it, so a review shows what will run. A site's request and a pending
 * multisig operation alike. An account it names is the app's account row under its argument's
 * label — identicon, its name on this phone and short address, else the short address alone —
 * and tapping it copies the whole address (2026-10-22: the address written out over
 * several lines read as noise; the identicon tells look-alikes apart by sight, the copy gives
 * every character).
 */
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AccountInline } from '@/src/components/ui/AccountInline';
import { COPY_ADDRESS_HINT, COPY_VALUE_HINT, CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { truncateAddress, truncateHash } from '@/src/lib/address-format';
import type { DecodedCall } from '@/src/lib/subtensor-call-decoder';
import {
    amountFigures,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { argTitle, argValueText, callTitle, isWholeHex } from './call-format';

export function DecodedCallView({
    call,
    nameOf,
    depth = 0,
    named = true,
}: {
    call: DecodedCall;
    /**
     * False where a caption over it already names the call (the Details sheet's "CALL · Kill
     * pure"): its arguments and inner calls only.
     */
    named?: boolean;
    /** An account's name on this phone (`accountNameOf`), or null. */
    nameOf?: (account: string) => string | null;
    depth?: number;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copy = useCopyValue();
    return (
        <View style={depth === 0 ? s.card : s.nested} testID={`dapp-call-${depth}`}>
            {/* An if_else's two calls are told apart: the fallback runs only should main fail. */}
            {call.via === 'main' || call.via === 'fallback' ? (
                <Text style={s.via}>{call.via === 'main' ? 'Main' : 'Otherwise'}</Text>
            ) : null}
            {named && (
                <View style={s.titleRow}>
                    <Text style={s.title}>{callTitle(call.call)}</Text>
                    {/* The pallet only where the title does not already say it ("Proxy" twice). */}
                    {call.pallet.toLowerCase() !== callTitle(call.call).toLowerCase() && (
                        <Text style={s.pallet}>{call.pallet}</Text>
                    )}
                </View>
            )}
            {call.args.map(arg => {
                const title = argTitle(arg.name, call);
                // Bytes or a hash: short on the right, the whole copied by a tap.
                if (!arg.account && isWholeHex(arg.value)) {
                    return (
                        <TouchableOpacity
                            key={arg.name}
                            style={s.argRow}
                            onPress={() => void copy(arg.value, `${title} copied`)}
                            accessibilityRole="button"
                            accessibilityLabel={title}
                            accessibilityHint={COPY_VALUE_HINT}
                        >
                            <Text style={s.argName}>{title}</Text>
                            <View style={s.accountValue}>
                                <Text style={s.argValue} numberOfLines={1}>
                                    {truncateHash(arg.value)}
                                </Text>
                                <CopyGlyph />
                            </View>
                        </TouchableOpacity>
                    );
                }
                if (!arg.account) {
                    return (
                        <View key={arg.name} style={s.argRow}>
                            <Text style={s.argName}>{title}</Text>
                            {/* Selectable only as it was decoded: a grouped figure copied would
                                carry its commas. */}
                            <Text
                                style={s.argValue}
                                selectable={argValueText(call, arg) === arg.value}
                            >
                                {argValueText(call, arg)}
                            </Text>
                        </View>
                    );
                }
                const address = arg.account;
                const label = nameOf?.(address) ?? truncateAddress(address);
                // Its role on the left, the account on the right — as every account in a line
                // is drawn (2026-10-22); a tap copies it whole.
                return (
                    <TouchableOpacity
                        key={arg.name}
                        style={s.argRow}
                        onPress={() => void copy(address)}
                        accessibilityRole="button"
                        accessibilityLabel={`${title} ${label}`}
                        accessibilityHint={COPY_ADDRESS_HINT}
                    >
                        <Text style={s.argName}>{title}</Text>
                        <View style={s.accountValue}>
                            <AccountInline address={address} label={label} style={s.argValue} />
                            <CopyGlyph />
                        </View>
                    </TouchableOpacity>
                );
            })}
            {call.inner.map((inner, index) => (
                <DecodedCallView
                    key={index}
                    call={inner}
                    {...(nameOf ? { nameOf } : {})}
                    depth={depth + 1}
                />
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // Flat, as every block is (2026-10-22).
        // The rows' own inset is the rhythm, as the details' (2026-10-22): no gap added.
        card: {},
        nested: {
            borderLeftWidth: 2,
            borderLeftColor: colors.separator.line,
            paddingLeft: spacing.md,
            marginTop: spacing.xs,
        },
        titleRow: {
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: spacing.sm,
        },
        title: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
            flexShrink: 1,
        },
        pallet: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        via: { ...textStyles(colors).overline, color: colors.text.tertiary },
        // A row as a details row is (`DetailsRow`): the same inset, the same faces; a touch
        // target tall, as the copying ones must be, so every argument keeps one rhythm.
        argRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
            paddingVertical: spacing.xs,
            minHeight: componentSizes.touchTarget,
        },
        accountValue: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            flexShrink: 1,
        },
        argName: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        argValue: {
            ...textStyles(colors).body,
            ...amountFigures,
            color: colors.text.primary,
            flexShrink: 1,
            textAlign: 'right',
        },
    })
);
