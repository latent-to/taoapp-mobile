import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardOffsetFrame } from '@/src/components/ui/KeyboardOffsetFrame';
import { accountFormStyles } from '@/src/components/ui/account-form-styles';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { SeedWordGrid } from '@/src/components/ui/SeedWordGrid';
import { useScreenshotProtection } from '@/src/lib/screenshot-protection';
import { copySecretToClipboard, showSecretClipboardWarning } from '@/src/lib/secret-clipboard';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import { ChoiceField } from '@/src/components/ui/ChoiceField';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { AddressCard } from '@/src/components/ui/AddressCard';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useToast } from '@/src/contexts/ToastContext';
import { suggestAccountName } from '@/src/lib/account-name';
import { buildSeedQuiz, isSeedQuizPassed } from '@/src/lib/seed-quiz';
import {
    DEFAULT_WALLET_CRYPTO_TYPE,
    DEFAULT_MNEMONIC_WORD_COUNT,
    MNEMONIC_WORD_COUNTS,
    type WalletCryptoType,
    type WalletMnemonicWordCount,
} from '@/src/types/wallet';
import {
    alpha,
    ColorPalette,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

type Props = { navigation: StackNavigationProp<WalletSetupParamList, 'CreateIntro'> };

const CRYPTO_TYPES = [
    { value: 'sr25519' as WalletCryptoType, label: 'sr25519' },
    { value: 'ed25519' as WalletCryptoType, label: 'ed25519' },
];

const WORD_COUNTS = MNEMONIC_WORD_COUNTS.map(count => ({ value: count, label: String(count) }));

/**
 * Creating an account: everything on one screen, then a check that the phrase was written down.
 *
 * The phrase is not a reward for filling in a form — it is the account, so it is on screen from
 * the first moment, under the choices that shape it, and it changes in place when those choices
 * change. The warning about photos and screenshots is the `(!)` beside it, so the words
 * themselves are what the screen is about.
 */
type Stage = 'create' | 'verify';

export function CreateAccountScreen({ navigation }: Props) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // The freshly generated phrase is on screen through both stages.
    useScreenshotProtection();
    const { labelsOnDevice, generateWalletPreview, finalizeWalletCreation } = useWallet();
    const { showToast } = useToast();

    const [stage, setStage] = useState<Stage>('create');
    const [label, setLabel] = useState(() => suggestAccountName(labelsOnDevice));
    const [cryptoType, setCryptoType] = useState<WalletCryptoType>(DEFAULT_WALLET_CRYPTO_TYPE);
    const [wordCount, setWordCount] = useState<WalletMnemonicWordCount>(
        DEFAULT_MNEMONIC_WORD_COUNT
    );
    const [pending, setPending] = useState<{
        id: string;
        mnemonic: string;
        address: string;
    } | null>(null);
    const [answers, setAnswers] = useState<(string | null)[]>([null, null, null]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Only the newest derive may write its result; earlier ones are abandoned. */
    const deriveRequest = useRef(0);
    /** The current curve and length, readable between renders by both controls. */
    const selection = useRef({
        cryptoType: DEFAULT_WALLET_CRYPTO_TYPE,
        wordCount: DEFAULT_MNEMONIC_WORD_COUNT,
    });

    const words = pending ? pending.mnemonic.split(' ') : [];
    const quiz = useMemo(() => (pending ? buildSeedQuiz(pending.mnemonic) : []), [pending]);
    const passed = isSeedQuizPassed(quiz, answers);

    /**
     * `reuseMnemonic` is what separates the two reasons to run this. Changing the curve has to
     * keep the words the user is already looking at and move only the address; changing the
     * length, or asking for another phrase outright, has to draw new words.
     */
    const derive = useCallback(
        async (
            nextCryptoType: WalletCryptoType,
            nextWordCount: WalletMnemonicWordCount,
            reuseMnemonic?: string
        ) => {
            // Tapping curve or length again before the previous derive returns leaves two runs
            // in flight; only the newest may write, or the phrase and the address on screen can
            // end up from different requests.
            const request = ++deriveRequest.current;
            setBusy(true);
            setError(null);
            try {
                const result = await generateWalletPreview(
                    nextCryptoType,
                    nextWordCount,
                    reuseMnemonic
                );
                if (deriveRequest.current !== request) return;
                setPending({ id: result.id, mnemonic: result.mnemonic, address: result.address });
                setAnswers([null, null, null]);
            } catch (cause) {
                if (deriveRequest.current !== request) return;
                setError(cause instanceof Error ? cause.message : 'Could not create the account.');
            } finally {
                if (deriveRequest.current === request) setBusy(false);
            }
        },
        [generateWalletPreview]
    );

    // The phrase exists before the user asks for it — nothing on this screen can be decided
    // without seeing it.
    useEffect(() => {
        void derive(DEFAULT_WALLET_CRYPTO_TYPE, DEFAULT_MNEMONIC_WORD_COUNT);
    }, [derive]);

    // Each control derives from both selections, and the other one is read here, not from the
    // render that happened to be on screen — two quick taps would otherwise derive with the
    // value the previous render still held.
    const changeCryptoType = (next: WalletCryptoType) => {
        selection.current = { ...selection.current, cryptoType: next };
        setCryptoType(next);
        void derive(next, selection.current.wordCount, pending?.mnemonic);
    };

    const changeWordCount = (next: WalletMnemonicWordCount) => {
        selection.current = { ...selection.current, wordCount: next };
        setWordCount(next);
        void derive(selection.current.cryptoType, next);
    };

    const copySeed = () => {
        if (!pending) return;
        void copySecretToClipboard(pending.mnemonic).then(ok => {
            if (!ok) {
                showToast('Failed to copy', { type: 'error' });
                return;
            }
            // The same dialog the reveal screen shows: one secret,
            // one clipboard warning, wherever it was copied.
            showSecretClipboardWarning('phrase');
        });
    };

    const finalize = async () => {
        if (!pending || !passed || busy) return;
        setBusy(true);
        setError(null);
        try {
            await finalizeWalletCreation(pending.id, label.trim(), pending.mnemonic, cryptoType);
            navigation.navigate('WalletSuccess', {
                flow: 'create',
            });
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not save the account.');
        } finally {
            setBusy(false);
        }
    };

    const primary =
        stage === 'create'
            ? {
                  label: 'Confirm & add account',
                  disabled: busy || !pending,
                  onPress: () => setStage('verify'),
              }
            : { label: 'Finish', disabled: !passed || busy, onPress: () => void finalize() };

    return (
        <KeyboardOffsetFrame style={s.container}>
            <ScrollView
                style={s.flex}
                contentContainerStyle={s.content}
                keyboardShouldPersistTaps="handled"
            >
                <ScreenHeader
                    title={stage === 'create' ? 'New account' : 'Check the phrase'}
                    onBack={
                        stage === 'verify'
                            ? () => setStage('create')
                            : () => navigation.getParent()?.goBack()
                    }
                />
                {/* Apart from the title, so the column's gap starts under its first block. */}
                <View style={s.body}>
                    {stage === 'create' ? (
                        <>
                            <AddressCard address={pending?.address ?? null} loading={busy} />

                            <View style={s.field}>
                                <FieldLabel title="Account name" />
                                <AppTextInput
                                    style={s.input}
                                    value={label}
                                    onChangeText={setLabel}
                                    placeholder="Account name"
                                    placeholderTextColor={colors.text.tertiary}
                                    autoCapitalize="words"
                                    accessibilityLabel="Account name"
                                />
                            </View>

                            <ChoiceField
                                label="Key type"
                                help="key-type"
                                options={CRYPTO_TYPES}
                                value={cryptoType}
                                onChange={changeCryptoType}
                                disabled={busy}
                            />

                            <ChoiceField
                                label="Seed phrase length"
                                options={WORD_COUNTS}
                                value={wordCount}
                                onChange={changeWordCount}
                                disabled={busy}
                            />

                            <View style={s.field}>
                                <FieldLabel title="Seed phrase" help="seed-phrase" />
                                <SeedWordGrid words={words} testID="seed-phrase-words" />
                            </View>
                        </>
                    ) : (
                        quiz.map((question, questionIndex) => (
                            <View key={question.wordIndex} style={s.field}>
                                <FieldLabel title={`Word ${question.wordIndex + 1}`} />
                                <View style={s.options}>
                                    {question.options.map(option => {
                                        const chosen = answers[questionIndex] === option;
                                        return (
                                            <TouchableOpacity
                                                key={option}
                                                style={[s.option, chosen && s.optionChosen]}
                                                onPress={() =>
                                                    setAnswers(current =>
                                                        current.map((value, index) =>
                                                            index === questionIndex ? option : value
                                                        )
                                                    )
                                                }
                                                accessibilityRole="button"
                                                accessibilityLabel={option}
                                                accessibilityState={{ selected: chosen }}
                                            >
                                                <Text style={s.optionText}>{option}</Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            </View>
                        ))
                    )}

                    {error && (
                        <Text style={s.error} accessibilityRole="alert">
                            {error}
                        </Text>
                    )}
                </View>
            </ScrollView>

            <ScreenFooter framed>
                {stage === 'create' && (
                    <View style={s.secondaryRow}>
                        <TouchableOpacity
                            style={s.secondaryButton}
                            onPress={() => void derive(cryptoType, wordCount)}
                            disabled={busy}
                            accessibilityRole="button"
                            accessibilityLabel="Regenerate seed phrase"
                            accessibilityState={{ disabled: busy }}
                        >
                            <Icon name="regenerate" role="control" color={colors.text.primary} />
                            <Text style={s.secondaryButtonText}>Regenerate</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={s.secondaryButton}
                            disabled={!pending}
                            onPress={copySeed}
                            accessibilityRole="button"
                            accessibilityLabel="Copy seed phrase"
                            accessibilityState={{ disabled: !pending }}
                        >
                            <Icon name="copy" role="control" color={colors.text.primary} />
                            <Text style={s.secondaryButtonText}>Copy seed</Text>
                        </TouchableOpacity>
                    </View>
                )}

                <TouchableOpacity
                    style={[s.primaryButton, primary.disabled && s.disabled]}
                    disabled={primary.disabled}
                    onPress={primary.onPress}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: primary.disabled, busy }}
                    testID="create-account-primary"
                >
                    {busy ? (
                        <View style={s.busyRow}>
                            <ActivityIndicator size="small" color={colors.text.tertiary} />
                            <Text style={[s.primaryButtonText, s.disabledText]}>Working…</Text>
                        </View>
                    ) : (
                        <Text style={[s.primaryButtonText, primary.disabled && s.disabledText]}>
                            {primary.label}
                        </Text>
                    )}
                </TouchableOpacity>
            </ScreenFooter>
        </KeyboardOffsetFrame>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        ...accountFormStyles(colors, layout),
        container: { flex: 1 },
        content: { padding: layout.screenPadding },
        body: { gap: spacing.md },
        options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
        option: {
            minHeight: componentSizes.touchTarget,
            justifyContent: 'center',
            paddingHorizontal: spacing.base,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        optionChosen: { backgroundColor: colors.accent.primary + alpha.tint },
        optionText: {
            ...textStyles(colors).address,
            fontSize: typography.fontSize.base,
        },
        secondaryRow: { flexDirection: 'row', gap: spacing.sm },
        secondaryButton: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        secondaryButtonText: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
    })
);
