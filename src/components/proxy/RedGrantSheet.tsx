/**
 * What a broad grant hands over, said on every review of it (§10.4) — never dismissed for
 * good. The one shared composition: a sheet, the error notice, a row per risk with its (!),
 * and a slide to grant — never a tap. Risks come from the chain's own filter for the type (`grantRisks`).
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import type { GrantRisk } from '@/src/lib/proxy-grant-risks';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { spacing, useTheme } from '@/src/theme';

const RISK_ROWS: Record<GrantRisk, { readonly label: string; readonly topic?: HelpTopicId }> = {
    // The notice above says it already: it can do everything this account can.
    'full-control': { label: 'Full control' },
    'announce-bypass': { label: 'Announcements', topic: 'grant-announce-bypass' },
    'consent-griefing': { label: 'Who pays fees', topic: 'grant-consent-griefing' },
    'derivative-accounts': { label: 'Derivative accounts', topic: 'grant-derivative-accounts' },
    'grants-proxies': { label: 'More proxies', topic: 'grant-proxies' },
    'preimage-holds': { label: 'Preimage deposits', topic: 'grant-preimage-holds' },
    'threshold-bypass': { label: 'Multisig approvals', topic: 'grant-threshold-bypass' },
};

const RISK_VALUES: Record<GrantRisk, string> = {
    'full-control': 'Everything',
    'announce-bypass': 'Can bypass limits',
    'consent-griefing': 'Can be cleared',
    'derivative-accounts': 'Included',
    'grants-proxies': 'Can add them',
    'preimage-holds': 'Can lock TAO',
    'threshold-bypass': 'Bypassed',
};

interface RedGrantSheetProps {
    readonly visible: boolean;
    /** The proxy type being granted, as the chain names it. */
    readonly typeName: string;
    /** Who receives it, in the words the screen names them. */
    readonly delegateLabel: string;
    readonly risks: readonly GrantRisk[];
    onConfirm(): void;
    onClose(): void;
}

export function RedGrantSheet({
    visible,
    typeName,
    delegateLabel,
    risks,
    onConfirm,
    onClose,
}: RedGrantSheetProps) {
    const { colors } = useTheme();
    // The type is named above; the slider says the act in one line, by the one rule every
    // signing slider follows (`signingSlider`).
    const slider = useSigningSlider({
        flight: null,
        chainWait: null,
        gate: false,
        issue: null,
        attempt: null,
        ready: { slide: 'Slide to grant', release: 'Release to grant' },
        strip: false,
    });
    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            title={`Grant ${typeName}?`}
            subtitle={delegateLabel}
        >
            <View style={s.body}>
                <InlineNotice
                    tone="error"
                    text={
                        risks.includes('full-control')
                            ? `${delegateLabel} can do everything this account can.`
                            : `${delegateLabel} gets more than ${typeName} suggests.`
                    }
                    testID="red-grant-notice"
                />
                <DetailsGroup title="What it can do">
                    {risks.map(risk => (
                        <DetailsRow
                            key={risk}
                            label={RISK_ROWS[risk].label}
                            value={RISK_VALUES[risk]}
                            warning={RISK_ROWS[risk].topic}
                        />
                    ))}
                </DetailsGroup>
                <SwipeToConfirm
                    onConfirm={onConfirm}
                    status="idle"
                    slideLabel={slider.slideLabel}
                    releaseLabel={slider.releaseLabel}
                    labelTone={slider.labelTone}
                    onBlockedPress={slider.onBlockedPress}
                    accessibilityHint={slider.accessibilityHint}
                    disabled={slider.disabled}
                    held={slider.held}
                    resetToken={String(visible)}
                    colors={colors}
                    testID="red-grant-confirm"
                />
                <AppButton
                    variant="neutral"
                    label="Cancel"
                    onPress={onClose}
                    testID="red-grant-cancel"
                />
            </View>
        </BottomModal>
    );
}

const s = StyleSheet.create({
    body: { gap: spacing.md },
});
