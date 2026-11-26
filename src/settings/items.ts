/**
 * The live behaviour behind the items of the Settings tree: what each switch and choice
 * reads and writes, and the state line each door shows. The tree names them; the rows
 * that draw them call them.
 */
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { fiatMeta } from '@/src/lib/fiat-currencies';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { allowDevicePasscodeStore, confirmTransactionsStore } from '@/src/lib/app-lock-preference';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useDefaultPage, type DefaultPage } from '@/src/hooks/useDefaultPage';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import type { AppLockActionResult } from '@/src/lib/app-lock';
import type { AppLockAuthenticationError } from '@/src/lib/app-lock-authentication';
import { askSavantBarStore, askSavantStyleStore, type AskSavantStyle } from '@/src/lib/ask-savant';
import { effectiveUsdMode } from '@/src/lib/currency-preference';
import { ledgerAutoConnectStore } from '@/src/lib/ledger-auto-connect';
import { usePreference } from '@/src/lib/preference-store';
import {
    accountPagesBackgroundStore,
    otherPagesBackgroundStore,
} from '@/src/lib/screen-background';
import {
    screenshotProtectionStore,
    useScreenshotProtectionPreference,
} from '@/src/lib/screenshot-protection';
import { decideScreenshotProtectionOff } from '@/src/lib/screenshot-protection-off';
import {
    getDappWalletState,
    subscribeDappWallet,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import {
    CLIPBOARD_AUTO_CLEAR_OPTIONS,
    clipboardAutoClearStore,
    useClipboardAutoClear,
} from '@/src/lib/secret-clipboard';
import { shouldRenderWatchSettings } from '@/src/lib/watch-sync-status';
import { Platform } from 'react-native';
import { useTheme } from '@/src/theme';
import type { ThemePreference } from '@/src/lib/theme-preference';
import type { ChoiceState, SwitchState } from './schema';
import { capitalized, useBiometricLabel } from '@/src/lib/biometric-label';
import { offers, unavailableOn } from '@/src/backendless/features';

// ── Wallet ────────────────────────────────────────────────────────────────────

/** How many sites are connected; what the page is for while none is. */
export function useConnectedSitesLine(): string {
    const { sessions } = useSyncExternalStore(subscribeDappWallet, getDappWalletState);
    if (sessions.length === 0) return 'No sites connected';
    return `${sessions.length} ${sessions.length === 1 ? 'site' : 'sites'} connected`;
}

/** Both halves from live stores: a change made behind the door is on it the moment the person is back. */
export function useSecurityLine(): string {
    const { state } = useAppLock();
    const biometrics = useBiometricLabel();
    const screenshotProtection = useScreenshotProtectionPreference();
    // While App Lock is still hydrating the door does not guess — a dash beats a lie.
    const lockLabel =
        state.status === 'enabled'
            ? state.biometricUnlock === 'on'
                ? `PIN + ${capitalized(biometrics)}`
                : 'PIN on'
            : state.status === 'disabled'
              ? 'App Lock off'
              : 'App Lock —';
    return `${lockLabel} · ${screenshotProtection ? 'Screenshots protected' : 'Screenshots allowed'}`;
}

/** The App Lock door's state line: what guards the app, at a glance. */
export function useAppLockLine(): string {
    const { state } = useAppLock();
    const biometrics = useBiometricLabel();
    if (state.status === 'disabled') return 'Off';
    if (state.status !== 'enabled') return '—';
    return state.biometricUnlock === 'on' ? `PIN · ${capitalized(biometrics)}` : 'PIN';
}

/** Whether the device offers strong (Class-3) biometrics — the only kind the token trusts. */
function useStrongBiometricCapability(): boolean {
    const { getCapability } = useAppLock();
    const [strong, setStrong] = useState(false);
    useEffect(() => {
        let active = true;
        void getCapability().then(capability => {
            if (!active) return;
            setStrong(capability.available && capability.enrolledLevel === 'biometric-strong');
        });
        return () => {
            active = false;
        };
    }, [getCapability]);
    return strong;
}

function showCapabilityError(reason: 'not-configured' | 'unavailable') {
    if (reason === 'not-configured') {
        Alert.alert(
            'Device security required',
            'Set up a device PIN, pattern, or passcode in system settings, then try again.'
        );
        return;
    }
    Alert.alert(
        'Device authentication unavailable',
        'Restore device authentication in system settings, then try again.'
    );
}

function showActionError(result: AppLockActionResult) {
    if (result.ok || result.reason === 'cancelled') return;

    switch (result.reason) {
        case 'lockout':
            Alert.alert(
                'Too many attempts',
                'PIN entry is paused. Try again later. Your App Lock setting was not changed.'
            );
            return;
        case 'exhausted':
            Alert.alert(
                'No attempts left',
                "Lock the app and use 'Forgot PIN?' on the lock screen to reset. Your App Lock setting was not changed."
            );
            return;
        case 'not-configured':
            showCapabilityError('not-configured');
            return;
        case 'unavailable':
            showCapabilityError('unavailable');
            return;
        case 'failed':
            Alert.alert(
                'Could not confirm it is you',
                'Try again. Your App Lock setting was not changed.'
            );
            return;
        case 'storage-error':
            Alert.alert(
                'Setting not saved',
                'TAOApp could not save the change. Your previous App Lock policy is still active.'
            );
            return;
        default:
            Alert.alert(
                'Setting not changed',
                'App Lock state changed before this request completed. Check the current setting and try again.'
            );
    }
}

function showScreenshotAuthError(reason: AppLockAuthenticationError) {
    if (reason === 'lockout') {
        Alert.alert(
            'Authentication locked',
            'Use your device passcode or try again later. Screenshot protection is still on.'
        );
        return;
    }
    if (reason === 'unavailable' || reason === 'not-configured') {
        Alert.alert(
            'Device authentication unavailable',
            'Your device could not confirm it is you right now. Screenshot protection is still on.'
        );
        return;
    }
    // A challenge that did not pass leaves the protection exactly as it was.
    Alert.alert('Could not confirm it is you', 'Try again. Screenshot protection is still on.');
}

export function useAppLockSwitch(): SwitchState {
    const { state, disable } = useAppLock();
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const [isChanging, setIsChanging] = useState(false);
    const enabled = state.status === 'enabled';
    const ready = state.status === 'disabled' || state.status === 'enabled';
    const waiting = !ready || isChanging;

    const onToggle = useCallback(async () => {
        if (waiting) return;
        if (!enabled) {
            // Turning it on means choosing a PIN: a screen, not a toggle. The
            // switch does not flip optimistically — `value` keeps following the
            // committed state, and abandoning the screen leaves it off.
            navigation.navigate('WalletPin', { mode: 'create' });
            return;
        }
        setIsChanging(true);
        try {
            // The controller runs the fresh Face-ID-then-PIN check itself.
            showActionError(await disable());
        } finally {
            setIsChanging(false);
        }
    }, [disable, enabled, navigation, waiting]);

    return {
        value: enabled,
        onToggle: () => void onToggle(),
        // Loading or mid-change is waiting, not unavailable: the row holds still in full
        // ink until it can answer. A lock that could not be read at all is unavailable,
        // and says so in its ink.
        busy: waiting,
        disabled: state.status === 'storage-error',
    };
}

/** Face ID on top of the PIN — the result-bound token, strong biometrics only. */
export function useBiometricUnlockSwitch(): SwitchState {
    const { state, setBiometricUnlock } = useAppLock();
    const biometrics = useBiometricLabel();
    const strongBiometric = useStrongBiometricCapability();
    const [isChanging, setIsChanging] = useState(false);
    const enabled = state.status === 'enabled' && state.biometricUnlock === 'on';

    const onToggle = useCallback(async () => {
        if (isChanging) return;
        setIsChanging(true);
        try {
            // Turning ON is consented at the system sheet — Android's on the
            // protected write itself, iOS's raised by the controller before
            // the enroll; a cancel simply leaves it off. Turning OFF only
            // strengthens (PIN stays) and stays free.
            const result = await setBiometricUnlock(!enabled);
            if (!result.ok && result.reason !== 'cancelled') showActionError(result);
        } finally {
            setIsChanging(false);
        }
    }, [enabled, isChanging, setBiometricUnlock]);

    return {
        value: enabled,
        onToggle: () => void onToggle(),
        busy: isChanging,
        title: `Unlock with ${biometrics}`,
        hidden: state.status !== 'enabled' || !strongBiometric,
    };
}

/**
 * Lets the system sheet fall back to the device passcode. A sub-setting of
 * Face ID unlock: without the biometric step there is no system sheet for the
 * passcode to appear on.
 */
export function useAllowDevicePasscodeSwitch(): SwitchState {
    const { state, requireFreshAuthentication } = useAppLock();
    const { showToast } = useToast();
    const [isChanging, setIsChanging] = useState(false);
    const value = usePreference(allowDevicePasscodeStore);

    const onToggle = useCallback(async () => {
        if (isChanging) return;
        setIsChanging(true);
        try {
            if (!value) {
                // Turning this ON weakens the lock to device-passcode
                // strength — exactly what a thief with the phone's passcode
                // wants. Only the owner may open that door.
                const auth = await requireFreshAuthentication('Allow device passcode');
                if (!auth.ok) return;
            }
            const ok = await allowDevicePasscodeStore.set(!value);
            if (!ok) showToast('Setting not saved', { type: 'error' });
        } finally {
            setIsChanging(false);
        }
    }, [isChanging, requireFreshAuthentication, showToast, value]);

    return {
        value,
        onToggle: () => void onToggle(),
        busy: isChanging,
        hidden: state.status !== 'enabled' || state.biometricUnlock !== 'on',
    };
}

/** Ask Face ID / PIN once more right before signing a transaction. */
export function useConfirmTransactionsSwitch(): SwitchState {
    const { state, requireFreshAuthentication } = useAppLock();
    const { showToast } = useToast();
    const [isChanging, setIsChanging] = useState(false);
    const value = usePreference(confirmTransactionsStore);

    const onToggle = useCallback(async () => {
        if (isChanging) return;
        setIsChanging(true);
        try {
            if (value) {
                // The toggle exists against the holder of an unlocked phone;
                // that same holder must not be able to switch it off free.
                const auth = await requireFreshAuthentication('Turn off transaction confirmation');
                if (!auth.ok) return;
            }
            const ok = await confirmTransactionsStore.set(!value);
            if (!ok) showToast('Setting not saved', { type: 'error' });
        } finally {
            setIsChanging(false);
        }
    }, [isChanging, requireFreshAuthentication, showToast, value]);

    return {
        value,
        onToggle: () => void onToggle(),
        busy: isChanging,
        hidden: state.status !== 'enabled',
    };
}

export function useScreenshotProtectionSwitch(): SwitchState {
    const { getCapability, requireFreshAuthentication } = useAppLock();
    const { showToast } = useToast();
    // Its own flag: sharing App Lock's would grey that row while this challenge is up.
    const [isChanging, setIsChanging] = useState(false);
    // One live store for the door, this switch and the protected screens; the store
    // itself guards the disk race and rolls back a failed write.
    const screenshotProtection = useScreenshotProtectionPreference();

    const setScreenshotProtection = useCallback(
        (next: boolean) => {
            void screenshotProtectionStore.set(next).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
        [showToast]
    );

    const onToggle = useCallback(async () => {
        if (isChanging) return;
        // Turning the protection ON is free; only dropping it costs a challenge.
        if (!screenshotProtection) {
            setScreenshotProtection(true);
            return;
        }
        setIsChanging(true);
        try {
            const decision = await decideScreenshotProtectionOff({
                getCapability,
                requireFreshAuthentication,
            });
            switch (decision.kind) {
                case 'confirm':
                    Alert.alert(
                        'Turn off screenshot protection?',
                        'Screens that show a seed phrase will appear in screenshots and screen recordings.',
                        [
                            { text: 'Cancel', style: 'cancel' },
                            {
                                text: 'Turn off',
                                style: 'destructive',
                                onPress: () => setScreenshotProtection(false),
                            },
                        ]
                    );
                    return;
                case 'turn-off':
                    setScreenshotProtection(false);
                    return;
                case 'keep':
                    return;
                case 'refuse':
                    showScreenshotAuthError(decision.reason);
                    return;
            }
        } finally {
            setIsChanging(false);
        }
    }, [
        getCapability,
        isChanging,
        requireFreshAuthentication,
        screenshotProtection,
        setScreenshotProtection,
    ]);

    return { value: screenshotProtection, onToggle: () => void onToggle(), busy: isChanging };
}

/**
 * Same store discipline as the screenshot switch: optimistic, rolled back and announced
 * when the disk refuses. iOS-only — Android has no pasteboard expiration to configure.
 */
export function useClipboardChoice(): ChoiceState {
    const autoClear = useClipboardAutoClear();
    const { showToast } = useToast();
    return {
        options: CLIPBOARD_AUTO_CLEAR_OPTIONS.map(option => ({
            value: String(option.value),
            label: option.label,
        })),
        value: String(autoClear),
        onChange: next => {
            const option = CLIPBOARD_AUTO_CLEAR_OPTIONS.find(
                candidate => String(candidate.value) === next
            );
            if (!option) return;
            void clipboardAutoClearStore.set(option.value).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

// ── App ───────────────────────────────────────────────────────────────────────

const THEME_NAMES: Record<ThemePreference, string> = {
    system: 'System',
    light: 'Light',
    dark: 'Dark',
};

export function useAppearanceLine(): string {
    const { themePreference } = useTheme();
    const { isUsdMode } = useUsdToggle();
    const { code } = useFiatCurrency();
    const { capabilities } = useNetwork();
    const { mode } = useAppMode();
    return [
        THEME_NAMES[themePreference],
        effectiveUsdMode(isUsdMode, offers(capabilities, 'usd')) ? code.toUpperCase() : 'TAO',
        mode === 'pro' ? 'Advanced on' : 'Advanced off',
    ].join(' · ');
}

/** The door's line: which fiat the app speaks when it speaks fiat at all. */
export function useFiatCurrencyLine(): string {
    const { meta } = useFiatCurrency();
    return `${meta.name} (${meta.code.toUpperCase()})`;
}

/** One currency of the picker page; choosing it is saved like every preference here. */
export function useFiatCurrencyOption(code: string) {
    const { code: selected, setCode } = useFiatCurrency();
    const { showToast } = useToast();
    return {
        selected: selected === code,
        onSelect: () => {
            if (code === selected) return;
            void setCode(code).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

export function useThemeChoice(): ChoiceState {
    const { themePreference, setThemePreference } = useTheme();
    return {
        options: (['system', 'light', 'dark'] as const).map(value => ({
            value,
            label: THEME_NAMES[value],
            testID: `theme-${value}`,
        })),
        value: themePreference,
        onChange: value => {
            void setThemePreference(value as ThemePreference).catch(() => {
                Alert.alert('Theme not saved', 'Your previous theme is still active.');
            });
        },
    };
}

/**
 * A unit is chosen, not switched on: TAO and USD side by side, so the alternative is
 * always in view. Where the network has no USD price it shows what is actually on
 * screen — TAO — holds still, and says why.
 */
export function useCurrencyChoice(): ChoiceState {
    const { capabilities, profile } = useNetwork();
    const { isUsdMode, setUsdMode } = useUsdToggle();
    const { code } = useFiatCurrency();
    const shownUsdMode = effectiveUsdMode(isUsdMode, offers(capabilities, 'usd'));
    return {
        options: [
            { value: 'tao', label: 'TAO', testID: 'currency-option-TAO' },
            {
                value: 'usd',
                label: code.toUpperCase(),
                accessibilityLabel: fiatMeta(code).name,
                testID: 'currency-option-USD',
            },
        ],
        value: shownUsdMode ? 'usd' : 'tao',
        onChange: unit => void setUsdMode(unit === 'usd'),
        disabled: !offers(capabilities, 'usd'),
        description: unavailableOn(capabilities, 'usd', profile.id) ?? undefined,
    };
}

export function useAdvancedLine(): string {
    return useAppMode().mode === 'pro' ? 'On' : 'Off';
}

/**
 * The one switch that decides how much of the machinery the app puts in reach. It writes
 * the same preference the app has always kept, so it is refused for the same reason a
 * mode change always was: a transaction in flight decided what it is doing under the
 * settings it started with. Off is not less — it is the app taking care of the choices.
 */
export function useAdvancedControlsSwitch(): SwitchState {
    const { mode, isChanging, setMode } = useAppMode();
    const advanced = mode === 'pro';
    return {
        value: advanced,
        busy: isChanging,
        description: advanced
            ? 'Every swap choice is yours to make.'
            : "We'll take care of the choices, with your safety in mind.",
        onToggle: () => {
            if (isChanging) return;
            void setMode(advanced ? 'lite' : 'pro').then(result => {
                if (result.ok) return;
                Alert.alert(
                    'Cannot change advanced controls',
                    result.reason === 'transaction-active'
                        ? 'Wait for the active transaction to finish and try again.'
                        : 'The preference could not be saved. Your current setting was not changed.'
                );
            });
        },
    };
}

/** A line of what Advanced changes, as it reads at the current level. */
export function useAdvancedEffect(advanced: string, simple: string): string {
    return useAppMode().mode === 'pro' ? advanced : simple;
}

export function useStartPageLine(): string {
    return useDefaultPage().defaultPage;
}

/** One page of the start-page list: chosen or not, and choosing it lands at once. */
export function useStartPageOption(page: DefaultPage) {
    const { defaultPage, setDefaultPage } = useDefaultPage();
    const { showToast } = useToast();
    return {
        selected: defaultPage === page,
        onSelect: () => {
            if (page === defaultPage) return;
            void setDefaultPage(page).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

export function useLedgerAutoConnectSwitch(): SwitchState {
    const enabled = usePreference(ledgerAutoConnectStore);
    const { showToast } = useToast();
    return {
        value: enabled,
        description: enabled
            ? 'Searches over Bluetooth; uses more battery.'
            : 'Connects when you select a Ledger account.',
        onToggle: () => {
            void ledgerAutoConnectStore.set(!enabled).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

/** Background, as its door reads it: which of its two switches are on. */
export function useBackgroundLine(): string {
    const accountPages = usePreference(accountPagesBackgroundStore);
    const otherPages = usePreference(otherPagesBackgroundStore);
    if (accountPages && otherPages) return 'All pages';
    if (accountPages) return 'Account pages';
    return otherPages ? 'Other pages' : 'Off';
}

/** Wallet, Swap and Send in the account's icon colour: off by default. */
export function useAccountPagesBackgroundSwitch(): SwitchState {
    const enabled = usePreference(accountPagesBackgroundStore);
    const { showToast } = useToast();
    return {
        value: enabled,
        description: 'Wallet, Swap and Send',
        onToggle: () => {
            void accountPagesBackgroundStore.set(!enabled).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

/** Every other page in the accent: off by default. */
export function useOtherPagesBackgroundSwitch(): SwitchState {
    const enabled = usePreference(otherPagesBackgroundStore);
    const { showToast } = useToast();
    return {
        value: enabled,
        description: 'Every other page',
        onToggle: () => {
            void otherPagesBackgroundStore.set(!enabled).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

/** Whether Savant waits above the tabs at all: on by default; off puts it away. */
export function useAskSavantSwitch(): SwitchState {
    const enabled = usePreference(askSavantBarStore);
    const { showToast } = useToast();
    return {
        value: enabled,
        onToggle: () => {
            void askSavantBarStore.set(!enabled).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

const SAVANT_STYLES: ReadonlyArray<{ value: AskSavantStyle; label: string }> = [
    { value: 'icon', label: 'Icon' },
    { value: 'field', label: 'Text field' },
];

/** The hub names only the presentation of the existing Savant button. */
export function useSavantLine(): string {
    const enabled = usePreference(askSavantBarStore);
    const style = usePreference(askSavantStyleStore);
    if (!enabled) return 'Button hidden';
    return `Button · ${SAVANT_STYLES.find(option => option.value === style)?.label ?? 'Icon'}`;
}

/** How Savant rests above the tabs — a question that only exists while it shows. */
export function useAskSavantStyleChoice(): ChoiceState {
    const enabled = usePreference(askSavantBarStore);
    const style = usePreference(askSavantStyleStore);
    const { showToast } = useToast();
    return {
        options: SAVANT_STYLES,
        value: style,
        hidden: !enabled,
        onChange: next => {
            void askSavantStyleStore.set(next as AskSavantStyle).then(ok => {
                if (!ok) showToast('Setting not saved', { type: 'error' });
            });
        },
    };
}

export function useNotificationsLine(): string {
    return shouldRenderWatchSettings(Platform.OS)
        ? 'Transaction results · Apple Watch'
        : 'Transaction results';
}
