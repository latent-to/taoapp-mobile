/**
 * Shows an account's stored secret — the seed phrase, or the raw key it was
 * imported from — to the person who can pass a fresh system challenge.
 *
 * The gate lives inside the screen, not at its entry points: however this screen is
 * reached — the accounts list, a deep link, restored navigation state — it is born
 * locked and reads the secret only after the challenge passes. What kind of secret
 * it is (words or hex) is only known after that read, so the screen decides how to
 * render once it holds the value, never before.
 *
 * The secret leaves state the moment the app leaves the foreground: the OS is about
 * to snapshot the screen for the app switcher, and the snapshot must not hold the
 * phrase. Coming back means passing the challenge again. All of that judgement is
 * `reduceRevealPhase` — pure and unit-tested; this file only awaits and dispatches.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { SeedWordGrid } from '@/src/components/ui/SeedWordGrid';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useToast } from '@/src/contexts/ToastContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { readSecretForReveal } from '@/src/lib/in-app-wallet';
import { useScreenshotProtection } from '@/src/lib/screenshot-protection';
import { classifyAccountSecret, normalizeAccountSecret } from '@/src/lib/account-secret';
import { captureError } from '@/src/lib/sentry-utils';
import { copySecretToClipboard, showSecretClipboardWarning } from '@/src/lib/secret-clipboard';
import {
    initialRevealPhase,
    reduceRevealPhase,
    type RevealAppState,
    type RevealEvent,
} from '@/src/lib/reveal-secret-phase';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function RevealSecretScreen() {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const navigation = useNavigation();
    const route = useRoute<RouteProp<RootStackParamList, 'RevealSecret'>>();
    const { wallets } = useWallet();
    const { getCapability, requireFreshAuthentication } = useAppLock();
    const { showToast } = useToast();
    useScreenshotProtection();
    // The clipboard warning fires once per reveal; reading the secret again re-arms it.
    const clipboardWarned = useRef(false);

    // A restored navigation state or malformed link can arrive without params; that
    // is the same dead end as an account that no longer exists.
    const walletId = route.params?.walletId;
    const wallet = wallets.find(candidate => candidate.id === walletId);
    const [phase, setPhase] = useState(initialRevealPhase);
    const dispatch = useCallback((event: RevealEvent) => {
        setPhase(current => reduceRevealPhase(current, event));
    }, []);

    // Which door the gate shows is the reducer's call; this only reports what the
    // device said.
    useEffect(() => {
        let active = true;
        void getCapability().then(capability => {
            if (!active) return;
            dispatch({
                type: 'capability-checked',
                available: capability.available,
                reason: capability.available ? undefined : capability.reason,
            });
        });
        return () => {
            active = false;
        };
    }, [dispatch, getCapability]);

    // Every grant gets its own number; the reducer accepts a read's answer only
    // under the grant it was issued for. The secret string itself cannot be
    // zeroed in JS — refusing the stale dispatch is the strongest guarantee.
    const nextRead = useRef(0);

    // One listener feeds the reducer; wiping on resign and promoting a parked read
    // on return are both its rules, not this file's.
    useEffect(() => {
        const subscription = AppState.addEventListener('change', next => {
            if (next === 'active' || next === 'inactive' || next === 'background') {
                dispatch({ type: 'app-state', status: next as RevealAppState });
            }
        });
        return () => subscription.remove();
    }, [dispatch]);

    const readAndShow = useCallback(async () => {
        clipboardWarned.current = false;
        const read = ++nextRead.current;
        dispatch({ type: 'access-granted', read });
        if (!walletId) {
            dispatch({ type: 'read-missing', read });
            return;
        }
        try {
            const stored = await readSecretForReveal(walletId);
            const secret = stored === null ? '' : normalizeAccountSecret(stored);
            if (!secret) {
                dispatch({ type: 'read-missing', read });
                return;
            }
            // A read that lands while the Face ID overlay is still dismissing parks
            // as 'pending-reveal'; the app-state listener promotes or drops it.
            dispatch({
                type: 'read-succeeded',
                read,
                secret,
                isPhrase: classifyAccountSecret(secret) === 'mnemonic',
                appActive: AppState.currentState === 'active',
            });
        } catch (cause) {
            captureError(cause, 'wallet', 'reveal_secret_read');
            dispatch({ type: 'read-failed', read });
        }
    }, [dispatch, walletId]);

    const handleReveal = useCallback(async () => {
        const auth = await requireFreshAuthentication('Show seed phrase');
        if (!auth.ok) {
            dispatch({ type: 'challenge-failed', reason: auth.reason });
            return;
        }
        await readAndShow();
    }, [dispatch, requireFreshAuthentication, readAndShow]);

    const handleCopy = useCallback(
        async (secret: string, isPhrase: boolean) => {
            if (!(await copySecretToClipboard(secret))) {
                showToast('Failed to copy', { type: 'error' });
                return;
            }
            // The acknowledgement is the feedback: the phrase is now in the clipboard, and
            // the one thing worth saying is what to do about that. Once per reveal.
            if (clipboardWarned.current) return;
            clipboardWarned.current = true;
            showSecretClipboardWarning(isPhrase ? 'phrase' : 'key');
        },
        [showToast]
    );

    // The account can disappear under the screen (removed elsewhere); an empty shell
    // with a working back beats a crash on `wallet!`.
    if (!wallet) {
        return (
            <ScreenWrapper backgroundColor={colors.background.primary}>
                <ScreenHeader title="Show seed phrase" onBack={() => navigation.goBack()} />
            </ScreenWrapper>
        );
    }

    const title =
        phase.kind === 'revealed' && !phase.isPhrase ? 'Show secret key' : 'Show seed phrase';

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
                {/* One block with the title: the stack's gap starts under the account's name. */}
                <View>
                    <ScreenHeader title={title} onBack={() => navigation.goBack()} />
                    <Text style={s.account}>{wallet.label}</Text>
                </View>

                {phase.kind === 'gate' && (
                    <View style={s.section}>
                        <View style={s.promptRow}>
                            <Text style={s.prompt}>
                                Verify your identity to reveal the seed for this account.
                            </Text>
                            <HelpHint topic="reveal-seed-phrase" />
                        </View>
                        {phase.error && <Text style={s.error}>{phase.error}</Text>}
                        <AppButton label="Reveal" variant="accent" onPress={handleReveal} />
                    </View>
                )}

                {phase.kind === 'unprotected' && (
                    <View style={s.section}>
                        {/* No trailing hint: the notice already wears the warning
                            glyph its tone gives it, and a warning-toned HelpHint beside
                            it reads as the same icon printed twice. */}
                        <InlineNotice
                            tone="warning"
                            text="This device has no passcode. Anyone holding it can read this phrase — set a passcode in the system settings to protect it."
                        />
                        <AppButton label="Show anyway" variant="neutral" onPress={readAndShow} />
                    </View>
                )}

                {(phase.kind === 'reading' || phase.kind === 'pending-reveal') && (
                    <Text style={s.prompt}>Reading from secure storage…</Text>
                )}

                {phase.kind === 'revealed' && (
                    <View style={s.section}>
                        <InlineNotice
                            tone="error"
                            text={
                                phase.isPhrase
                                    ? 'Never share your seed phrase. Anyone with these words can steal your funds.'
                                    : 'Never share your secret key. Anyone with this key can steal your funds.'
                            }
                        />
                        {phase.isPhrase ? (
                            <SeedWordGrid
                                words={phase.secret.split(' ')}
                                testID="reveal-seed-words"
                            />
                        ) : (
                            /* Not selectable: the OS copy menu would write a plain
                               pasteboard entry, skipping the sensitive/local-only/
                               expiring path and the clear-clipboard warning. Copy
                               below is the one copying path. The accessibility tree
                               still reads the key to whoever passed the challenge —
                               that is the screen doing its job. */
                            <Text style={s.hexSecret} testID="reveal-secret-hex">
                                {phase.secret}
                            </Text>
                        )}
                        <Text style={s.keyType}>
                            Key type: {wallet.cryptoType === 'ed25519' ? 'ed25519' : 'sr25519'}
                        </Text>
                        {/* Copy is deliberately the quieter of the two: paper beats
                            the clipboard, so the emphasized way out is Done. */}
                        <AppButton
                            label="Copy"
                            variant="neutral"
                            icon="copy"
                            onPress={() => void handleCopy(phase.secret, phase.isPhrase)}
                        />
                        <AppButton
                            label="Done"
                            variant="accent"
                            onPress={() => navigation.goBack()}
                        />
                    </View>
                )}

                {phase.kind === 'missing' && (
                    <View style={s.section}>
                        <InlineNotice
                            tone="error"
                            text="The secret for this account is not on this device."
                        />
                        <AppButton
                            label="Done"
                            variant="neutral"
                            onPress={() => navigation.goBack()}
                        />
                    </View>
                )}
            </ScrollView>
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        content: {
            paddingBottom: spacing.xl,
            gap: spacing.md,
        },
        account: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
        section: {
            gap: spacing.md,
        },
        promptRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        prompt: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            flexShrink: 1,
        },
        error: {
            ...textStyles(colors).label,
            color: colors.status.error,
        },
        // The mono face keeps every glyph of the key unmistakable.
        hexSecret: {
            ...textStyles(colors).address,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
        },
        keyType: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.address,
            color: colors.text.tertiary,
        },
    })
);
