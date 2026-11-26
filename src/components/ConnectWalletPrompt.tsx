import React, { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    StyleProp,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    ViewStyle,
} from 'react-native';
import { useActionModals } from '@/src/contexts/action-modals';
import { useToast } from '@/src/contexts/ToastContext';
import { ledgerActionOf } from '@/src/lib/ledger-action';
import { ledgerConnectionLabel, normalizeLedgerError } from '@/src/types/ledger';
import { useWallet } from '@/src/hooks/useWallet';
import {
    accountPromptLabel,
    resolveConnectWalletDestination,
} from '@/src/lib/connect-wallet-prompt';
import {
    ColorPalette,
    componentSizes,
    getModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface ConnectWalletPromptProps {
    containerStyle?: StyleProp<ViewStyle>;
    /**
     * Required when the prompt is rendered INSIDE a sheet: the host must close
     * itself and open the account sheet from its own onCloseComplete (one sheet
     * at a time). Screen-hosted prompts omit it and the sheet opens directly.
     */
    onRequestAccountSheet?: () => void;
    /**
     * Required inside a modal, for the same reason: a Ledger that has never connected here is
     * connected by the Connect Ledger flow, which the host opens once it has closed.
     */
    onRequestLedgerConnect?: (walletId: string) => void;
}

export function ConnectWalletPrompt({
    containerStyle,
    onRequestAccountSheet,
    onRequestLedgerConnect,
}: ConnectWalletPromptProps) {
    const { colors } = useTheme();
    const { openAccountSheet, openAddAccount, openConnectLedger } = useActionModals();
    const { wallets, activeWallet, isConnected, isConnecting, ledgerConnection, reconnect } =
        useWallet();
    const { showToast } = useToast();
    const currentWallet = useRef(activeWallet);
    currentWallet.current = activeWallet;
    useEffect(
        () => () => {
            currentWallet.current = null;
        },
        []
    );
    const pending = useRef<{ walletId: string } | null>(null);
    const [pendingWalletId, setPendingWalletId] = useState<string | null>(null);
    const ledger = activeWallet?.source === 'ledger';
    const busy =
        ledger &&
        (isConnecting ||
            pendingWalletId === activeWallet.id ||
            !!ledgerConnection?.operationProgress);
    const label = ledger
        ? busy
            ? ((isConnecting && ledgerConnection && ledgerConnection.status !== 'disconnected'
                  ? ledgerConnectionLabel(ledgerConnection)
                  : undefined) ?? 'Connecting Ledger…')
            : 'Connect Ledger'
        : accountPromptLabel(wallets.length);
    const s = styles(colors, getModeLayout());

    const handlePress = async () => {
        // By the one Ledger rule (`ledgerActionOf`); the prompt runs it its own way.
        if (
            ledger &&
            ledgerActionOf(activeWallet, { active: true, connected: isConnected }) === 'connect'
        ) {
            // No device to reach yet (a Ledger restored from a backup): the Connect Ledger flow
            // finds it, checks the account's key on it and records it for every later connect.
            if (busy) return;
            if (onRequestLedgerConnect) onRequestLedgerConnect(activeWallet.id);
            else openConnectLedger(activeWallet.id);
            return;
        }
        if (ledger) {
            if (busy || pending.current?.walletId === activeWallet.id) return;
            const walletId = activeWallet.id;
            const attempt = { walletId };
            pending.current = attempt;
            setPendingWalletId(walletId);
            try {
                await reconnect();
            } catch (cause) {
                const error = normalizeLedgerError(cause);
                if (currentWallet.current?.id === walletId && error.code !== 'cancelled')
                    showToast(error.message, { type: 'error' });
            } finally {
                if (pending.current === attempt) {
                    pending.current = null;
                    if (currentWallet.current) setPendingWalletId(null);
                }
            }
            return;
        }
        if (onRequestAccountSheet) {
            onRequestAccountSheet();
            return;
        }
        if (resolveConnectWalletDestination(wallets.length) === 'add') openAddAccount();
        else openAccountSheet();
    };

    return (
        <View style={containerStyle}>
            <TouchableOpacity
                style={[s.button, ledger && s.ledgerButton]}
                onPress={() => void handlePress()}
                disabled={busy}
                accessibilityState={{ disabled: busy, busy }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityLiveRegion="polite"
                testID="connect-wallet-prompt"
            >
                {ledger &&
                    (busy ? (
                        <ActivityIndicator size="small" color={colors.ledger.on} />
                    ) : (
                        <Icon name="ledger" role="control" color={colors.ledger.on} />
                    ))}
                <Text style={[s.text, ledger && s.ledgerText]}>{label}</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        button: {
            width: '100%',
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.md,
            backgroundColor: colors.accent.primary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.accent.primary,
            flexDirection: 'row',
            gap: spacing.sm,
            alignItems: 'center',
            justifyContent: 'center',
        },
        ledgerButton: {
            backgroundColor: colors.ledger.primary,
            borderColor: colors.ledger.primary,
        },
        ledgerText: { color: colors.ledger.on },
        text: {
            ...textStyles(colors).bodyLarge,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.background.primary,
        },
    })
);
