/**
 * `taoapp://wc?uri=…` — the link a site opens on this phone to connect to the app. The
 * link that launched the app is read once the network is known; later ones as they come.
 * On a network where sites cannot connect, the link is answered with a toast, not dropped.
 */
import { useEffect } from 'react';
import { Linking } from 'react-native';
import { useToast } from '@/src/contexts/ToastContext';
import { DAPP_CONNECT_UNAVAILABLE_HERE } from '@/src/backendless/wording';
import { dappLinkAction } from '@/src/lib/walletconnect/dapp-protocol';
import { pairWithSite } from '@/src/lib/walletconnect/dapp-wallet-service';

/**
 * The launch link is read once per process. The host remounts with every network switch,
 * and `getInitialURL` keeps answering the same link: read again, it would pair a used URI.
 * Where sites cannot connect it is not used up — only said once — so a switch to a network
 * that has them still pairs it.
 */
let initialLinkRead = false;
let initialLinkRefused = false;
/**
 * Pairing URIs handed to WalletConnect. iOS can deliver the launch link both through
 * `getInitialURL` and as a `url` event; a URI pairs once, so the second delivery is dropped.
 * A pairing that failed lets its URI go, so a later tap of the same link tries again.
 */
const pairedUris = new Set<string>();

export function useDappDeepLinks(networkKnown: boolean, available: boolean): void {
    const { showToast } = useToast();

    useEffect(() => {
        if (!networkKnown) return;
        const handle = (url: string | null, initial = false) => {
            const action = dappLinkAction(url, available);
            if (action.kind === 'ignore') return;
            if (action.kind === 'unavailable') {
                if (initial && initialLinkRefused) return;
                if (initial) initialLinkRefused = true;
                showToast(DAPP_CONNECT_UNAVAILABLE_HERE, { type: 'error' });
                return;
            }
            if (pairedUris.has(action.uri)) return;
            pairedUris.add(action.uri);
            pairWithSite(action.uri, action.fromBrowser).catch(() => {
                pairedUris.delete(action.uri);
                showToast('Could not reach the site. Ask it for a new link.', { type: 'error' });
            });
        };
        if (!initialLinkRead) {
            if (available) initialLinkRead = true;
            void Linking.getInitialURL().then(
                url => handle(url ?? null, true),
                () => undefined
            );
        }
        const subscription = Linking.addEventListener('url', ({ url }) => handle(url));
        return () => subscription.remove();
    }, [networkKnown, available, showToast]);
}
