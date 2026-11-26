import { ReviewMovedError, ledgerProgressLabel } from '@/src/types/ledger';
import { useDirectSigning } from '@/src/hooks/useDirectSigning';
import { assertAccountFree } from '@/src/lib/routed-signing';
import { AccountSettlingError, CHECKING_ON_CHAIN } from '@/src/lib/pending-transactions';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { ownKeyRefusal } from '@/src/lib/signer-descriptor';
import { WATCH_ONLY_WORD } from '@/src/lib/signing-slider';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import type { SliderLine } from '@/src/lib/signing-slider';
import { identitySliderIssue } from '@/src/lib/identity-edit';
import { attemptLine, UNCONFIRMED_WORD, unconfirmedSentence } from '@/src/lib/transaction-copy';
import { truncateAddress } from '@/src/lib/address-format';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
/**
 * The identity editor: one form for a subnet's identity and for
 * the coldkey's own, differing only in their fields. The `additional` payload is
 * carried back byte-for-byte — the web About page owns it, this screen never does.
 * Coldkey eligibility is checked live; subnet writes remain enforced by the chain.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AccessibilityInfo,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type ScrollViewInstance,
    type ViewInstance,
    type TextInputInstance,
} from 'react-native';
import { Image } from 'expo-image';
import {
    useFocusEffect,
    useNavigation,
    useRoute,
    type NavigationProp,
    type RouteProp,
} from '@react-navigation/native';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { Divider } from '@/src/components/ui/Divider';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { useActionModals } from '@/src/contexts/action-modals';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { DetailsRow } from '@/src/components/swap/DetailsGroup';
import { SUBNET_LOGO_DIMENSIONS } from '@/src/components/SubnetLogo';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import { feeBreakdownValue, resolveFeeBreakdownState } from '@/src/lib/fee-breakdown';
import type { TransactionMethod } from '@/src/types/wallet';
import { useWallet } from '@/src/hooks/useWallet';
import {
    buildSetIdentityMethod,
    buildSetSubnetIdentityMethod,
    COLDKEY_IDENTITY_LIMITS,
    EMPTY_COLDKEY_IDENTITY,
    EMPTY_SUBNET_IDENTITY,
    firstOversizedField,
    identityTextsEqual,
    rebaseIdentityEdits,
    SUBNET_IDENTITY_LIMITS,
    utf8ByteLength,
} from '@/src/lib/subnet-admin';
import {
    GITHUB_PREFIX,
    githubTail,
    githubValueFromInput,
    identityFormatIssue,
    normalizeIdentityValue,
    type IdentityFieldFormat,
} from '@/src/lib/identity-format';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useModeLayout } from '@/src/hooks/useModeLayout';

/** One editable line of either identity: its key on chain, its label on screen. */
interface FieldSpec {
    key: string;
    label: string;
    limit: number;
    /** An example of the value, as a placeholder — never a dash pretending to be one. */
    placeholder?: string;
    multiline?: boolean;
    /** The shape the value must have once edited; images are also drawn before signing. */
    format?: IdentityFieldFormat;
}

const SUBNET_FIELDS: FieldSpec[] = [
    { key: 'subnetName', label: 'Subnet name', limit: SUBNET_IDENTITY_LIMITS.subnetName },
    {
        key: 'githubRepo',
        label: 'GitHub repository',
        limit: SUBNET_IDENTITY_LIMITS.githubRepo,
        placeholder: 'owner/repo',
        format: 'github',
    },
    {
        key: 'subnetContact',
        label: 'Contact',
        limit: SUBNET_IDENTITY_LIMITS.subnetContact,
        placeholder: 'name@example.com',
        format: 'contact',
    },
    {
        key: 'subnetUrl',
        label: 'Website',
        limit: SUBNET_IDENTITY_LIMITS.subnetUrl,
        placeholder: 'https://…',
        format: 'url',
    },
    {
        key: 'discord',
        label: 'Discord link',
        limit: SUBNET_IDENTITY_LIMITS.discord,
        placeholder: 'https://discord.gg/…',
        format: 'discordLink',
    },
    {
        key: 'description',
        label: 'Description',
        limit: SUBNET_IDENTITY_LIMITS.description,
        multiline: true,
    },
    {
        key: 'logoUrl',
        label: 'Logo URL',
        limit: SUBNET_IDENTITY_LIMITS.logoUrl,
        placeholder: 'https://…/logo.png',
        format: 'image',
    },
];

const COLDKEY_FIELDS: FieldSpec[] = [
    { key: 'name', label: 'Name', limit: COLDKEY_IDENTITY_LIMITS.name },
    {
        key: 'url',
        label: 'Website',
        limit: COLDKEY_IDENTITY_LIMITS.url,
        placeholder: 'https://…',
        format: 'url',
    },
    {
        key: 'githubRepo',
        label: 'GitHub repository',
        limit: COLDKEY_IDENTITY_LIMITS.githubRepo,
        placeholder: 'owner/repo',
        format: 'github',
    },
    {
        key: 'image',
        label: 'Image URL',
        limit: COLDKEY_IDENTITY_LIMITS.image,
        placeholder: 'https://…/image.png',
        format: 'image',
    },
    {
        key: 'discord',
        label: 'Discord',
        limit: COLDKEY_IDENTITY_LIMITS.discord,
        placeholder: 'https://discord.gg/…',
    },
    {
        key: 'description',
        label: 'Description',
        limit: COLDKEY_IDENTITY_LIMITS.description,
        multiline: true,
    },
];

