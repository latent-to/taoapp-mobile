/**
 * A site asks this app to sign a message — most often to sign in. A Sign-In With Substrate
 * message is read out (which site, until when); anything else is shown as the text or the
 * bytes it is. The signature is always over the `<Bytes>` wrap, so it can never stand for a
 * transaction.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { u8aToHex } from '@polkadot/util';
import { BottomModal } from '@/src/components/BottomModal';
import { DAPP_SHEET_OWNER } from './dapp-sheet-owner';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { signInRefusalIssue } from '@/src/lib/walletconnect/site-slider-words';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { siteRelationsToken } from '@/src/backendless/site-sessions';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useToast } from '@/src/contexts/ToastContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { isSameAccount } from '@/src/lib/address-format';
import {
    REQUEST_REFUSED,
    genesisMatchesChain,
    parseSignMessageParams,
    promptSiteName,
    readSignIn,
    signInVerdict,
    siteIdentity,
    type MessageToSign,
    type SiwsMessage,
} from '@/src/lib/walletconnect/dapp-protocol';
import {
    claimSigning,
    fromBrowserOnThisPhone,
    isBeingSigned,
    liveSessionAddresses,
    refuseDappRequest,
    respondDappRequest,
    type DappRequestItem,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import { siteMessageRefusal } from '@/src/lib/walletconnect/site-signers';
import { type StoredWallet } from '@/src/types/wallet';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { DappSiteHeader } from './DappSiteHeader';
import { signingFailureText } from '@/src/lib/walletconnect/site-authentication';
import { ledgerProgressLabel, type LedgerProgress } from '@/src/types/ledger';
import { RawBytes } from '@/src/components/ui/RawBytes';
import { DetailsRow } from '@/src/components/swap/DetailsGroup';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { deliveryToast } from './dapp-format';

/** An ISO time as this phone's clock reads it; left as written when it is not one. */
function readableTime(iso: string): string {
    const time = new Date(iso);
    return Number.isNaN(time.getTime()) ? iso : time.toLocaleString();
}

type Reading =
    | { ok: false; message: string }
    | { ok: true; signer: StoredWallet; message: MessageToSign; siws: SiwsMessage | null };

