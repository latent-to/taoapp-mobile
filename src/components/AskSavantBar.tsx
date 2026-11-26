import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { componentSizes, spacing, useTheme } from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { usePreference } from '@/src/lib/preference-store';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    askSavantPlaceholder,
    askSavantStyleStore,
    setPendingSavantVisit,
    type AskSavantScreen,
    type AskSavantSubnet,
} from '@/src/lib/ask-savant';
import { AskSavantField } from '@/src/components/savant/AskSavantField';
import { AskSavantSuggestions } from '@/src/components/savant/AskSavantSuggestions';
import {
    DockedFieldGap,
    DockedFieldScrim,
    DockedFieldSeam,
    dockedFieldStyles,
    useDockedKeyboardLift,
} from '@/src/components/DockedField';
import { DOCK_ROW_STEP } from '@/src/components/docked-row';
import { useSavantShown } from '@/src/components/savant/savant-dock-state';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { useActionModals } from '@/src/contexts/action-modals';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useSettingsContext } from '@/src/settings/SettingsPageSections';
import { openMoreTarget } from '@/src/more/open';
import type { MoreRow } from '@/src/more/tree';
import {
    isSavantCommandsHelp,
    resolveSavantCommand,
    type SavantCommand,
} from '@/src/lib/savant-commands';
import { useHelp } from '@/src/contexts/HelpContext';
import { tradeSides } from '@/src/lib/swap/sides';
import { savantCommandCatalog } from '@/src/components/savant/savant-command-catalog';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useToast } from '@/src/contexts/ToastContext';
import { fiatMeta } from '@/src/lib/fiat-currencies';
import { loadRootMetagraph, loadValidatorIdentities } from '@/src/lib/validators-data';
import { findValidatorByName, knownValidator } from '@/src/lib/validator-lists';
import { truncateAddress } from '@/src/lib/address-format';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { pageSides } from '@/src/theme/window-layout';

interface AskSavantBarProps {
    /** Which page it asks from: its placeholder and its ready questions. */
    screen: AskSavantScreen;
    /** The subnet the page is about, when it is about one (see `askSavantSuggestions`). */
    subnet?: AskSavantSubnet | null;
    /** The tab in view: leaving it puts the field away, as leaving a page did. */
    tab: string;
    /** The bar the row stands on, for its ride up to the keyboard. */
    tabBarHeight: number;
    /** The bar has stepped aside: the field is put away out of sight, its draft kept. */
    hidden?: boolean;
}

// Where the dock floats and the room a page leaves it are decided with whether it shows at all.
export {
    useSavantFootClearance,
    useSavantFootPadding,
} from '@/src/components/savant/savant-dock-state';

/**
 * The Ask Savant field docked above the tabs: type, send, and the question lands on
 * Savant's own page. Savant has no tab, so this row is the way in from every tab: the
 * tab bar carries it (`SavantDock`), and the page in view only says what it asks about.
 * It rests either open or folded to the Savant glyph — Settings decides
 * which, and whether it shows at all — and a tap on the glyph opens the field ready
 * to type. The field itself is the shared AskSavantField — the same control the chat
 * draws. The docking — the raised tab-bar seam, the ride up to the keyboard, the
 * tap-away scrim — is `DockedField`'s; this bar owns
 * the fold, the ready questions, and the hand-off of the question to the chat through
 * the mailbox.
 */
