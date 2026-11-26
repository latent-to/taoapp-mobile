/**
 * The route a signature takes: the account it acts for, each proxy or multisig it passes
 * through, and the key on this phone that signs — one line, read left to right as every path in
 * the app reads, with its (?) on the right. The account's own key never draws one.
 *
 * Drawn whole only on Act as another account, one line per route the proof found. The route
 * chooser's list says each route in its words (`routeSpoken`) from here.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { BadgePill } from '@/src/components/ui/AccountBadge';
import { AccountInline } from '@/src/components/ui/AccountInline';
import { collapsedPath, pathLinkWords } from '@/src/lib/call-path';
import { accountSs58, type PublicKeyHex } from '@/src/lib/proxy-relations';
import type { RouteHop } from '@/src/lib/route-preferences';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface RouteLineProps {
    /** `hops[0]` touches the target, as the resolver lists them. */
    readonly hops: readonly RouteHop[];
    /** Every account on the route, target first, leaf last. */
    readonly accounts: readonly PublicKeyHex[];
    /** An account's name on this device, or its short address. */
    readonly labelOf: (account: PublicKeyHex) => string;
    /** The line opens the route choice: a chevron says it leads on. */
    readonly onPress?: () => void;
    readonly testID?: string;
}

/**
 * The route in words, from the account it acts for down to the key, each link as the path says
 * it: "Main, through Phone, Staking proxy"; the own key "Main, with its own key".
 */
export function routeSpoken(
    hops: readonly RouteHop[],
    accounts: readonly PublicKeyHex[],
    labelOf: (account: PublicKeyHex) => string
): string {
    if (hops.length === 0) return `${labelOf(accounts[0])}, with its own key`;
    return [
        labelOf(accounts[0]),
        ...hops.map(
            (hop, at) => `through ${labelOf(accounts[at + 1])}, ${pathLinkWords(hop, 'spoken')}`
        ),
    ].join(', ');
}

/**
 * The path alone, the account acted for first — "Main ← Staking ← Phone" — for every face that
 * says a route on one line. No frame, no help mark of its own.
 */
export function RoutePath({
    hops,
    accounts,
    labelOf,
}: Pick<RouteLineProps, 'hops' | 'accounts' | 'labelOf'>) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.line}>
            {hops.length === 0 ? (
                <Text style={s.target} numberOfLines={1}>
                    Sign with key
                </Text>
            ) : (
                accounts.map((account, at) => (
                    <React.Fragment key={`${account}-${at}`}>
                        {at > 0 && (
                            <View style={s.edge}>
                                <Icon name="signs-for" role="inline" />
                                <Text style={s.edgeLabel}>{pathLinkWords(hops[at - 1])}</Text>
                                <Icon name="signs-for" role="inline" />
                            </View>
                        )}
                        <Text style={at === 0 ? s.target : s.node} numberOfLines={1}>
                            {labelOf(account)}
                        </Text>
                    </React.Fragment>
                ))
            )}
        </View>
    );
}

/**
 * A route folded to one line — the account acted for, how many it passes, the one that signs:
 * "Main ← +1 ← Phone". Never wraps: the names give way first. The list's rows and the default
 * signer's line say a route this way.
 */
/** How much sooner the first name gives way than the signer's, both too long for the line. */
const SHRINK_FIRST = 4;

export function RouteCollapsed({
    accounts,
    labelOf,
    quiet = false,
}: {
    /** Every account on the route, target first, leaf last. */
    readonly accounts: readonly PublicKeyHex[];
    readonly labelOf: (account: PublicKeyHex) => string;
    /** A route that cannot sign: its names in the quiet ink. */
    readonly quiet?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const collapsed = collapsedPath(accounts);
    if (!collapsed) return null;
    const name = quiet ? s.collapsedQuiet : s.collapsedName;
    return (
        <View style={s.collapsed}>
            {/* The account acted for is the same on every row: its name gives way first. */}
            <View style={collapsed.last ? s.collapsedFirst : s.collapsedOnly}>
                <AccountInline
                    address={accountSs58(collapsed.first)}
                    label={labelOf(collapsed.first)}
                    style={name}
                />
            </View>
            {collapsed.between > 0 && (
                <>
                    <Icon name="signs-for" role="inline" />
                    <BadgePill label={`+${collapsed.between}`} />
                </>
            )}
            {collapsed.last && (
                <>
                    <Icon name="signs-for" role="inline" />
                    <View style={s.collapsedLast}>
                        <AccountInline
                            address={accountSs58(collapsed.last)}
                            label={labelOf(collapsed.last)}
                            style={name}
                        />
                    </View>
                </>
            )}
        </View>
    );
}

export function RouteLine({ hops, accounts, labelOf, onPress, testID }: RouteLineProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const spoken = routeSpoken(hops, accounts, labelOf);
    const line = <RoutePath hops={hops} accounts={accounts} labelOf={labelOf} />;
    return (
        <View style={s.row} testID={testID}>
            {onPress ? (
                <TouchableOpacity
                    style={s.pressable}
                    onPress={onPress}
                    accessibilityRole="button"
                    accessibilityLabel={spoken}
                    accessibilityHint="Opens the routes it can take"
                    testID={testID ? `${testID}-toggle` : undefined}
                >
                    {line}
                    <Icon name="open" role="control" color={colors.text.tertiary} />
                </TouchableOpacity>
            ) : (
                <View style={s.still} accessible accessibilityLabel={spoken}>
                    {line}
                </View>
            )}
            <HelpHint topic="route" />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        section: {
            gap: spacing.sm,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        pressable: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: componentSizes.touchTarget,
        },
        still: {
            flex: 1,
        },
        line: {
            flex: 1,
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            rowGap: spacing.xs,
            columnGap: spacing.xs,
        },
        node: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        collapsed: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            flexShrink: 1,
        },
        collapsedFirst: { flexShrink: SHRINK_FIRST },
        collapsedOnly: { flexShrink: 1 },
        collapsedLast: { flexShrink: 1 },
        collapsedName: { ...textStyles(colors).rowTitle },
        collapsedQuiet: { ...textStyles(colors).rowTitle, color: colors.text.tertiary },
        target: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        edge: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        edgeLabel: {
            ...textStyles(colors).label,
            color: colors.accent.subtle,
        },
    })
);