type Phase = 'idle' | 'signing' | 'submitting' | 'confirming';

/** One read of an identity, stamped with whose it is. */
interface LoadedIdentity {
    owner: string;
    texts: Record<string, string>;
    /** The About-page payload, byte-for-byte; never edited here. */
    additionalHex: string;
}

/** The device's own check found the account cannot set an identity (any more). */
class IneligibleIdentityError extends Error {
    constructor() {
        super('Only an account that owns a registered hotkey can set its identity.');
        this.name = 'IneligibleIdentityError';
    }
}

/** Why the slider waits: its one-line word, and the sentence the notice above it says. */
/** What the last attempt said (`attemptLine`); one whose outcome is not known stands only for
 * the fields it was signed with. */
type Obstacle = SliderLine & { readonly fields?: string };

export function IdentityEditScreen() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const route = useRoute<RouteProp<RootStackParamList, 'IdentityEdit'>>();
    const params = route.params;
    const isSubnet = params.target === 'subnet';
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { openAccountSheet } = useActionModals();
    const { address, activeWallet } = useWallet();
    const { signDirect, cancelLedger, ledgerProgress } = useDirectSigning();
    const signingProfile = getTransactionSigningProfile(activeWallet);
    useEffect(() => navigation.addListener('blur', cancelLedger), [navigation, cancelLedger]);
    const { generation } = useNetwork();
    const {
        getSubnetIdentity,
        getColdkeyIdentity,
        canSetColdkeyIdentity,
        estimateFeeRao,
        isConnected,
        getAccountNonce,
        getBlockNumber,
    } = useSubtensor();

    const specs = isSubnet ? SUBNET_FIELDS : COLDKEY_FIELDS;
    // Whose identity this form edits: the subnet, or the account it was read for. A
    // snapshot that belongs to anyone else is not shown and cannot be signed — so a
    // switched account never publishes the previous one's fields or About payload.
    const ownerKey = isSubnet
        ? `${generation}:subnet:${params.netuid}`
        : address === null
          ? null
          : `${generation}:${address}`;
    const signingScope = JSON.stringify([ownerKey, address, activeWallet?.id]);
    const signingScopeRef = useRef(signingScope);
    signingScopeRef.current = signingScope;
    const [eligibility, setEligibility] = useState<{
        scope: string;
        status: 'eligible' | 'ineligible' | 'failed';
    } | null>(null);
    const [eligibilityRetry, setEligibilityRetry] = useState(0);
    const eligibilityStatus = eligibility?.scope === signingScope ? eligibility.status : 'checking';
    useFocusEffect(
        useCallback(() => {
            if (isSubnet || address === null) return;
            let active = true;
            setEligibility(null);
            canSetColdkeyIdentity(address)
                .then(eligible => {
                    if (active)
                        setEligibility({
                            scope: signingScope,
                            status: eligible ? 'eligible' : 'ineligible',
                        });
                })
                .catch(() => {
                    if (active) setEligibility({ scope: signingScope, status: 'failed' });
                });
            return () => {
                active = false;
            };
        }, [isSubnet, address, signingScope, canSetColdkeyIdentity, eligibilityRetry])
    );
    const retryEligibility = () => {
        setEligibility(null);
        setSubmitError(null);
        setEligibilityRetry(token => token + 1);
    };
    const [form, setForm] = useState<LoadedIdentity | null>(null);
    const current = form !== null && form.owner === ownerKey ? form : null;
    const loaded = current?.texts ?? null;
    const [fields, setFields] = useState<Record<string, string>>({});
    const [loadFailed, setLoadFailed] = useState(false);
    const [reloadToken, setReloadToken] = useState(0);
    const [phase, setPhase] = useState<Phase>('idle');
    // What the last update said: the slider's word, and the sentence above it.
    const [submitError, setSubmitError] = useState<Obstacle | null>(null);
    // A signature can outlive the screen: whatever it finds on its return, it only
    // navigates for a screen that is still here and still on top.
    const mountedRef = useRef(true);
    useEffect(
        () => () => {
            mountedRef.current = false;
        },
        []
    );

    // A subnet's identity does not depend on the selected account: only the coldkey
    // form follows the address, so switching accounts never wipes a subnet edit.
    const netuid = isSubnet ? params.netuid : null;
    const coldkey = isSubnet ? null : address;
    const readIdentity = useCallback(async (): Promise<{
        texts: Record<string, string>;
        additionalHex: string;
    }> => {
        const identity =
            netuid !== null
                ? ((await getSubnetIdentity(netuid)) ?? EMPTY_SUBNET_IDENTITY)
                : ((await getColdkeyIdentity(coldkey as string)) ?? EMPTY_COLDKEY_IDENTITY);
        const { additionalHex, ...texts } = identity as unknown as Record<string, string> & {
            additionalHex: string;
        };
        return { texts, additionalHex };
    }, [netuid, coldkey, getSubnetIdentity, getColdkeyIdentity]);

    // The field being typed in stays wholly in view, above the slider the keyboard lifts,
    // however tall it grows. No guessing: the scroll's own bottom is that edge (the keyboard
    // shrinks it), the focused field is measured in the same window coordinates, and the
    // scroll is nudged by exactly the overlap — on focus, when the scroll shrinks, and on
    // every growth.
    const scrollRef = useRef<ScrollViewInstance>(null);
    const fieldRefs = useRef<Record<string, ViewInstance | null>>({});
    const inputRefs = useRef<Record<string, TextInputInstance | null>>({});
    const focusedFieldKey = useRef<string | null>(null);
    const scrollOffsetRef = useRef(0);
    // From the layout, not a measure: a measure taken while the keyboard animates the scroll
    // reads a frame on its way.
    const scrollHeightRef = useRef(0);
    const keepFieldInView = useCallback(() => {
        // After the growth or the shrink has landed in layout, not before.
        requestAnimationFrame(() => {
            const key = focusedFieldKey.current;
            const field = key === null ? null : fieldRefs.current[key];
            const scroll = scrollRef.current;
            const frame = scroll?.getNativeScrollRef();
            if (field == null || scroll == null || frame == null) return;
            frame.measureInWindow((_scrollX, scrollTop) => {
                field.measureInWindow((_x, y, _width, height) => {
                    const overlap = y + height + spacing.lg - (scrollTop + scrollHeightRef.current);
                    if (overlap > 0) {
                        scroll.scrollTo({ y: scrollOffsetRef.current + overlap, animated: false });
                    }
                });
            });
        });
    }, []);

    useEffect(() => {
        // The coldkey form is the account's own; with no account there is nothing to read,
        // and the screen says so instead of failing.
        if (ownerKey === null) return;
        let active = true;
        setLoadFailed(false);
        setSubmitError(null);
        readIdentity()
            .then(({ texts, additionalHex }) => {
                if (!active) return;
                setForm({ owner: ownerKey, texts, additionalHex });
                setFields(texts);
            })
            .catch(() => {
                if (active) setLoadFailed(true);
            });
        return () => {
            active = false;
        };
    }, [ownerKey, readIdentity, reloadToken]);

    const dirty = useMemo(
        () => loaded !== null && specs.some(spec => fields[spec.key] !== loaded[spec.key]),
        [fields, loaded, specs]
    );
    const oversized = useMemo(
        () =>
            firstOversizedField(
                Object.fromEntries(specs.map(spec => [spec.key, fields[spec.key] ?? ''])),
                Object.fromEntries(specs.map(spec => [spec.key, spec.limit]))
            ),
        [fields, specs]
    );
    // Only an edited field is judged: a value already on chain, however it looks,
    // never stops the owner from fixing something else.
    const edited = (spec: FieldSpec) =>
        loaded !== null && (fields[spec.key] ?? '') !== (loaded[spec.key] ?? '');
    const formatIssueOf = (spec: FieldSpec) =>
        spec.format && edited(spec)
            ? identityFormatIssue(spec.format, fields[spec.key] ?? '')
            : null;
    const formatField = specs.find(spec => formatIssueOf(spec) !== null);
    const formatError = formatField ? `${formatField.label}: ${formatIssueOf(formatField)}` : null;

    // An image is drawn by the same renderer the app shows it with; a new one that does
    // not draw is not signed.
    const [imageResults, setImageResults] = useState<Record<string, 'loaded' | 'failed'>>({});
    const [imageAttempt, setImageAttempt] = useState(0);
    const reportImage = useCallback((url: string, result: 'loaded' | 'failed') => {
        setImageResults(current =>
            current[url] === result ? current : { ...current, [url]: result }
        );
    }, []);
    const retryImage = (url: string) => {
        setImageResults(current => {
            const { [url]: _dropped, ...rest } = current;
            return rest;
        });
        setImageAttempt(attempt => attempt + 1);
    };
    const imageUrlOf = (spec: FieldSpec) => {
        if (spec.format !== 'image') return null;
        const value = (fields[spec.key] ?? '').trim();
        return value !== '' && identityFormatIssue('image', value) === null ? value : null;
    };
    const imageField = specs.find(spec => {
        const url = imageUrlOf(spec);
        return url !== null && edited(spec) && imageResults[url] !== 'loaded';
    });
    const imagePreviewOf = (spec: FieldSpec): ImagePreview | undefined => {
        const url = imageUrlOf(spec);
        return url === null
            ? undefined
            : {
                  url,
                  attempt: imageAttempt,
                  status: imageResults[url] ?? 'checking',
                  onResult: reportImage,
                  onRetry: () => retryImage(url),
              };
    };
    const imageFailed =
        imageField !== undefined && imageResults[imageUrlOf(imageField) ?? ''] === 'failed';
    const imageIssue = imageField
        ? imageFailed
            ? `${imageField.label}: image did not load`
            : `${imageField.label}: loading image…`
        : null;

    const watchOnly = activeWallet?.source === 'viewonly';
    const busy = phase !== 'idle';
    // Everything the slider waits on except a save already under way.
    const signable =
        dirty &&
        oversized === null &&
        formatError === null &&
        imageIssue === null &&
        !watchOnly &&
        address !== null &&
        (isSubnet || eligibilityStatus === 'eligible');
    const canSave = signable && !busy;

    // The one call this form signs. The fee is priced on it and `save` signs it, so the
    // figure on screen is the cost of exactly what is signed.
    const buildMethod = (
        texts: Record<string, string>,
        additionalHex: string
    ): TransactionMethod =>
        isSubnet
            ? buildSetSubnetIdentityMethod(
                  params.netuid,
                  {
                      subnetName: texts.subnetName ?? '',
                      githubRepo: texts.githubRepo ?? '',
                      subnetContact: texts.subnetContact ?? '',
                      subnetUrl: texts.subnetUrl ?? '',
                      discord: texts.discord ?? '',
                      description: texts.description ?? '',
                      logoUrl: texts.logoUrl ?? '',
                  },
                  additionalHex
              )
            : buildSetIdentityMethod(
                  {
                      name: texts.name ?? '',
                      url: texts.url ?? '',
                      githubRepo: texts.githubRepo ?? '',
                      image: texts.image ?? '',
                      discord: texts.discord ?? '',
                      description: texts.description ?? '',
                  },
                  additionalHex
              );
    // Priced from the moment the form is read, for whoever is selected: the fee is the call's
    // own, not a verdict on whether it may be signed. A call the chain would refuse for its
    // text (too long, malformed) has no fee to show.
    const priceable =
        current !== null && address !== null && oversized === null && formatError === null;
    const feeMethod = priceable ? buildMethod(fields, current.additionalHex) : null;
    const feeMethodKey = feeMethod === null ? null : JSON.stringify(feeMethod);
    // Priced once typing settles, not on every keystroke: until then the row waits.
    const [feeBasis, setFeeBasis] = useState<{ key: string; method: TransactionMethod } | null>(
        null
    );
    useEffect(() => {
        if (feeMethod === null || feeMethodKey === null) return;
        const timer = setTimeout(
            () => setFeeBasis({ key: feeMethodKey, method: feeMethod }),
            FEE_ESTIMATE_DEBOUNCE_MS
        );
        return () => clearTimeout(timer);
        // The key carries the method; the object itself is rebuilt every render.
    }, [feeMethodKey]);
    const feeSettled = feeBasis !== null && feeBasis.key === feeMethodKey;
    const fee = useKeyedEstimate<bigint>({
        key:
            feeSettled && address !== null
                ? JSON.stringify([generation, address, signingProfile, feeBasis.key])
                : '',
        enabled: feeSettled && address !== null,
        label: 'IdentityEdit fee',
        connected: isConnected,
        estimate: () => estimateFeeRao(address as string, feeBasis!.method, signingProfile),
    });
    const feeRao = feeSettled && fee.isCurrent ? fee.value : null;
    const feeState = resolveFeeBreakdownState({
        applicable: priceable,
        loading: !feeSettled || fee.loading || !fee.isCurrent,
        totalRao: feeRao,
    });
    // One save at a time: `phase` only disables the control after a redraw,
    // and a second confirmation inside that frame would build, sign and submit
    // a second copy — paid for twice, or rejected on the shared nonce.
    const savingRef = useRef(false);
    // The last change on chain the page read again for, silently; the same one met on the next
    // slide is said, so a change that keeps coming back is never a silent loop.
    const lastReread = useRef<string | null>(null);
    useEffect(() => {
        // Another account or identity: a run of re-reads on the last one says nothing of this.
        lastReread.current = null;
    }, [signingScope]);
    const readAgain = (move: string) => {
        if (lastReread.current === move) {
            lastReread.current = null;
            return false;
        }
        lastReread.current = move;
        return true;
    };

    const save = async () => {
        if (!canSave || savingRef.current || !navigation.isFocused()) return;
        // Fixed at confirmation: the account that signs and the snapshot the edits sit on.
        const signer = address;
        const base = current;
        if (signer === null || base === null) return;
        savingRef.current = true;
        setSubmitError(null);
        setPhase('signing');
        let signedBasis: Awaited<ReturnType<typeof readIdentity>> | undefined;
        const checkIdentityBasis = async () => {
            const [latest, eligible] = await Promise.all([
                readIdentity(),
                isSubnet ? Promise.resolve(true) : canSetColdkeyIdentity(signer),
            ]);
            if (!eligible) throw new IneligibleIdentityError();
            if (
                !signedBasis ||
                !identityTextsEqual(latest.texts, signedBasis.texts) ||
                latest.additionalHex !== signedBasis.additionalHex
            )
                throw new ReviewMovedError(
                    'state',
                    'This identity changed on chain. Review and sign again.'
                );
        };
        const destLabel = isSubnet ? `Subnet ${params.netuid} identity` : 'Coldkey identity';
        try {
            // The chain is read again right before signing. Someone may have changed this
            // identity since the form opened (the web editor, another device): signing the
            // old snapshot would quietly revert their change, `additional` included.
            const [fresh, eligible] = await Promise.all([
                readIdentity(),
                isSubnet
                    ? Promise.resolve(true)
                    : canSetColdkeyIdentity(signer).catch(error => {
                          if (mountedRef.current && signingScopeRef.current === signingScope) {
                              setEligibility({ scope: signingScope, status: 'failed' });
                          }
                          throw error;
                      }),
            ]);
            if (
                !mountedRef.current ||
                signingScopeRef.current !== signingScope ||
                !navigation.isFocused()
            )
                return;
            if (!isSubnet) {
                setEligibility({
                    scope: signingScope,
                    status: eligible ? 'eligible' : 'ineligible',
                });
                if (!eligible) return;
            }
            if (!identityTextsEqual(fresh.texts, base.texts)) {
                const rebased = rebaseIdentityEdits(base.texts, fields, fresh.texts);
                // Read again and laid under the edits: the page shows the change itself, and
                // waits for a new slide — said only when it moves again on the next one.
                setForm({ owner: base.owner, ...fresh });
                setFields(rebased);
                if (!readAgain('texts'))
                    setSubmitError(
                        attemptLine(
                            'failed',
                            'Review again',
                            'This identity changed on chain since you opened it. Your edits are kept on top of the latest — review and sign again.'
                        )
                    );
                return;
            }
            // Only the About payload moved: it is never edited here, but it is part of the
            // call, so the fee shown was priced on another one. The fresh payload is taken
            // and the update is shown again, priced anew, before anything is signed.
            if (fresh.additionalHex !== base.additionalHex) {
                setForm({ owner: base.owner, ...fresh });
                if (!readAgain('payload'))
                    setSubmitError(
                        attemptLine(
                            'failed',
                            'Review again',
                            'This identity changed on chain since you opened it. Review the fee and sign again.'
                        )
                    );
                return;
            }
            lastReread.current = null;
            signedBasis = { texts: { ...fresh.texts }, additionalHex: fresh.additionalHex };
            const method = buildMethod(fields, fresh.additionalHex);
            // An update of this account whose outcome is not known yet holds it, as a transfer's
            // does: the read before signing cannot see one still in the pool.
            await assertAccountFree(
                { targets: [signer], leaf: null },
                { accountNonce: getAccountNonce, headBlockNumber: getBlockNumber }
            );
            // The one signing pipeline (`signDirect`): the journal entry before the bytes
            // leave, the chain's verdict announced once, its record kept for Activity. A
            // verdict not reached here is the journal's to chase on its own clock.
            const outcome = await signDirect({
                method,
                signingProfile,
                story: {
                    kind: 'identity',
                    amount: null,
                    from: truncateAddress(signer),
                    to: destLabel,
                },
                journal: {
                    kind: 'identity',
                    summary: {
                        operation: 'identity',
                        sourceLabel: truncateAddress(signer),
                        destLabel,
                        amountRao: null,
                        outputRao: null,
                    },
                },
                check: checkIdentityBasis,
                assertCurrent: () => {
                    // The scope covers the account and the network; a left or unmounted
                    // screen must not sign the payload it prepared either — each said as it is.
                    if (signingScopeRef.current !== signingScope)
                        throw new ReviewMovedError(
                            'state',
                            'The account or network changed. Review and sign again.'
                        );
                    if (!mountedRef.current || !navigation.isFocused())
                        throw new ReviewMovedError(
                            'state',
                            'The page was left before signing. Review and sign again.'
                        );
                },
                detachConfirmation: false,
                onStatus: status => {
                    if (signingScopeRef.current !== signingScope) return;
                    setPhase(
                        status === 'signing'
                            ? 'signing'
                            : status === 'submitting'
                              ? 'submitting'
                              : 'confirming'
                    );
                },
            });
            // Landed either way: a step that waits (signed through a proxy) is said by its
            // verdict toast, never as unconfirmed.
            if (outcome.status === 'success' || outcome.status === 'waiting') {
                // Left while it confirmed: the verdict toast still says so, and nothing
                // else is popped in this screen's place.
                if (
                    mountedRef.current &&
                    signingScopeRef.current === signingScope &&
                    navigation.isFocused()
                )
                    navigation.goBack();
                return;
            }
            if (!mountedRef.current || signingScopeRef.current !== signingScope) return;
            setSubmitError(
                outcome.status === 'failed' && outcome.landed === true
                    ? // A verdict: the chain ran it and said no.
                      attemptLine('failed', 'Update failed', outcome.message)
                    : // Nothing was learned. Signing again before checking could pay twice;
                      // the read before every signature will show it if it landed.
                      {
                          ...attemptLine(
                              'unconfirmed',
                              UNCONFIRMED_WORD,
                              unconfirmedSentence('this identity')
                          ),
                          fields: JSON.stringify(fields),
                      }
            );
        } catch (error) {
            // Nothing was compared, or the device's own check stopped it: a run of re-reads ends.
            lastReread.current = null;
            if (mountedRef.current && signingScopeRef.current === signingScope) {
                setSubmitError(
                    error instanceof AccountSettlingError
                        ? // Not a failure: the last update is still being checked; nothing signed.
                          {
                              ...attemptLine('unconfirmed', CHECKING_ON_CHAIN, error.message),
                              fields: JSON.stringify(fields),
                          }
                        : error instanceof ReviewMovedError
                          ? attemptLine('failed', 'Review again', error.message)
                          : error instanceof IneligibleIdentityError
                            ? attemptLine('failed', 'Needs a registered hotkey', error.message)
                            : attemptLine(
                                  'failed',
                                  'Update failed',
                                  error instanceof Error ? error.message : 'Signing failed.'
                              )
                );
            }
        } finally {
            savingRef.current = false;
            if (mountedRef.current) setPhase('idle');
        }
    };

    const signingStatus =
        phase === 'signing' ? (ledgerProgressLabel(ledgerProgress) ?? 'Signing…') : null;
    useEffect(() => {
        // Android announces the live region; iOS needs an explicit status announcement.
        if (Platform.OS === 'ios' && signingStatus)
            AccessibilityInfo.announceForAccessibility(signingStatus);
    }, [signingStatus]);
    const invalidField = specs.find(spec => spec.key === oversized);
    const fieldError = invalidField
        ? `${invalidField.label}: max ${invalidField.limit} bytes`
        : null;
    // Each obstacle as the slider's one-line word, by what it is (`signingSlider`).
    const canRetryEligibility =
        !isSubnet &&
        !busy &&
        !watchOnly &&
        (eligibilityStatus === 'failed' || eligibilityStatus === 'ineligible');
    const issue = identitySliderIssue({
        cannotSign: watchOnly ? ownKeyRefusal(activeWallet, WATCH_ONLY_WORD) : null,
        hasAccount: address !== null,
        fieldError,
        formatError,
        imageIssue,
        imageFailed,
        eligibility: isSubnet ? null : eligibilityStatus,
        ...(canRetryEligibility
            ? {
                  retryEligibility: {
                      press: retryEligibility,
                      hint: 'Tap to check hotkey registration again',
                  },
              }
            : {}),
        dirty,
    });
    // What the last attempt said: one whose outcome is not known stands for the fields it
    // was signed with, not past a keystroke that leaves them as they were.
    const attempt =
        submitError !== null &&
        (submitError.cause !== 'unconfirmed' || submitError.fields === JSON.stringify(fields))
            ? submitError
            : null;
    const slider = useSigningSlider({
        flight: null,
        chainWait: null,
        gate: busy,
        issue,
        attempt,
        ready: { slide: 'Slide to update', release: 'Release to update' },
        strip: false,
    });

    const title = isSubnet ? `Subnet ${params.netuid} identity` : 'Coldkey identity';
    // The slider carries its own obstacle: a watch-only account reads why it is
    // asleep right where it would have signed.
    const saveLabel = watchOnly
        ? ownKeyRefusal(activeWallet, WATCH_ONLY_WORD)
        : phase === 'signing'
          ? (signingStatus ?? 'Signing…')
          : phase === 'submitting'
            ? 'Submitting…'
            : phase === 'confirming'
              ? 'Confirming…'
              : 'Slide to update';

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title={title}
                testID="IdentityEditTitle"
                help={!isSubnet ? 'coldkey-identity' : undefined}
                onBack={() => navigation.goBack()}
            />
            {/* Whose identity this is, and the door to another account — as on Claim
                dividends. Held still while an update is under way. */}
            {!isSubnet && activeWallet ? (
                <>
                    <Divider />
                    <View style={s.accountRow}>
                        <AccountHeaderRow
                            signing
                            disabled={phase !== 'idle'}
                            onPress={() => {
                                if (phase !== 'idle') return;
                                // The sheet does not rise over the keyboard: it goes first.
                                Keyboard.dismiss();
                                openAccountSheet({ view: 'switcher' });
                            }}
                        />
                    </View>
                    <Divider />
                </>
            ) : null}
            {!isSubnet && address === null ? (
                <Text style={s.empty}>Add or watch an account to manage its identity.</Text>
            ) : loaded === null ? (
                <LoadingState
                    status={loadFailed ? 'failed' : 'loading'}
                    loadingLabel="Reading identity"
                    failedLabel="Could not read the identity"
                    onRetry={() => setReloadToken(token => token + 1)}
                />
            ) : (
                // The fee and the slider stay pinned under the form and ride over the keyboard;
                // the form scrolls above them, its last field clear of the slider.
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        ref={scrollRef}
                        style={s.flex}
                        onLayout={event => {
                            scrollHeightRef.current = event.nativeEvent.layout.height;
                            keepFieldInView();
                        }}
                        onScroll={event => {
                            scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
                        }}
                        scrollEventThrottle={scrollEventThrottleMs}
                        contentContainerStyle={[s.content, !isSubnet && s.contentUnderRow]}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        // Scrolled with the keyboard up, down to the last field; on iOS it goes only
                        // when drawn down into it.
                        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                    >
                        {specs.map((spec, index) => (
                            <React.Fragment key={spec.key}>
                                <IdentityField
                                    spec={spec}
                                    value={fields[spec.key] ?? ''}
                                    invalid={formatIssueOf(spec) !== null}
                                    preview={imagePreviewOf(spec)}
                                    busy={busy}
                                    onBlur={() => {
                                        const format = spec.format;
                                        if (!format) return;
                                        // A bare domain left in a link field gets its https://.
                                        setFields(current => {
                                            const value = current[spec.key] ?? '';
                                            if (value === (loaded?.[spec.key] ?? ''))
                                                return current;
                                            const next = normalizeIdentityValue(format, value);
                                            return next === value
                                                ? current
                                                : { ...current, [spec.key]: next };
                                        });
                                    }}
                                    onChangeText={text => {
                                        setFields(current => ({ ...current, [spec.key]: text }));
                                        setSubmitError(previous =>
                                            previous?.cause === 'unconfirmed' ? previous : null
                                        );
                                        lastReread.current = null;
                                    }}
                                    returnKeyType={index < specs.length - 1 ? 'next' : 'done'}
                                    onSubmitEditing={() => {
                                        if (busy) return;
                                        const next = specs[index + 1];
                                        if (next === undefined) {
                                            Keyboard.dismiss();
                                            return;
                                        }
                                        const input = inputRefs.current[next.key];
                                        // The caret goes after what the field shows, not what it stores.
                                        const end = shownText(next, fields[next.key] ?? '').length;
                                        input?.focus();
                                        input?.setSelection(end, end);
                                    }}
                                    registerInputRef={node => {
                                        inputRefs.current[spec.key] = node;
                                    }}
                                    onFocus={() => {
                                        focusedFieldKey.current = spec.key;
                                        keepFieldInView();
                                    }}
                                    onGrow={keepFieldInView}
                                    registerRef={node => {
                                        fieldRefs.current[spec.key] = node;
                                    }}
                                />
                                {/* The list's own line under each field; the last one's parts the
                                    form from the fee under it. */}
                                <Divider />
                            </React.Fragment>
                        ))}
                    </ScrollView>
                    <ScreenFooter>
                        <View style={s.confirm}>
                            {/* No "Transaction details" here: the slider's note — an account
                                held, an update not confirmed yet — is the one line above it; an
                                error is the slider's red word. */}
                            {slider.note ? (
                                <InlineNotice
                                    tone={slider.note.tone}
                                    text={slider.note.text}
                                    {...(slider.note.helpTopic
                                        ? { helpTopic: slider.note.helpTopic }
                                        : {})}
                                    testID="identity-issue-notice"
                                />
                            ) : null}
                            {/* What signing costs, from the moment the form is read. */}
                            <View testID="identity-fee-row">
                                <DetailsRow
                                    first
                                    label="Network fee"
                                    value={feeBreakdownValue(feeState, feeRao)}
                                    help="identity-network-fee"
                                />
                            </View>
                            <SwipeToConfirm
                                onConfirm={() => void save()}
                                slideLabel={slider.slideLabel}
                                releaseLabel={slider.releaseLabel}
                                labelTone={slider.labelTone}
                                onBlockedPress={slider.onBlockedPress}
                                accessibilityHint={slider.accessibilityHint}
                                disabled={slider.disabled}
                                held={slider.held}
                                status={
                                    phase === 'idle' || phase === 'signing' ? phase : 'submitting'
                                }
                                statusLabel={saveLabel}
                                resetToken={JSON.stringify([
                                    ownerKey,
                                    activeWallet?.id,
                                    fields,
                                    current?.additionalHex,
                                    eligibilityStatus,
                                ])}
                                colors={colors}
                                testID="identity-save-slider"
                            />
                        </View>
                    </ScreenFooter>
                </KeyboardAvoidingView>
            )}
        </ScreenWrapper>
    );
}

