/**
 * Words for what a site asks to sign. Presentation only: amounts arrive as decoded rao and
 * leave as text, never as a number anything reads back.
 */
import type { DappDelivery } from '@/src/lib/walletconnect/dapp-wallet-service';

/** Seconds as `1:05`. */
export function countdownText(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** What follows a done answer to a site open in a browser on this phone. */
export const BACK_TO_BROWSER = 'Go back to your browser.';

/**
 * The toast after a signature: what became of the answer. Only an answer the site still
 * waits for is promised to reach it.
 */
export function deliveryToast(
    delivery: DappDelivery,
    done: string,
    backToBrowser = false
): { text: string; type: 'success' | 'info' | 'error' } {
    if (delivery === 'delivered') {
        return { text: backToBrowser ? `${done}. ${BACK_TO_BROWSER}` : done, type: 'success' };
    }
    if (delivery === 'kept')
        return { text: 'Signed — it reaches the site once online', type: 'info' };
    return { text: 'Not sent: the site stopped waiting. Ask it again.', type: 'error' };
}
