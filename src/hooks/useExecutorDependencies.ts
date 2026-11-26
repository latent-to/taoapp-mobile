import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
/**
 * What `executePreparedStakingTransaction` signs, sends and watches with: the chain client,
 * the wallet, the monitor and the nonce journal, in one place. Every form that sends through
 * the executor takes them from here, so a swap and a basket buy are carried the same way.
 * Null until the chain client and the wallet are there.
 */
import { useContext, useMemo } from 'react';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useTransactionMonitor } from '@/src/contexts/TransactionMonitorContext';
import { encryptForMevShield } from '@/src/lib/mev-shield';
import { releaseNonce, reserveNonce } from '@/src/lib/pending-transactions';
import { submitViaRelay } from '@/src/lib/relay-client';
import type { PreparedStakingDependencies } from '@/src/lib/staking-executor';

export function useExecutorDependencies(): PreparedStakingDependencies | null {
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const {
        confirmAfterSubmit,
        watchExtrinsic,
        showConfirming,
        reportShieldOutcome,
        runSubmitWithConfirmingToast,
    } = useTransactionMonitor();
    return useMemo(
        () =>
            subtensor && wallet
                ? {
                      buildTransactionPayload: (address, method) =>
                          subtensor.buildTransactionPayload(
                              address,
                              method,
                              getTransactionSigningProfile(wallet.activeWallet)
                          ),
                      buildMevRelayTransactionPayload: (address, method) =>
                          subtensor.buildMevRelayTransactionPayload(
                              address,
                              method,
                              getTransactionSigningProfile(wallet.activeWallet)
                          ),
                      buildTransferMethod: subtensor.buildTransferMethod,
                      buildBatchAllMethod: subtensor.buildBatchAllMethod,
                      createTransactionIntent: wallet.createTransactionIntent,
                      submitSignedExtrinsic: subtensor.submitSignedExtrinsic,
                      confirmAfterSubmit,
                      watchExtrinsic,
                      showConfirming,
                      reportShieldOutcome,
                      getMevShieldNextKey: subtensor.getMevShieldNextKey,
                      getMevShieldNextKeyExpiry: subtensor.getMevShieldNextKeyExpiry,
                      // Priced by who signs it: a routed trade's in-app leaf signs as standard,
                      // whatever the account in view holds.
                      buildShieldInnerPayload: (address, method, nonce) =>
                          subtensor.buildShieldInnerPayload(
                              address,
                              method,
                              nonce,
                              address === wallet.activeWallet?.address
                                  ? getTransactionSigningProfile(wallet.activeWallet)
                                  : 'standard'
                          ),
                      buildShieldWrapperPayload: (address, method, nonce) =>
                          subtensor.buildShieldWrapperPayload(
                              address,
                              method,
                              nonce,
                              address === wallet.activeWallet?.address
                                  ? getTransactionSigningProfile(wallet.activeWallet)
                                  : 'standard'
                          ),
                      buildShieldWrapperMethod: subtensor.buildShieldWrapperMethod,
                      hashExtrinsic: subtensor.hashExtrinsic,
                      getAccountNonce: subtensor.getAccountNonce,
                      getBlockNumber: subtensor.getBlockNumber,
                      reserveNonce,
                      releaseNonce,
                      getBlockNumberForHash: subtensor.getBlockNumberForHash,
                      encryptForMevShield,
                      submitViaRelay,
                      runSubmitWithConfirmingToast,
                  }
                : null,
        [
            subtensor,
            wallet,
            confirmAfterSubmit,
            watchExtrinsic,
            showConfirming,
            reportShieldOutcome,
            runSubmitWithConfirmingToast,
        ]
    );
}