/** One labelled field; Return advances without submitting the transaction. */
/**
 * A GitHub link always begins the same way: the field draws that part and only the rest is
 * typed. Null for any other field, and for a value that is not a GitHub link at all.
 */
function githubShownText(spec: FieldSpec, value: string): string | null {
    return spec.format === 'github' ? githubTail(value) : null;
}

/** The text a field shows for its value. */
function shownText(spec: FieldSpec, value: string): string {
    return githubShownText(spec, value) ?? value;
}

function IdentityField({
    spec,
    value,
    invalid,
    preview,
    busy,
    onChangeText,
    onBlur,
    onFocus,
    onGrow,
    registerRef,
    registerInputRef,
    returnKeyType,
    onSubmitEditing,
}: {
    spec: FieldSpec;
    value: string;
    invalid: boolean;
    preview?: ImagePreview;
    busy: boolean;
    onChangeText: (text: string) => void;
    onBlur: () => void;
    onFocus: () => void;
    onGrow: () => void;
    registerRef: (node: ViewInstance | null) => void;
    registerInputRef: (node: TextInputInstance | null) => void;
    returnKeyType: 'next' | 'done';
    onSubmitEditing: () => void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const over = utf8ByteLength(value) > spec.limit;
    const githubShown = githubShownText(spec, value);
    // The prefix is drawn, not typed: a tap on it is a tap on the field, its caret where the
    // typed part begins, beside the finger.
    const inputRef = useRef<TextInputInstance | null>(null);
    const focusAfterPrefix = () => {
        if (busy) return;
        inputRef.current?.focus();
        inputRef.current?.setSelection(0, 0);
    };
    const input = (
        <AppTextInput
            ref={node => {
                inputRef.current = node;
                registerInputRef(node);
            }}
            returnKeyType={returnKeyType}
            submitBehavior="submit"
            onSubmitEditing={onSubmitEditing}
            style={githubShown !== null ? s.inputAfterPrefix : s.input}
            value={shownText(spec, value)}
            onChangeText={
                spec.format === 'github'
                    ? text => onChangeText(githubValueFromInput(text))
                    : onChangeText
            }
            editable={!busy}
            multiline={spec.multiline}
            onFocus={onFocus}
            onBlur={onBlur}
            keyboardType={
                spec.format === 'contact' ? 'email-address' : spec.format ? 'url' : 'default'
            }
            onContentSizeChange={spec.multiline ? onGrow : undefined}
            autoCapitalize="none"
            placeholder={spec.placeholder ?? ''}
            placeholderTextColor={colors.text.tertiary}
            accessibilityLabel={spec.label}
            testID={`identity-field-${spec.key}`}
        />
    );
    return (
        <View style={s.field} ref={registerRef}>
            {/* Too long or malformed: said by the label, the slider says why. */}
            <Text style={[s.label, (over || invalid) && s.labelOver]}>{spec.label}</Text>
            {githubShown !== null ? (
                <Pressable style={s.prefixedInput} onPress={focusAfterPrefix} accessible={false}>
                    <Text style={s.inputPrefix}>{GITHUB_PREFIX}</Text>
                    {input}
                </Pressable>
            ) : (
                input
            )}
            {preview ? <IdentityImagePreview {...preview} /> : null}
        </View>
    );
}

interface ImagePreview {
    url: string;
    attempt: number;
    status: 'checking' | 'loaded' | 'failed';
    onResult: (url: string, result: 'loaded' | 'failed') => void;
    onRetry: () => void;
}

/** Typing settles before the call is priced, so each keystroke is not a chain read. */
const FEE_ESTIMATE_DEBOUNCE_MS = 400;
/** How long an image may take to draw before it counts as broken. */
const IMAGE_CHECK_TIMEOUT_MS = 15_000;
/** Typing settles before a link is fetched, so each keystroke is not a download. */
const IMAGE_CHECK_DEBOUNCE_MS = 400;

/** The image as the app will draw it, and whether it drew. */
function IdentityImagePreview({ url, attempt, status, onResult, onRetry }: ImagePreview) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [shownUrl, setShownUrl] = useState<string | null>(null);
    useEffect(() => {
        const timer = setTimeout(() => setShownUrl(url), IMAGE_CHECK_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [url]);
    const settledRef = useRef<string | null>(null);
    const loadKey = `${shownUrl}:${attempt}`;
    useEffect(() => {
        if (shownUrl === null) return;
        const timer = setTimeout(() => {
            if (settledRef.current !== loadKey) onResult(shownUrl, 'failed');
        }, IMAGE_CHECK_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [shownUrl, loadKey, onResult]);
    const settle = (result: 'loaded' | 'failed') => {
        if (shownUrl === null || settledRef.current === loadKey) return;
        settledRef.current = loadKey;
        onResult(shownUrl, result);
    };
    return (
        <View style={s.preview}>
            <View style={s.previewFrame}>
                {shownUrl !== null ? (
                    <Image
                        key={loadKey}
                        source={{ uri: shownUrl }}
                        style={s.previewImage}
                        contentFit="cover"
                        cachePolicy="none"
                        onLoad={() => settle('loaded')}
                        onError={() => settle('failed')}
                        accessibilityIgnoresInvertColors
                    />
                ) : null}
            </View>
            <Text style={[s.previewText, status === 'failed' && s.previewFailed]}>
                {status === 'loaded'
                    ? 'Preview'
                    : status === 'failed'
                      ? 'Image did not load'
                      : 'Loading image…'}
            </Text>
            {status === 'failed' ? (
                <TouchableOpacity
                    onPress={onRetry}
                    accessibilityRole="button"
                    accessibilityLabel="Load the image again"
                    hitSlop={{
                        top: spacing.sm,
                        bottom: spacing.sm,
                        left: spacing.sm,
                        right: spacing.sm,
                    }}
                >
                    <Text style={s.previewRetry}>Retry</Text>
                </TouchableOpacity>
            ) : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        flex: { flex: 1 },
        // The footer's own step is the breath between the last field and the fee.
        content: {
            gap: spacing.base,
        },
        // Under the account's row the form steps off its line, as Buy into basket's does.
        contentUnderRow: { paddingTop: spacing.sm },
        accountRow: {
            paddingTop: spacing.sm,
        },
        empty: textStyles(colors).caption,
        field: { gap: spacing.xs },
        label: {
            ...textStyles(colors).overline,
            color: colors.text.tertiary,
        },
        labelOver: {
            color: colors.status.error,
        },
        input: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            paddingVertical: spacing.sm,
        },
        prefixedInput: {
            flexDirection: 'row',
            alignItems: 'center',
        },
        inputPrefix: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
        },
        inputAfterPrefix: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            flex: 1,
            paddingVertical: spacing.sm,
        },
        preview: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingTop: spacing.xs,
        },
        previewFrame: {
            ...SUBNET_LOGO_DIMENSIONS.lg,
            borderRadius: layout.radius.pill,
            overflow: 'hidden',
            backgroundColor: colors.background.tertiary,
        },
        previewImage: {
            ...SUBNET_LOGO_DIMENSIONS.lg,
        },
        previewText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        previewFailed: {
            color: colors.status.error,
        },
        previewRetry: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        // The fee line over the slider, a step apart.
        confirm: {
            gap: spacing.base,
        },
    })
);
