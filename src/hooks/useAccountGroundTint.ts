import { useMemo } from 'react';
import { useWallet } from '@/src/hooks/useWallet';
import { identiconHash, identiconTint } from '@/src/lib/identicon';
import { useTheme } from '@/src/theme';

/**
 * The colour an account's own screens (Wallet, Swap, Send) are washed with: its icon's, as its
 * page on the watch is; the app's accent with no account or an icon of greys.
 */
export function useAccountGroundTint(): string {
    const { colors } = useTheme();
    const address = useWallet().activeWallet?.address;
    return useMemo(
        () => identiconTint(identiconHash(address)) ?? colors.accent.primary,
        [address, colors.accent.primary]
    );
}
