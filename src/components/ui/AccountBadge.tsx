/**
 * An account's kind in one pill, colored by kind as the extension's badge blocks, and a Proxy
 * mark beside it where the account is the real of relations the chain holds. Local keys carry no
 * kind. Beside an address the pills are icons; elsewhere words; spoken always in words. A
 * Ledger's state is drawn only where the caller passes it — a screen where that Ledger signs.
 */
import React from 'react';
import { Icon } from '@/src/components/icons';
import { ArcSpinner } from './ArcSpinner';
import {
    ledgerModelShortName,
    type LedgerConnectionState,
    type LedgerProgress,
} from '@/src/types/ledger';
import { StyleSheet, Text, View } from 'react-native';
import { useOnScreenWash } from '@/src/components/ui/screen-ground-context';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { IconName } from '@/src/icons';
import type { ProxyMark } from '@/src/lib/proxy-relationships';
import type { StoredWallet } from '@/src/types/wallet';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import {
    chromeLabelProps,
    iconSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type BadgeKind,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** A state mark inside a pill: before its words, or before its glyph. */
type BadgeStateIcon =
    | 'done'
    | 'ledger-off'
    | 'ledger-unlock'
    | 'ledger-open-app'
    | 'ledger-verify'
    | 'ledger-approve'
    | 'loading'
    | 'warning';

export interface AccountBadgeDescriptor {
    label: string;
    kind: BadgeKind;
    /** A Ledger's state mark; each step the person takes on it wears its own (2026-11-04). */
    icon?: BadgeStateIcon;
    accessibilityLabel?: string;
}

const ledgerStatuses = {
    ready: { icon: 'done', accessibilityLabel: 'Ledger ready' },
    disconnected: { icon: 'ledger-off', accessibilityLabel: 'Ledger not connected' },
    scanning: { icon: 'loading', accessibilityLabel: 'Searching for Ledger' },
    connecting: { icon: 'loading', accessibilityLabel: 'Connecting to Ledger' },
    'checking-app': { icon: 'loading', accessibilityLabel: 'Checking Ledger' },
    'unlock-device': { icon: 'ledger-unlock', accessibilityLabel: 'Unlock Ledger' },
    'open-app': { icon: 'ledger-open-app', accessibilityLabel: 'Open Polkadot on Ledger' },
    'verify-address': { icon: 'ledger-verify', accessibilityLabel: 'Verify address on Ledger' },
    'validating-transaction': {
        icon: 'loading',
        accessibilityLabel: 'Validating signed transaction',
    },
    'approve-transaction': {
        icon: 'ledger-approve',
        accessibilityLabel: 'Approve transaction on Ledger',
    },
} satisfies Record<LedgerProgress, Omit<AccountBadgeDescriptor, 'label' | 'kind'>>;

/** The glyph a kind wears in icon form. */
const KIND_GLYPHS: Record<BadgeKind, IconName> = {
    ledger: 'ledger',
    multisig: 'multisig',
    proxy: 'proxy',
    pure: 'pure-proxy',
    watch: 'watch-only',
    dev: 'dev-accounts',
    vault: 'scan-qr',
};

/**
 * The badge an account should carry, or null when it should carry none.
 *
 * `connected` and `ledgerStatus` are a Ledger's state: passed only where that Ledger signs, and
 * only for the account the app is talking to.
 */
export function describeAccountBadge(
    wallet: Pick<StoredWallet, 'source' | 'ledger'> &
        Partial<Pick<StoredWallet, 'signer' | 'address'>>,
    connected: boolean,
    ledgerStatus?: LedgerProgress
): AccountBadgeDescriptor | null {
    if (wallet.source === 'viewonly') {
        // A multisig or a pure says what it is; a plain watched row, or one acted for through
        // a route, watches.
        const signer = wallet.address
            ? signerDescriptorOf({
                  source: wallet.source,
                  address: wallet.address,
                  signer: wallet.signer,
              })
            : null;
        if (signer?.kind === 'multisig') return { label: 'Multisig', kind: 'multisig' };
        if (signer?.kind === 'pure_proxy') return { label: 'Pure proxy', kind: 'pure' };
        return { label: 'Watch', kind: 'watch' };
    }
    // Its key is public: anyone can spend what it holds.
    if (wallet.source === 'dev') return { label: 'Dev', kind: 'dev' };
    if (wallet.source === 'ledger') {
        // The model of the device it last connected through, when that is known.
        const model = ledgerModelShortName(wallet.ledger?.deviceModelName);
        return {
            label: model ? `Ledger: ${model}` : 'Ledger',
            kind: 'ledger',
            ...(ledgerStatus
                ? ledgerStatuses[ledgerStatus]
                : connected
                  ? ledgerStatuses.ready
                  : {}),
        };
    }
    return null;
}

/** What a badge says aloud: its status where it shows one, else its words. */
export function badgeSpeech(badge: Pick<AccountBadgeDescriptor, 'label' | 'accessibilityLabel'>) {
    return badge.accessibilityLabel ?? badge.label;
}

function ledgerStatusOf(ledgerConnection?: LedgerConnectionState): LedgerProgress | undefined {
    return ledgerConnection?.status === 'ready'
        ? (ledgerConnection.operationProgress ?? 'ready')
        : ledgerConnection?.status;
}

/** How many proxies an account has, said where it has more than one. */
const proxyCountWords = (count: number) => `${count} proxies`;

/** The Proxy mark's words: the one type it delegates, or how many proxies it has. */
function proxyMarkLabel(mark: ProxyMark): { label: string; accessibilityLabel: string } {
    return mark.count === 1
        ? { label: `Proxy: ${mark.type}`, accessibilityLabel: `Proxy: ${mark.type}` }
        : { label: `Proxy: ${mark.count}`, accessibilityLabel: proxyCountWords(mark.count) };
}

export interface AccountBadgeProps {
    wallet: Pick<StoredWallet, 'source' | 'ledger'> &
        Partial<Pick<StoredWallet, 'signer' | 'address'>>;
    /** `icon` beside an address, in an account row's caption; words everywhere else. */
    form?: 'icon' | 'word';
    /** Where the account is the real of relations the chain holds. */
    proxyMark?: ProxyMark | null;
    /** A Ledger's state, passed only on a screen where that Ledger signs. */
    connected?: boolean;
    ledgerConnection?: LedgerConnectionState;
}

/** What an account's badges say aloud, in the order drawn, or null when it carries none. */
export function accountBadgeSpeech({
    wallet,
    form = 'word',
    proxyMark,
    connected = false,
    ledgerConnection,
}: AccountBadgeProps): string | null {
    const badge = describeAccountBadge(wallet, connected, ledgerStatusOf(ledgerConnection));
    // A pure's proxies are counted inside its own badge, never as a Proxy mark of their own —
    // and said only where they are drawn, beside its glyph.
    const pure = badge?.kind === 'pure';
    const words = [
        badge ? badgeSpeech(badge) : null,
        proxyMark && pure
            ? form === 'icon' && proxyMark.count > 1
                ? proxyCountWords(proxyMark.count)
                : null
            : proxyMark
              ? proxyMarkLabel(proxyMark).accessibilityLabel
              : null,
    ].filter(Boolean);
    return words.length > 0 ? words.join(', ') : null;
}

/**
 * The pill itself, for a label that is not derived from an account's source — the
 * "Insufficient balance" warning in the relay picker, say. One component, so every
 * badge in the app is drawn the same.
 */
interface BadgePillProps {
    label: string;
    tone?: 'neutral' | 'live' | 'warning';
    /** An account's kind: the pill wears that kind's colors, whatever the tone. */
    kind?: BadgeKind;
    /** Drawn in place of the words, which are still spoken. */
    glyph?: IconName;
    /** How many proxies, drawn right of the glyph where more than one (2026-10-30). */
    count?: number;
    icon?: BadgeStateIcon;
    accessibilityLabel?: string;
    /** Drawn only: what holds it (a row, a header) says its words itself. */
    decorative?: boolean;
}

export function BadgePill({
    label,
    tone = 'neutral',
    kind,
    glyph,
    count,
    icon,
    accessibilityLabel,
    decorative = false,
}: BadgePillProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const k = kindStyles(colors);
    const ink = kind
        ? colors.badge.kind[kind].text
        : tone === 'live'
          ? colors.badge.liveText
          : tone === 'warning'
            ? colors.badge.warningText
            : colors.badge.neutralText;
    // Inside a kind's pill a Ledger's state wears the status hue it names; elsewhere the ink.
    const stateTone =
        kind && icon === 'done' ? 'success' : kind && icon && icon !== 'loading' ? 'warning' : null;
    const fill = kind ? k.fill[kind] : tone === 'live' ? s.live : tone === 'warning' && s.warning;
    // On a screen's wash a see-through fill would take the wash's colour, and its ink would fall
    // short of 4.5:1 on a bright one: the pill is laid on the page's own colour there, its tint
    // over it — the same plate it is on the page, whatever the wash (2026-10-30).
    const onWash = useOnScreenWash();

    return (
        <View
            style={[s.badge, fill, onWash && s.washed]}
            {...(decorative
                ? {
                      accessible: false,
                      accessibilityElementsHidden: true,
                      importantForAccessibility: 'no-hide-descendants' as const,
                  }
                : {
                      accessible: true,
                      accessibilityLabel: badgeSpeech({ label, accessibilityLabel }),
                      accessibilityState: { busy: icon === 'loading' },
                  })}
        >
            {onWash && (
                <View
                    pointerEvents="none"
                    style={[
                        StyleSheet.absoluteFill,
                        s.tint,
                        { backgroundColor: StyleSheet.flatten([s.badge, fill])?.backgroundColor },
                    ]}
                />
            )}
            {icon && (
                <View
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                >
                    {icon === 'loading' ? (
                        <ArcSpinner size={iconSizes.inline} color={ink} />
                    ) : stateTone ? (
                        <Icon name={icon} role="inline" tone={stateTone} />
                    ) : (
                        <Icon name={icon} role="inline" color={ink} />
                    )}
                </View>
            )}
            {glyph ? (
                <View
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                >
                    <Icon name={glyph} role="inline" color={ink} />
                </View>
            ) : null}
            {glyph && count !== undefined && count > 1 ? (
                <Text style={[s.text, kind && k.ink[kind]]} {...chromeLabelProps}>
                    {count}
                </Text>
            ) : null}
            {glyph ? null : (
                <Text
                    style={[
                        s.text,
                        kind
                            ? k.ink[kind]
                            : tone === 'live'
                              ? s.liveText
                              : tone === 'warning' && s.warningText,
                    ]}
                    {...chromeLabelProps}
                >
                    {label}
                </Text>
            )}
        </View>
    );
}

BadgePill.spokenLabel = (props: BadgePillProps): string | null => badgeSpeech(props);

/** A kind and its Proxy mark side by side, as one badge. */
function BadgePair({ children }: { children: React.ReactNode }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return <View style={styles(colors, layout).pair}>{children}</View>;
}

export function AccountBadge({
    wallet,
    form = 'word',
    proxyMark,
    connected = false,
    ledgerConnection,
}: AccountBadgeProps) {
    const badge = describeAccountBadge(wallet, connected, ledgerStatusOf(ledgerConnection));
    const icons = form === 'icon';

    // A pure's proxies are counted inside its own badge, never as a Proxy mark of their own.
    const pure = badge?.kind === 'pure';
    const pureCount = pure && proxyMark && proxyMark.count > 1 ? proxyMark.count : undefined;
    const kindPill = badge && (
        <BadgePill
            {...badge}
            // Icons stand beside an address, where the row or header says them (`accountBadgeSpeech`).
            {...(icons ? { decorative: true } : {})}
            glyph={icons ? KIND_GLYPHS[badge.kind] : undefined}
            {...(icons && pureCount !== undefined
                ? {
                      count: pureCount,
                      accessibilityLabel: `${badgeSpeech(badge)}, ${proxyCountWords(pureCount)}`,
                  }
                : {})}
        />
    );
    const markPill = proxyMark && !pure && (
        <BadgePill
            {...proxyMarkLabel(proxyMark)}
            kind="proxy"
            {...(icons ? { decorative: true } : {})}
            glyph={icons ? KIND_GLYPHS.proxy : undefined}
            {...(icons ? { count: proxyMark.count } : {})}
        />
    );
    if (kindPill && markPill) {
        return (
            <BadgePair>
                {kindPill}
                {markPill}
            </BadgePair>
        );
    }
    return kindPill || markPill || null;
}

AccountBadge.spokenLabel = (props: AccountBadgeProps) => accountBadgeSpeech(props);
/** A row's caption draws it in icon form (`AccountListRow`). */
AccountBadge.takesForm = true;

/**
 * A kept definition's badge, by its kind (`keptBadgeOf`): it has no account on this phone for
 * `AccountBadge` to read, and is drawn by the same rule — icons beside an address, its words said.
 */
export function KeptBadge({
    label,
    kind,
    form = 'word',
}: {
    label: string;
    kind: BadgeKind;
    form?: 'icon' | 'word';
}) {
    const icons = form === 'icon';
    return (
        <BadgePill
            label={label}
            kind={kind}
            {...(icons ? { decorative: true } : {})}
            glyph={icons ? KIND_GLYPHS[kind] : undefined}
        />
    );
}

KeptBadge.spokenLabel = ({ label }: { label: string }) => label;
/** A row's caption draws it in icon form (`AccountListRow`). */
KeptBadge.takesForm = true;

const KINDS: readonly BadgeKind[] = [
    'ledger',
    'multisig',
    'proxy',
    'pure',
    'watch',
    'dev',
    'vault',
];

/** Each kind's fill and ink, built once per palette. */
const kindStyles = memoStyles((colors: ColorPalette) => ({
    fill: StyleSheet.create(
        Object.fromEntries(
            KINDS.map(kind => [kind, { backgroundColor: colors.badge.kind[kind].background }])
        ) as Record<BadgeKind, { backgroundColor: string }>
    ),
    ink: StyleSheet.create(
        Object.fromEntries(
            KINDS.map(kind => [kind, { color: colors.badge.kind[kind].text }])
        ) as Record<BadgeKind, { color: string }>
    ),
}));

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // A badge is a fill, never an outline — the app does not draw borders.
        // All four colors come from the theme's badge tokens: every surface that renders a
        // badge draws it identically, in both themes.
        badge: {
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xxs,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.badge.neutralBackground,
        },
        live: { backgroundColor: colors.badge.liveBackground },
        // The page's colour under the tint, on a screen's wash (`useOnScreenWash`).
        washed: { backgroundColor: colors.background.primary },
        tint: { borderRadius: layout.radius.pill },
        warning: { backgroundColor: colors.badge.warningBackground },
        text: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.medium,
            color: colors.badge.neutralText,
        },
        liveText: { color: colors.badge.liveText },
        warningText: { color: colors.badge.warningText },
        // Too narrow for both, the mark goes under the kind rather than squeezing the name.
        pair: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            flexShrink: 1,
            alignItems: 'center',
            gap: spacing.xs,
        },
    })
);
