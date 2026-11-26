import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import {
    signingSlider,
    type SigningSliderFace,
    type SigningSliderInput,
} from '@/src/lib/signing-slider';

/**
 * The signing slider's face for a host, and its one announcement: said on both platforms, only
 * for what matters — a flight, a wait on the chain, an outcome not known yet, a failure, a
 * blocker, a sentence; never a wait or a to-do word, so typing is not narrated. A line comes
 * back after a passing wait (a quote read again) unsaid: only one that is new, or back after the
 * slider was ready, is said again. The track has no live region of its own: this is the one
 * voice.
 */
export function useSigningSlider(input: SigningSliderInput): SigningSliderFace {
    const face = signingSlider(input);
    const { announcement } = face;
    const ready = face.slideLabel === input.ready.slide;
    const said = useRef<string | null>(null);
    useEffect(() => {
        if (ready) said.current = null;
        if (!announcement || announcement === said.current) return;
        said.current = announcement;
        AccessibilityInfo.announceForAccessibility(announcement);
    }, [announcement, ready]);
    return face;
}