export function DappMessageSheet({ item }: { item: DappRequestItem }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { wallets, signBytesForSite } = useWallet();
    const { profile } = useNetwork();
    const proxyMarks = useProxyMarks(siteRelationsToken([item.chainId], profile.caip2));
    const { showToast } = useToast();
    const [signing, setSigning] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [ledgerProgress, setLedgerProgress] = useState<LedgerProgress | null>(null);
    const ledgerAbort = useRef<AbortController | null>(null);
    // The sheet leaving ends what the device was asked.
    useEffect(() => () => ledgerAbort.current?.abort(), []);
    const answered = useRef(false);
    const signingRef = useRef(false);
    const site = siteIdentity(item.peer.url, item.verify);

    const reading = useMemo<Reading>(() => {
        try {
            const message = parseSignMessageParams(item.params);
            if (!genesisMatchesChain(profile.expectedGenesisHash, item.chainId)) {
                return { ok: false, message: 'This request is for a different network.' };
            }
            if (!liveSessionAddresses(item).some(entry => isSameAccount(entry, message.address))) {
                return { ok: false, message: 'This account is not connected to the site.' };
            }
            const signer = wallets.find(wallet => isSameAccount(wallet.address, message.address));
            const refusal = siteMessageRefusal(signer);
            if (refusal !== null || !signer) {
                return { ok: false, message: refusal ?? 'This account is not on this device.' };
            }
            // A sign-in in a shape this app cannot read is refused, never signed as a message;
            // so is one written for another account than the one asked to sign it.
            const signIn = readSignIn(message);
            if (signIn.kind === 'unreadable' || signIn.kind === 'other-account') {
                return { ok: false, message: signIn.message };
            }
            return {
                ok: true,
                signer,
                message,
                siws: signIn.kind === 'sign-in' ? signIn.siws : null,
            };
        } catch (error) {
            return {
                ok: false,
                message: error instanceof Error ? error.message : 'The request is malformed.',
            };
        }
        // One reading per request and network.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [item.id, profile.expectedGenesisHash]);

    // A sign-in is signed only for the confirmed site it comes from: one for another domain,
    // or from a site Verify could not confirm, is how a site passes off another's as its own.
    const signIn =
        reading.ok && reading.siws !== null ? signInVerdict(reading.siws.domain, site) : null;
    const signInRefused = signIn !== null && !signIn.ok ? signIn : null;

    const close = useCallback(() => {
        if (answered.current || signingRef.current || isBeingSigned(item)) return;
        answered.current = true;
        const refusal = !reading.ok ? reading.message : signInRefused?.message;
        void refuseDappRequest(
            item,
            refusal === undefined ? undefined : { code: REQUEST_REFUSED, message: refusal }
        );
    }, [item, reading, signInRefused]);

    const confirm = useCallback(async () => {
        if (!reading.ok || signInRefused || answered.current || signingRef.current) return;
        const release = claimSigning(item);
        if (!release) return;
        signingRef.current = true;
        setSigning(true);
        const controller = new AbortController();
        ledgerAbort.current = controller;
        setLedgerProgress(null);
        try {
            const signature = await signBytesForSite(
                reading.signer.address,
                reading.message.bytes,
                reading.siws
                    ? `Sign in to ${promptSiteName(site)}`
                    : `Sign for ${promptSiteName(site)}`,
                { signal: controller.signal, onProgress: setLedgerProgress }
            );
            if (answered.current) return;
            answered.current = true;
            const delivery = await respondDappRequest(item, { signature });
            const toast = deliveryToast(
                delivery,
                reading.siws ? 'Signed in' : 'Message signed',
                fromBrowserOnThisPhone(item)
            );
            showToast(toast.text, { type: toast.type });
        } catch (error) {
            setAttempt(value => value + 1);
            const text = signingFailureText(error);
            if (text) showToast(text, { type: 'error' });
        } finally {
            ledgerAbort.current = null;
            setLedgerProgress(null);
            release();
            signingRef.current = false;
            setSigning(false);
        }
    }, [reading, signInRefused, site, item, signBytesForSite, showToast]);

    // The slider's face, by the one rule every signing slider follows (`signingSlider`): a
    // sign-in this phone will not give is a blocker, in the error's ink.
    const siws = reading.ok && reading.siws;
    const slider = useSigningSlider({
        flight: null,
        chainWait: null,
        gate: false,
        issue: signInRefused ? signInRefusalIssue(signInRefused.reason) : null,
        attempt: null,
        ready: siws
            ? { slide: 'Slide to sign in', release: 'Release to sign in' }
            : { slide: 'Slide to sign', release: 'Release to sign' },
        strip: false,
    });

    // The request's blocks under the site's head, a line between them (`SheetBlocks`).
    let blocks: React.ReactNode[];
    if (!reading.ok) {
        blocks = [
            <InlineNotice
                key="refused"
                tone="error"
                text={reading.message}
                testID="dapp-msg-refused"
            />,
        ];
    } else {
        const { siws, message, signer } = reading;
        blocks = [
            // Flush: it stands on the content's edges, as the site's head above it does.
            <AccountListRow
                key="account"
                flush="both"
                address={signer.address}
                label={signer.label}
                badge={<AccountBadge wallet={signer} proxyMark={proxyMarks(signer)} />}
            />,
            siws ? (
                <View key="sign-in" style={s.block}>
                    {signInRefused ? (
                        <InlineNotice
                            tone="error"
                            text={signInRefused.message}
                            testID={
                                signInRefused.reason === 'other-site'
                                    ? 'dapp-msg-domain-mismatch'
                                    : 'dapp-msg-site-unconfirmed'
                            }
                        />
                    ) : null}
                    <View>
                        <DetailsRow label="Sign in to" value={siws.domain} />
                        {siws.expirationTime ? (
                            <DetailsRow
                                label="Valid until"
                                value={readableTime(siws.expirationTime)}
                            />
                        ) : null}
                    </View>
                    {/* The whole of what is signed, not only the lines read out above. */}
                    <View style={s.messageCard}>
                        <Text style={s.messageText} selectable testID="dapp-msg-siws-text">
                            {message.text}
                        </Text>
                    </View>
                </View>
            ) : message.text !== null ? (
                <View key="message" style={s.messageCard}>
                    <Text style={s.messageText} selectable testID="dapp-msg-text">
                        {message.text}
                    </Text>
                </View>
            ) : (
                <RawBytes key="bytes" hex={u8aToHex(message.bytes)} testID="dapp-raw-bytes" />
            ),
        ];
    }

    const footer = reading.ok ? (
        <View style={s.footer}>
            {/* The device may sit on its review: its cancel, above the slide. */}
            {signing && ledgerProgress !== null && (
                <AppButton
                    label="Cancel"
                    variant="neutral"
                    onPress={() => ledgerAbort.current?.abort()}
                    testID="dapp-msg-ledger-cancel"
                />
            )}
            <SwipeToConfirm
                onConfirm={confirm}
                slideLabel={slider.slideLabel}
                releaseLabel={slider.releaseLabel}
                labelTone={slider.labelTone}
                onBlockedPress={slider.onBlockedPress}
                accessibilityHint={slider.accessibilityHint}
                disabled={slider.disabled}
                held={slider.held}
                status={signing ? 'signing' : 'idle'}
                statusLabel={ledgerProgressLabel(ledgerProgress) ?? 'Signing…'}
                resetToken={String(attempt)}
                colors={colors}
                testID="dapp-msg-swipe"
            />
            <AppButton
                label="Reject"
                variant="neutral"
                onPress={close}
                disabled={signing}
                testID="dapp-msg-reject"
            />
        </View>
    ) : (
        <AppButton label="Close" variant="neutral" onPress={close} />
    );

    return (
        <BottomModal
            surface="primary"
            presenceOwner={DAPP_SHEET_OWNER}
            visible
            onClose={close}
            title={reading.ok && reading.siws ? 'Sign in' : 'Sign message'}
            footer={footer}
            dismissBlocked={signing}
        >
            <View style={s.body}>
                <SheetBlocks
                    head={<DappSiteHeader peer={item.peer} verify={item.verify} />}
                    testID="dapp-msg-sheet"
                >
                    {blocks}
                </SheetBlocks>
            </View>
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        body: {
            paddingBottom: spacing.base,
        },
        // The sign-in's facts and the text signed.
        block: {
            gap: spacing.base,
        },
        footer: {
            gap: spacing.md,
        },
        messageCard: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            padding: spacing.base,
        },
        messageText: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.address,
            color: colors.text.primary,
        },
    })
);