export function AskSavantBar({
    screen,
    subnet = null,
    tab,
    tabBarHeight,
    hidden = false,
}: AskSavantBarProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { generation } = useNetwork();
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const settingsContext = useSettingsContext();
    const { subnetScreenerData } = usePortfolio();
    const { openSwap } = useActionModals();
    const { code: fiatCode, setCode: setFiatCode } = useFiatCurrency();
    const { showToast, hideToast } = useToast();
    const { showHelp } = useHelp();
    /** The latest validator lookup: an earlier answer arriving late opens nothing. */
    const validatorAskRef = useRef(0);
    /**
     * Takes down the current lookup's sign of life: whatever supersedes the lookup — a new
     * submit, the commands panel, the bar unmounting — must not leave a "Finding…" timer to
     * fire, or its toast standing while the abandoned request drags on.
     */
    const lookupFeedbackRef = useRef<(() => void) | null>(null);
    useEffect(() => {
        return () => {
            lookupFeedbackRef.current?.();
        };
    }, []);
    // The shared stores render the same truth here and in Settings in the same frame —
    // flipping either setting reaches every mounted bar instantly. One decides whether
    // Savant shows at all; the other how it rests, open or folded to its glyph.
    const barVisible = useSavantShown();
    const alwaysOpen = usePreference(askSavantStyleStore) === 'field';
    /** Opened from the folded glyph; the field folds again when it is left empty. */
    const [expanded, setExpanded] = useState(false);
    /** Whether the field holds typed text — a half-written question is never folded away. */
    const hasDraftRef = useRef(false);

    const inputRef = useRef<TextInputInstance>(null);
    /** Measured, not assumed: the row grows past 44pt under large system text. */
    const [fieldHeight, setFieldHeight] = useState<number>(componentSizes.touchTarget);
    /**
     * The subnet as it was when the field opened. The screen's own reading moves with
     * prices and balances; the questions under a finger must not change while it is open.
     */
    const subnetRef = useRef(subnet);
    subnetRef.current = subnet;
    const [openSubnet, setOpenSubnet] = useState<AskSavantSubnet | null>(subnet);

    /**
     * Lifted, the field keeps a small gap above the keyboard instead of sitting on
     * it. Resting open, the row's own bottom padding already gives part of it.
     */
    const keyboardGap = spacing.sm - (alwaysOpen ? DOCK_ROW_STEP.below : 0);
    const docked = useDockedKeyboardLift(keyboardGap, tabBarHeight);
    const { isFieldFocused, liftStyle, settle } = docked;

    // Leaving the page it asks from — another tab, or a screen over the tabs — closes the
    // field. A tap on the content in the instant the glyph is still growing (before the
    // caret, so before the tap-away scrim) can take the page away; the caret due at the
    // end of the growth must not land on a page that is gone. Folding back cancels that
    // growth, and the caret with it. The row settles at once too: the field's own blur
    // arrives only after the keyboard has gone.
    const putAway = useCallback(() => {
        inputRef.current?.blur();
        settle();
        if (!hasDraftRef.current) setExpanded(false);
    }, [settle]);
    useEffect(() => navigation.addListener('blur', putAway), [navigation, putAway]);
    /** The tab the field is open on; an answer arriving after it is left opens nothing. */
    const tabRef = useRef(tab);
    useEffect(() => {
        if (tabRef.current === tab) return;
        tabRef.current = tab;
        putAway();
    }, [tab, putAway]);
    // Out of sight with the bar, the field lets the keyboard go; what it holds stays.
    useEffect(() => {
        if (hidden) putAway();
    }, [hidden, putAway]);

    if (!barVisible) return null;

    /** Puts the field away before the screen changes under it. */
    const leaveField = () => {
        // Settle before navigating: the screen may be hidden before the keyboard and the
        // blur report back, and must not come back mid-air or wearing the scrim.
        docked.settle();
        // A chip leaves any half-typed question in the field; only an empty one folds.
        if (!hasDraftRef.current) setExpanded(false);
    };

    /**
     * Goes where a typed command names, the way that place's own entry goes there; a setting
     * it names is changed as its Settings row changes it. What turns out not to be there
     * after all is asked of Savant, as typed.
     */
    const runCommand = (command: SavantCommand<MoreRow['target']>, typed: string) => {
        switch (command.kind) {
            case 'tab':
                // Merged, as a tap on the tab is: a trade started on Swap stays as it was.
                navigation.navigate('Main', { screen: command.tab, merge: true });
                return;
            case 'more':
                openMoreTarget(navigation, command.target);
                return;
            case 'settings':
                navigation.navigate('SettingsPage', { page: command.page });
                return;
            case 'screen':
                navigation.navigate(command.route);
                return;
            case 'subnet': {
                const subnetData = subnetScreenerData.find(
                    subnet => subnet.netuid === command.netuid
                );
                if (subnetData) {
                    navigation.navigate('SubnetDetail', {
                        subnetData,
                        initialTab: command.validators ? 'validators' : undefined,
                    });
                }
                return;
            }
            case 'trade':
                // The pair only: the amount is always the person's to type.
                openSwap(tradeSides(command.netuid, command.direction));
                return;
            case 'swap':
                openSwap({ source: command.source, dest: command.dest });
                return;
            case 'currency': {
                // Nothing on screen moves for a currency, so the change is said aloud.
                const meta = fiatMeta(command.code);
                const done = `Currency set to ${meta.name} (${meta.code.toUpperCase()})`;
                if (command.code === fiatCode) {
                    showToast(done);
                    return;
                }
                void setFiatCode(command.code).then(ok =>
                    ok ? showToast(done) : showToast('Setting not saved', { type: 'error' })
                );
                return;
            }
            case 'validator': {
                if ('hotkey' in command && !isValidSubstrateAddress(command.hotkey)) {
                    openSavant(typed);
                    return;
                }
                // TAOApp is known without the directory.
                const ours =
                    'hotkey' in command
                        ? knownValidator([], new Set(), command.hotkey)
                        : findValidatorByName([], command.name, new Set());
                if (ours) {
                    navigation.navigate('ValidatorDetail', ours);
                    return;
                }
                // The directory is read only now, when a name is asked for. Savant — and so
                // this bar — exists only where the backend serves it.
                const scope = captureNetworkCacheScope();
                const ask = ++validatorAskRef.current;
                const askedOn = tabRef.current;
                const current = () =>
                    isNetworkCacheScopeActive(scope) &&
                    ask === validatorAskRef.current &&
                    navigation.isFocused() &&
                    tabRef.current === askedOn;
                // A cached directory answers at once; one being fetched says what it is
                // doing. The toast comes down on every ending — found, asked of Savant,
                // or abandoned — since no verdict toast replaces it here.
                const label = 'hotkey' in command ? truncateAddress(command.hotkey) : command.name;
                let slowToast: number | null = null;
                const slowTimer = setTimeout(() => {
                    slowToast = showToast(`Finding ${label}…`, { type: 'info', loading: true });
                }, 250);
                let settled = false;
                const settle = () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(slowTimer);
                    if (slowToast !== null) hideToast(slowToast);
                    if (lookupFeedbackRef.current === settle) lookupFeedbackRef.current = null;
                };
                lookupFeedbackRef.current = settle;
                void Promise.all([loadValidatorIdentities(), loadRootMetagraph()])
                    .then(([identities, root]) => {
                        settle();
                        if (!current()) return;
                        const rootHotkeys = new Set(root.map(row => row.hotkey));
                        // An address opens only as a validator the app knows; any other —
                        // a wallet, a stranger — is Savant's to explain, not an empty page.
                        const found =
                            'hotkey' in command
                                ? knownValidator(identities, rootHotkeys, command.hotkey)
                                : findValidatorByName(identities, command.name, rootHotkeys);
                        if (found) navigation.navigate('ValidatorDetail', found);
                        else openSavant(typed);
                    })
                    .catch(() => {
                        settle();
                        if (current()) openSavant(typed);
                    });
                return;
            }
        }
    };

    /** Leaves for Savant's page — with a question to deliver, or to its opening screen. */
    const openSavant = (question?: string) => {
        leaveField();
        // The open field asks about the subnet it opened on; a question left in a field
        // that was put away is sent about the screen as it is now.
        setPendingSavantVisit(
            {
                query: question ?? null,
                origin: { screen, subnet: isFieldFocused ? openSubnet : subnetRef.current },
            },
            generation
        );
        navigation.navigate('SavantChat');
    };

    const handleSubmit = (question: string) => {
        // The field empties itself on send, so nothing is left to keep it open.
        hasDraftRef.current = false;
        // Whatever is sent now supersedes a validator still being looked up.
        validatorAskRef.current += 1;
        lookupFeedbackRef.current?.();
        // "/" asks for the list of commands, which is never a question for Savant.
        if (isSavantCommandsHelp(question)) {
            leaveField();
            showHelp('savant-commands');
            return;
        }
        // Typed text naming a place in the app goes there; anything else is a question.
        // Only typed text: a chip is always a question.
        const command = resolveSavantCommand(
            question,
            savantCommandCatalog(settingsContext, subnetScreenerData)
        );
        if (command) {
            leaveField();
            runCommand(command, question);
            return;
        }
        openSavant(question);
    };

    // A chip is pressed with the keyboard still up (the row keeps its taps), so the
    // field is put away here, as sending from the field does itself.
    const handleChip = (question?: string) => {
        inputRef.current?.blur();
        openSavant(question);
    };

    const s = dockedFieldStyles(colors, layout);
    // The dock's ground, scrim and seam run edge to edge; the field and the ready questions
    // stand in the column.
    const { columnInset } = useWindowLayout();
    const fieldColumn = pageSides(layout.screenPadding, columnInset);
    return (
        <Animated.View
            // Open or folded, the row floats: it takes no room from the pages, their content
            // runs on to the tabs behind it, and only the field — or the glyph's disc —
            // covers what is underneath. Touches on the clear sides go straight through.
            // Open over the keyboard it wears the page's ground, and the ground takes the
            // touch: a tap beside the field must not reach the content it hides.
            pointerEvents={isFieldFocused ? 'auto' : 'box-none'}
            style={[
                s.wrapper,
                s.floating,
                !alwaysOpen && s.foldedOnBar,
                // Open over the keyboard, the floating row takes the page's ground back:
                // chips and field read on it, not over the content running behind.
                isFieldFocused && s.floatingOpen,
                liftStyle,
            ]}
        >
            <DockedFieldScrim visible={isFieldFocused} onPress={() => inputRef.current?.blur()} />
            {!isFieldFocused && (
                <DockedFieldSeam
                    height={(alwaysOpen ? DOCK_ROW_STEP.below : 0) + fieldHeight / 2}
                />
            )}
            {isFieldFocused && <DockedFieldGap height={keyboardGap} />}
            {/* Ready questions and the way to Savant's own page, over the open field.
                In the row's own bounds, not hung above them — Android delivers no touch
                outside a parent. The row grows upward by them over the page: the dock is a
                layer over the pages, so nothing under it moves. */}
            {isFieldFocused && (
                <View style={fieldColumn}>
                    <AskSavantSuggestions
                        screen={screen}
                        subnet={openSubnet}
                        onAsk={handleChip}
                        onOpenSavant={() => handleChip()}
                        onShowCommands={() => {
                            // A validator still being looked up does not open under the panel.
                            validatorAskRef.current += 1;
                            lookupFeedbackRef.current?.();
                            // The panel opens over the screen, not under the keyboard.
                            inputRef.current?.blur();
                            showHelp('savant-commands');
                        }}
                    />
                </View>
            )}
            <View
                style={fieldColumn}
                onLayout={event => setFieldHeight(event.nativeEvent.layout.height)}
            >
                <AskSavantField
                    // A fresh field per resting style: one that stopped folding would
                    // otherwise keep the disc's last animated shape.
                    key={alwaysOpen ? 'field' : 'icon'}
                    placeholder={askSavantPlaceholder(screen)}
                    onSend={handleSubmit}
                    blurOnSend
                    inputRef={inputRef}
                    // Resting open is the setting; otherwise the field rests folded to
                    // its glyph and unfolds, caret and all, on a tap.
                    folded={alwaysOpen ? undefined : !expanded}
                    onUnfoldRequest={() => setExpanded(true)}
                    // Its close button only blurs: an empty field then folds back to
                    // its glyph on the way (onBlur below).
                    closeTestID="AskSavantCloseButton"
                    onValueChange={value => {
                        hasDraftRef.current = value.trim() !== '';
                    }}
                    onFocus={() => {
                        setOpenSubnet(subnetRef.current);
                        docked.onFocus();
                    }}
                    onBlur={() => {
                        docked.onBlur();
                        // Left without a question: back to the glyph. Left WITH one,
                        // the field stays open so the words are still there.
                        if (!hasDraftRef.current) setExpanded(false);
                    }}
                    // A field that leaves the screen on submit is not standard; say so.
                    accessibilityHint="Sends your question to Savant, or opens the screen you name"
                    testID="AskSavantInput"
                    sendTestID="AskSavantSendButton"
                />
            </View>
        </Animated.View>
    );
}
