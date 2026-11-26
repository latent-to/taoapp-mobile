/**
 * Connecting this app to a site from a screen: by the link in the QR code the site shows, or
 * one copied from it. The one place a pairing is started by hand — a link a site opens on this
 * phone is `useDappDeepLinks`'s — and what it brings, the site's proposal, is shown by
 * `DappRequestHost`, not here.
 */
import { useCallback, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { useToast } from '@/src/contexts/ToastContext';
import { parsePairingText } from '@/src/lib/walletconnect/dapp-protocol';
import { pairWithSite } from '@/src/lib/walletconnect/dapp-wallet-service';

/** What the scanner says of a code that is not a site's. */
export const PAIRING_QR_REJECTED = 'This QR code is not a TAOApp or WalletConnect code';

/**
 * `onPaired` runs once the site has been reached; a failure is said in a toast and leaves the
 * screen as it was, so another code can be tried. One pairing at a time: a code or a link
 * that arrives while one is in flight is dropped, never paired beside it.
 */
export function useSitePairing(onPaired: () => void) {
    const { showToast } = useToast();
    const [pairing, setPairing] = useState(false);
    // Read before the state has rendered: two taps in one frame both see `pairing` false.
    const inFlight = useRef(false);

    const pair = useCallback(
        (uri: string) => {
            if (inFlight.current) return;
            inFlight.current = true;
            setPairing(true);
            pairWithSite(uri)
                .then(onPaired, () =>
                    showToast('Could not reach the site. Ask it for a new code.', {
                        type: 'error',
                    })
                )
                .finally(() => {
                    inFlight.current = false;
                    setPairing(false);
                });
        },
        [onPaired, showToast]
    );

    const paste = useCallback(async () => {
        const uri = parsePairingText(await Clipboard.getStringAsync());
        if (!uri) {
            showToast('The clipboard holds no site link', { type: 'error' });
            return;
        }
        pair(uri);
    }, [pair, showToast]);

    return { pair, paste, pairing, accept: parsePairingText };
}
