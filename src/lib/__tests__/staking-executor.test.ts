import type { TransactionMethod, TransactionPayload } from '@/src/types/wallet';
import type { ExtrinsicMonitorOutcome } from '@/src/contexts/TransactionMonitorContext';
import type { RelaySubmissionResult } from '../relay-client';
import type { TransactionStory } from '../transaction-copy';
import { transactionValidityFromPayload } from '../pending-transactions';
import {
    ExtrinsicSubmissionUncertainError,
    type TransactionPublicationGuard,
} from '@/src/types/ledger';
import {
    executePreparedStakingTransaction,
    stakingSettlement,
    type ExecutePreparedStakingInput,
    type PreparedStakingDependencies,
} from '../staking-executor';
import { estimateFeeForMode, type SwapFeeSource } from '../swap/fee';
import { SubtensorWSClient } from '../subtensor-ws-client';

const method: TransactionMethod = { moduleName: 'SubtensorModule', callName: 'call', args: {} };
// Signed at block 100 with nonce 8: the relay's batch on an era of 32 (0x4400), the
// shielded trade on an era of 16 (0x4300) — so each books its nonce until 131 and 115.
const payload = {
    method: '0x01',
    nonce: '0x8',
    blockNumber: '0x64',
    era: '0x4400',
} as TransactionPayload;
const innerPayload = {
    method: '0x11',
    nonce: '0x8',
    blockNumber: '0x64',
    era: '0x4300',
} as TransactionPayload;
const wrapperPayload = { method: '0x22' } as TransactionPayload;
const wrapperMethod: TransactionMethod = {
    moduleName: 'MevShield',
    callName: 'submit_encrypted',
    args: {},
};
const signed = '0x0102';
const STORY: TransactionStory = {
    kind: 'swap',
    amount: { rao: 1_000_000_000n, unit: 'τ' },
    from: 'Available TAO',
    to: 'SN1',
};
/** Every toast about the trade opens its Activity row, named by the signed trade's hash. */
const INNER_ACTIVITY = { activity: '0xinner-hash' };

/** The intent's signers, kept addressable for assertions: the executor signs
 *  only through `createTransactionIntent`, so the fixture routes the familiar
 *  `signTransaction`/`signTransactionAs` mocks through one intent per call. */
type ExecutorTestDependencies = PreparedStakingDependencies & {
    signTransaction: jest.Mock;
    signTransactionAs: jest.Mock;
};

function dependencies(overrides: Partial<ExecutorTestDependencies> = {}): ExecutorTestDependencies {
    const signTransaction = (overrides.signTransaction ?? jest.fn(async () => signed)) as jest.Mock;
    const signTransactionAs = (overrides.signTransactionAs ??
        jest.fn(async () => '0xrelay-signed')) as jest.Mock;
    return {
        buildTransactionPayload: jest.fn(async () => payload),
        buildMevRelayTransactionPayload: jest.fn(async () => payload),
        buildTransferMethod: jest.fn(() => ({
            moduleName: 'Balances',
            callName: 'transfer_keep_alive',
            args: {},
        })),
        buildBatchAllMethod: jest.fn(() => ({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {},
        })),
        signTransaction,
        signTransactionAs,
        createTransactionIntent: jest.fn(() => ({ signTransaction, signTransactionAs })),
        submitSignedExtrinsic: jest.fn(async () => '0xhash'),
        confirmAfterSubmit: jest.fn(async (): Promise<ExtrinsicMonitorOutcome> => ({
            status: 'success',
            receipt: { blockHash: '0xdirect-block', extrinsicIndex: 4 },
            settlement: { verdict: 'confirmed', extrinsicIndex: 4 },
        })),
        // Both lookups land by default: the wrapper in block 100, the trade in the same one.
        watchExtrinsic: jest.fn(async () => ({
            status: 'included' as const,
            dispatchSuccess: true as const,
            blockNumber: 100,
        })),
        showConfirming: jest.fn(),
        reportShieldOutcome: jest.fn(),
        buildShieldInnerPayload: jest.fn(async () => innerPayload),
        buildShieldWrapperPayload: jest.fn(async () => wrapperPayload),
        buildShieldWrapperMethod: jest.fn(() => wrapperMethod),
        getAccountNonce: jest.fn(async () => 7),
        hashExtrinsic: jest.fn(() => '0xinner-hash'),
        getBlockNumber: jest.fn(async () => 100),
        getBlockNumberForHash: jest.fn(async () => 640),
        getMevShieldNextKey: jest.fn(async () => new Uint8Array([1])),
        // The key's window is `expiresAt - 1 = 101`; the head sits at 100 — the block
        // before the window — so the hold releases at once unless a test moves the head.
        getMevShieldNextKeyExpiry: jest.fn(async () => 102),
        pause: jest.fn(async () => undefined),
        encryptForMevShield: jest.fn(async () => new Uint8Array([2, 3])),
        submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => ({
            success: true,
            submissionId: 'submission',
            blockHash: 'block',
        })),
        runSubmitWithConfirmingToast: jest.fn(async params => params.submit()),
        reserveNonce: jest.fn(async () => undefined),
        releaseNonce: jest.fn(async () => undefined),
        ...overrides,
    };
}

/** Stands in for a deployed relay; the executor only ever reads these three fields. */
const TEST_RELAY = {
    url: 'https://relay.example/api/relay/submit',
    feeAddress: '5CGFafirkRFzQRRtRqEXXgmGH91wVbsKRfdGxuqAAQb8kLUi',
    feeRao: 210_000n,
};

describe('executePreparedStakingTransaction', () => {
    it('signs, submits and monitors the direct method', async () => {
        const deps = dependencies();
        const statuses: string[] = [];
        await expect(
            executePreparedStakingTransaction(
                {
                    address: 'account',
                    method,
                    mode: 'off',
                    relay: null,
                    personalRelay: null,
                    localWrapperSigner: true,
                    story: STORY,
                    onStatus: status => statuses.push(status),
                },
                deps
            )
        ).resolves.toEqual({
            status: 'included',
            relay: false,
            extrinsicHash: '0xinner-hash',
            inner: { blockHash: '0xdirect-block', extrinsicIndex: 4 },
        });
        expect(statuses).toEqual(['signing', 'submitting', 'accepted']);
        expect(deps.buildTransactionPayload).toHaveBeenCalledWith('account', method);
        expect(deps.confirmAfterSubmit).toHaveBeenCalledWith({
            extrinsicHash: '0xinner-hash',
            story: STORY,
            fromBlockNumber: transactionValidityFromPayload(payload).firstValidBlock,
        });
    });

    it.each(['failed', 'timeout'] as const)('returns direct monitor %s', async status => {
        const deps = dependencies({
            confirmAfterSubmit: jest.fn(async () =>
                status === 'failed' ? { status, message: 'failed' } : { status }
            ),
        });
        await expect(
            executePreparedStakingTransaction(
                {
                    address: 'account',
                    method,
                    mode: 'off',
                    relay: null,
                    personalRelay: null,
                    localWrapperSigner: true,
                    story: STORY,
                    onStatus: jest.fn(),
                },
                deps
            )
        ).resolves.toEqual({ status });
    });

    it('passes on whether the monitor actually saw the chain reject the trade', async () => {
        const plain = {
            address: 'account',
            method,
            mode: 'off' as const,
            relay: null,
            personalRelay: null,
            localWrapperSigner: true,
            story: STORY,
            onStatus: jest.fn(),
        };

        // Seen in a block and rejected: a verdict, and the journal can close on it.
        const rejected = dependencies({
            confirmAfterSubmit: jest.fn(async () => ({
                status: 'failed' as const,
                message: 'Slippage',
                landed: true as const,
                settlement: {
                    verdict: 'did_not_happen' as const,
                    blockNumber: 412,
                    extrinsicIndex: 3,
                },
            })),
        });
        const refusedHere = await executePreparedStakingTransaction(plain, rejected);
        expect(refusedHere).toEqual({
            status: 'failed',
            landed: true,
            // The chain's own words travel with the verdict, and so does where it sits.
            message: 'Slippage',
            landedAt: { blockNumber: 412, extrinsicIndex: 3 },
        });
        expect(stakingSettlement(refusedHere, 'swap')).toEqual({
            verdict: 'did_not_happen',
            reason: 'Slippage',
            blockNumber: 412,
            extrinsicIndex: 3,
        });

        // The socket dropped mid-poll. The monitor answers "failed" having seen nothing,
        // and marking that as a verdict would delete a journal entry for a trade that may
        // well be in the air.
        const lost = dependencies({
            confirmAfterSubmit: jest.fn(async () => ({
                status: 'failed' as const,
                message: 'Could not confirm',
            })),
        });
        await expect(executePreparedStakingTransaction(plain, lost)).resolves.toEqual({
            status: 'failed',
        });
    });

    it('wraps MEV fee and call in batch_all and reports inclusion, not finalization', async () => {
        const deps = dependencies();
        const statuses: string[] = [];
        await expect(
            executePreparedStakingTransaction(
                {
                    address: 'account',
                    method,
                    mode: 'external',
                    relay: TEST_RELAY,
                    personalRelay: null,
                    localWrapperSigner: true,
                    story: STORY,
                    onStatus: status => statuses.push(status),
                },
                deps
            )
        ).resolves.toEqual({
            status: 'included',
            relay: true,
            submissionId: 'submission',
            blockHash: 'block',
        });
        expect(deps.buildTransferMethod).toHaveBeenCalledWith({
            dest: TEST_RELAY.feeAddress,
            amount: TEST_RELAY.feeRao,
        });
        expect(deps.buildBatchAllMethod).toHaveBeenCalledWith([
            expect.objectContaining({ callName: 'transfer_keep_alive' }),
            method,
        ]);
        expect(statuses).toEqual(['signing', 'relay_encrypting', 'relay_submitting', 'verifying']);
    });

    it('signs a trade of several calls flat beside the payment, the batch its fee was priced on', async () => {
        const builders = SubtensorWSClient.prototype;
        const swap = (hotkey: string, amount: string) =>
            builders.buildSwapStakeLimitMethod({
                hotkey,
                originNetuid: 1,
                destinationNetuid: 2,
                amount,
                limitPrice: '5',
                allowPartial: false,
            });
        const first = swap('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', '9007199254740993');
        const second = swap('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty', '2');
        const trade = builders.buildBatchAllMethod([first, second]);
        const deps = dependencies({
            buildTransferMethod: builders.buildTransferMethod,
            buildBatchAllMethod: builders.buildBatchAllMethod,
        });

        await executePreparedStakingTransaction(
            {
                address: 'account',
                method: trade,
                mode: 'external',
                relay: TEST_RELAY,
                personalRelay: null,
                localWrapperSigner: true,
                story: STORY,
                onStatus: () => undefined,
            },
            deps
        );

        const signedMethod = (deps.buildMevRelayTransactionPayload as jest.Mock).mock.calls[0][1];
        expect(signedMethod).toEqual({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {
                calls: [
                    builders.buildTransferMethod({
                        dest: TEST_RELAY.feeAddress,
                        amount: TEST_RELAY.feeRao,
                    }),
                    first,
                    second,
                ],
            },
        });

        const estimateFeeRao = jest.fn(async (_address: string, _method: TransactionMethod) => 1n);
        await estimateFeeForMode(
            {
                estimateFeeRao,
                buildTransferMethod: builders.buildTransferMethod,
                buildBatchAllMethod: builders.buildBatchAllMethod,
            } as unknown as SwapFeeSource,
            { address: 'account', method: trade, mode: 'external', relay: TEST_RELAY }
        );
        expect(estimateFeeRao.mock.calls[0][1]).toEqual(signedMethod);
    });

    it('signs the trade as it stands for a relay that charges nothing', async () => {
        const builders = SubtensorWSClient.prototype;
        const trade = builders.buildBatchAllMethod([method, method]);
        const deps = dependencies({
            buildTransferMethod: builders.buildTransferMethod,
            buildBatchAllMethod: builders.buildBatchAllMethod,
        });

        await executePreparedStakingTransaction(
            {
                address: 'account',
                method: trade,
                mode: 'external',
                relay: { ...TEST_RELAY, feeRao: 0n },
                personalRelay: null,
                localWrapperSigner: true,
                story: STORY,
                onStatus: () => undefined,
            },
            deps
        );

        expect(deps.buildMevRelayTransactionPayload).toHaveBeenCalledWith('account', trade);
    });

    it('returns failed when relay submission fails', async () => {
        const deps = dependencies({
            submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => ({
                success: false,
                refused: true,
                error: 'relay failed',
            })),
        });
        await expect(
            executePreparedStakingTransaction(
                {
                    address: 'account',
                    method,
                    mode: 'external',
                    relay: TEST_RELAY,
                    personalRelay: null,
                    localWrapperSigner: true,
                    story: STORY,
                    onStatus: jest.fn(),
                },
                deps
            )
        ).resolves.toEqual({ status: 'failed', refused: true });
    });

    it('says nothing is known when the relay proves no inclusion', async () => {
        const deps = dependencies({
            submitViaRelay: jest.fn(
                async () =>
                    ({
                        success: true,
                        submissionId: 'submission',
                    }) as RelaySubmissionResult
            ),
        });
        await expect(
            executePreparedStakingTransaction(
                {
                    address: 'account',
                    method,
                    mode: 'external',
                    relay: TEST_RELAY,
                    personalRelay: null,
                    localWrapperSigner: true,
                    story: STORY,
                    onStatus: jest.fn(),
                },
                deps
            )
            // A receipt with no block to look in is not proof the trade failed: the
            // envelope may have gone out. Reported as a failure it would leave the confirming
            // toast spinning and invite a second copy of a trade that may have landed.
        ).resolves.toEqual({ status: 'shield_missed', outcome: { status: 'undetermined' } });
        // No journal hook here, so no row to open: the verdict carries no way to Activity.
        expect(deps.reportShieldOutcome).toHaveBeenCalledWith(
            { status: 'undetermined' },
            STORY,
            {}
        );
    });
});

/**
 * MEV Shield with no relay: the user signs both extrinsics themselves.
 *
 * What these lock down is the part the chain will not forgive — the nonce order, the era
 * ceiling, and giving up before the second signature when the key is about to rotate.
 */
describe('executePreparedStakingTransaction — on-chain shield', () => {
    function shieldInput(overrides: Partial<ExecutePreparedStakingInput> = {}) {
        return {
            address: 'account',
            method,
            mode: 'direct' as const,
            relay: null,
            personalRelay: null,
            localWrapperSigner: true,
            story: STORY,
            onStatus: jest.fn(),
            // The caller writes the journal entry, as the swap and the basket do.
            onBeforeSubmit: jest.fn(async () => undefined),
            ...overrides,
        };
    }

    it('signs the inner one nonce ahead of the wrapper', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(shieldInput(), deps);

        // The author includes the decrypted inner after the wrapper in the same block, so
        // the wrapper must hold the current nonce and the inner the next one.
        expect(deps.getAccountNonce).toHaveBeenCalledTimes(1);
        expect(deps.buildShieldInnerPayload).toHaveBeenCalledWith('account', method, 8);
        expect(deps.buildShieldWrapperPayload).toHaveBeenCalledWith('account', wrapperMethod, 7);
    });

    it('signs the inner and the wrapper under ONE consented intent', async () => {
        // One transaction to the person is one consent: a prompt inside the
        // wrapper's block-window race would burn the window and re-ask on
        // every retry. Both signatures must come from the same intent, opened
        // before anything is signed, and an in-app signer is never
        // device-confirmed.
        const deps = dependencies();
        await executePreparedStakingTransaction(shieldInput(), deps);

        expect(deps.createTransactionIntent).toHaveBeenCalledTimes(1);
        expect(deps.createTransactionIntent).toHaveBeenCalledWith({ deviceConfirmed: false });
        expect(deps.signTransaction).toHaveBeenCalledTimes(2);
        expect(
            (deps.createTransactionIntent as jest.Mock).mock.invocationCallOrder[0]
        ).toBeLessThan(deps.signTransaction.mock.invocationCallOrder[0]);
    });

    it('says where the trade itself landed, so what it did can be read back', async () => {
        const deps = dependencies({
            watchExtrinsic: jest
                .fn()
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 100,
                    blockHash: '0xwrapper-block',
                    extrinsicIndex: 3,
                })
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 100,
                    blockHash: '0xwrapper-block',
                    extrinsicIndex: 4,
                }),
        });
        const outcome = await executePreparedStakingTransaction(shieldInput(), deps);
        // The decrypted trade, not its courier: index 4, the extrinsic after the wrapper.
        expect(outcome).toEqual({
            status: 'included',
            relay: false,
            extrinsicHash: '0xinner-hash',
            inner: { blockHash: '0xwrapper-block', extrinsicIndex: 4, blockNumber: 100 },
        });
    });

    it('carries no receipt when the lookup could not say where the trade is', async () => {
        const outcome = await executePreparedStakingTransaction(shieldInput(), dependencies());
        expect(outcome).toEqual({
            status: 'included',
            relay: false,
            extrinsicHash: '0xinner-hash',
            inner: undefined,
        });
    });

    it('walks the trade through every step the screen shows', async () => {
        const deps = dependencies();
        const onStatus = jest.fn();
        await executePreparedStakingTransaction(shieldInput({ onStatus }), deps);

        expect(onStatus.mock.calls.map(([status]) => status)).toEqual([
            'signing',
            'relay_encrypting',
            'signing_wrapper',
            'submitting',
            'accepted',
            'verifying',
        ]);
    });

    it('says it is confirming the swap while the two lookups run, as every delivery does', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(shieldInput(), deps);

        expect(deps.showConfirming).toHaveBeenCalledWith(STORY, INNER_ACTIVITY);
        // Put up before the verdict, which replaces it.
        expect((deps.showConfirming as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
            (deps.reportShieldOutcome as jest.Mock).mock.invocationCallOrder[0]
        );
    });

    describe('the nonce the trade holds out of the pool’s sight', () => {
        it('is booked from the signed trade before the wrapper leaves, and freed by the verdict', async () => {
            const order: string[] = [];
            const deps = dependencies({
                reserveNonce: jest.fn(async () => {
                    order.push('reserve');
                }),
                submitSignedExtrinsic: jest.fn(async () => {
                    order.push('submit');
                    return '0xhash';
                }),
                reportShieldOutcome: jest.fn(() => {
                    order.push('verdict');
                }),
                releaseNonce: jest.fn(async () => {
                    order.push('release');
                }),
            });
            await executePreparedStakingTransaction(shieldInput(), deps);

            // Nonce 8 signed at block 100 on an era of 16: valid through block 115.
            expect(deps.reserveNonce).toHaveBeenCalledWith({
                address: 'account',
                nonce: 8,
                lastValidBlock: 115,
            });
            expect(order).toEqual(['reserve', 'submit', 'verdict', 'release']);
            expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
        });

        it('is freed by a "did not happen" verdict as well — an answer is an answer', async () => {
            // The wrapper landed, the trade was not in its block: the swap did not happen.
            const deps = dependencies({
                watchExtrinsic: jest
                    .fn()
                    .mockResolvedValueOnce({
                        status: 'included',
                        dispatchSuccess: true,
                        blockNumber: 100,
                    })
                    .mockResolvedValueOnce({ status: 'absent' }),
            });
            await executePreparedStakingTransaction(shieldInput(), deps);
            expect(deps.reportShieldOutcome).toHaveBeenCalledWith(
                { status: 'wrapper_landed_trade_did_not' },
                STORY,
                INNER_ACTIVITY
            );
            expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
        });

        it('never lets a failed clean-up stand in for the verdict', async () => {
            const deps = dependencies({
                releaseNonce: jest.fn(async () => {
                    throw new Error('storage full');
                }),
            });
            await expect(executePreparedStakingTransaction(shieldInput(), deps)).resolves.toEqual({
                status: 'included',
                relay: false,
                extrinsicHash: '0xinner-hash',
            });
        });

        it('is kept when nothing could be learned — the trade may still land', async () => {
            const deps = dependencies({
                watchExtrinsic: jest.fn(async () => ({ status: 'unknown' as const })),
            });
            await executePreparedStakingTransaction(shieldInput(), deps);
            expect(deps.reportShieldOutcome).toHaveBeenCalledWith(
                { status: 'undetermined' },
                STORY,
                INNER_ACTIVITY
            );
            expect(deps.releaseNonce).not.toHaveBeenCalled();
        });

        it('stops the send when the booking cannot be written', async () => {
            const deps = dependencies({
                reserveNonce: jest.fn(async () => {
                    throw new Error('storage full');
                }),
            });
            await expect(executePreparedStakingTransaction(shieldInput(), deps)).rejects.toThrow(
                'storage full'
            );
            expect(deps.submitSignedExtrinsic).not.toHaveBeenCalled();
        });

        it('is let go when the trade never left the device', async () => {
            const deps = dependencies({
                signTransaction: jest
                    .fn()
                    .mockResolvedValueOnce(signed)
                    .mockRejectedValueOnce(new Error('cancelled')),
            });
            await expect(executePreparedStakingTransaction(shieldInput(), deps)).rejects.toThrow(
                'cancelled'
            );
            expect(deps.submitSignedExtrinsic).not.toHaveBeenCalled();
            expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
        });

        it('is kept once the wrapper was handed to the node, whatever the call says', async () => {
            const deps = dependencies({
                submitSignedExtrinsic: jest.fn(async () => {
                    throw new Error('socket closed');
                }),
            });
            await expect(executePreparedStakingTransaction(shieldInput(), deps)).rejects.toThrow(
                'socket closed'
            );
            // The node may have taken it: only the chain can free the number now.
            expect(deps.releaseNonce).not.toHaveBeenCalled();
        });

        it('is let go when the node itself turns the wrapper down', async () => {
            const deps = dependencies({
                submitSignedExtrinsic: jest.fn(async () => {
                    throw new Error('RPC Error: Invalid Transaction (1010)');
                }),
            });
            await expect(executePreparedStakingTransaction(shieldInput(), deps)).rejects.toThrow(
                '1010'
            );
            // An answer, not a silence: nothing of ours is in the pool.
            expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
        });

        it('is kept when the node says the wrapper is already in its pool', async () => {
            const deps = dependencies({
                submitSignedExtrinsic: jest.fn(async () => {
                    throw new Error('RPC Error: Transaction Already Imported (1013)');
                }),
            });
            await expect(executePreparedStakingTransaction(shieldInput(), deps)).rejects.toThrow(
                '1013'
            );
            expect(deps.releaseNonce).not.toHaveBeenCalled();
        });

        it('is booked for a trade the relay carries, and let go when the relay refuses it', async () => {
            const deps = dependencies({
                submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => ({
                    success: false,
                    refused: true,
                    error: 'busy',
                })),
            });
            await executePreparedStakingTransaction(
                shieldInput({ mode: 'external', relay: TEST_RELAY }),
                deps
            );
            // The relay's batch: nonce 8 at block 100 on an era of 32, valid through 131.
            expect(deps.reserveNonce).toHaveBeenCalledWith({
                address: 'account',
                nonce: 8,
                lastValidBlock: 131,
            });
            expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
        });

        it('is kept when the relay never answers', async () => {
            const deps = dependencies({
                submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => {
                    throw new Error('timeout');
                }),
            });
            await executePreparedStakingTransaction(
                shieldInput({ mode: 'external', relay: TEST_RELAY }),
                deps
            );
            expect(deps.releaseNonce).not.toHaveBeenCalled();
        });
    });

    it('never broadcasts the inner extrinsic, only the wrapper', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(shieldInput(), deps);

        expect(deps.submitSignedExtrinsic).toHaveBeenCalledTimes(1);
        expect(deps.buildTransactionPayload).not.toHaveBeenCalled();
        expect(deps.buildMevRelayTransactionPayload).not.toHaveBeenCalled();
        // No relay means no fee transfer and nothing to batch.
        expect(deps.buildTransferMethod).not.toHaveBeenCalled();
        expect(deps.submitViaRelay).not.toHaveBeenCalled();
    });

    it('writes down both hashes, because they answer different questions', async () => {
        const deps = dependencies();
        const onSubmitted = jest.fn();
        await expect(
            executePreparedStakingTransaction(shieldInput({ onSubmitted }), deps)
        ).resolves.toEqual({ status: 'included', relay: false, extrinsicHash: '0xinner-hash' });

        // The trade's hash says whether it ran; the wrapper's says whether anything was
        // charged for trying. A resumed session needs both to say either.
        expect(onSubmitted).toHaveBeenCalledWith({
            extrinsicHash: '0xinner-hash',
            wrapperHash: '0xhash',
            bookedNonce: 8,
        });
    });

    it('looks for the trade in the block the wrapper landed in, not from the head', async () => {
        const deps = dependencies({
            watchExtrinsic: jest
                .fn()
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 512,
                })
                .mockResolvedValueOnce({ status: 'included', dispatchSuccess: true }),
        });
        await executePreparedStakingTransaction(shieldInput(), deps);

        const [wrapperLookup, innerLookup] = (deps.watchExtrinsic as jest.Mock).mock.calls;
        expect(wrapperLookup[0]).toMatchObject({ extrinsicHash: '0xhash' });
        // The author puts the decrypted trade in the wrapper's own block; there is nowhere
        // else for it to be, and starting from the head can miss it entirely.
        expect(innerLookup[0]).toMatchObject({
            extrinsicHash: '0xinner-hash',
            fromBlockNumber: 512,
        });
    });

    it('does not look for a trade the wrapper never carried', async () => {
        const deps = dependencies({
            watchExtrinsic: jest.fn(async () => ({ status: 'absent' as const })),
        });
        await executePreparedStakingTransaction(shieldInput(), deps);

        expect(deps.watchExtrinsic).toHaveBeenCalledTimes(1);
    });

    it('holds the signed wrapper until the block before its window is sealed', async () => {
        // Window = 103. The head walks 100 → 101 → 102 during the hold; the wrapper goes
        // out only once 102 — the block whose author must not see it — is sealed.
        const heads = [100, 100, 101, 102];
        const deps = dependencies({
            getMevShieldNextKeyExpiry: jest.fn(async () => 104),
            getBlockNumber: jest.fn(async () => heads.shift() ?? 102),
        });
        await executePreparedStakingTransaction(shieldInput(), deps);

        expect(deps.submitSignedExtrinsic).toHaveBeenCalledTimes(1);
        expect((deps.pause as jest.Mock).mock.calls.length).toBeGreaterThan(0);
    });

    it('does not send a wrapper whose window has already been produced', async () => {
        // The head is already at the window: every attempt aborts before submission —
        // nothing leaves, nothing is charged, and the booking is handed back.
        const deps = dependencies({
            getMevShieldNextKeyExpiry: jest.fn(async () => 102),
            getBlockNumber: jest.fn(async () => 101),
        });
        const outcome = await executePreparedStakingTransaction(shieldInput(), deps);

        expect(outcome).toEqual({
            status: 'shield_missed',
            outcome: { status: 'wrapper_never_landed' },
        });
        expect(deps.submitSignedExtrinsic).not.toHaveBeenCalled();
        expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
    });

    it("links a missed window's verdict to Activity only once the journal holds the trade", async () => {
        // Nothing signed, nothing written: the verdict has no row to open.
        const unwritten = dependencies({
            getMevShieldNextKeyExpiry: jest.fn(async () => 102),
            getBlockNumber: jest.fn(async () => 101),
        });
        await executePreparedStakingTransaction(
            shieldInput({ onBeforeSubmit: jest.fn(async () => undefined) }),
            unwritten
        );
        expect(unwritten.reportShieldOutcome).toHaveBeenCalledWith(
            { status: 'wrapper_never_landed' },
            STORY,
            {}
        );

        // Written before the hold, then every window passed during it: the row exists.
        const heads = [100, 102, 100, 102, 100, 102];
        const written = dependencies({
            getBlockNumber: jest.fn(async () => heads.shift() ?? 102),
        });
        const onBeforeSubmit = jest.fn(async () => undefined);
        await executePreparedStakingTransaction(shieldInput({ onBeforeSubmit }), written);
        expect(onBeforeSubmit).toHaveBeenCalled();
        expect(written.submitSignedExtrinsic).not.toHaveBeenCalled();
        expect(written.reportShieldOutcome).toHaveBeenCalledWith(
            { status: 'wrapper_never_landed' },
            STORY,
            INNER_ACTIVITY
        );
    });

    it("links the relay's Confirming toast only when this device wrote the journal entry first", async () => {
        const journalled = dependencies();
        await executePreparedStakingTransaction(
            shieldInput({
                mode: 'external',
                relay: TEST_RELAY,
                onBeforeSubmit: jest.fn(async () => undefined),
            }),
            journalled
        );
        expect(journalled.runSubmitWithConfirmingToast).toHaveBeenCalledWith(
            expect.objectContaining(INNER_ACTIVITY)
        );

        const unjournalled = dependencies();
        await executePreparedStakingTransaction(
            shieldInput({ mode: 'external', relay: TEST_RELAY, onBeforeSubmit: undefined }),
            unjournalled
        );
        expect(
            (unjournalled.runSubmitWithConfirmingToast as jest.Mock).mock.calls[0][0]
        ).not.toHaveProperty('activity');
        // Nor does its verdict: no row of this device's to open.
        expect(unjournalled.reportShieldOutcome).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'executed' }),
            STORY,
            {}
        );
    });

    it('re-encrypts with the fresh key when the hold overran the window', async () => {
        // The head jumps past the window during the hold — once. The retry reads the key
        // again and the second attempt goes out.
        const heads = [100, 102, 100, 100];
        const deps = dependencies({
            getBlockNumber: jest.fn(async () => heads.shift() ?? 100),
        });
        await executePreparedStakingTransaction(shieldInput(), deps);

        expect(deps.getMevShieldNextKey).toHaveBeenCalledTimes(2);
        expect(deps.submitSignedExtrinsic).toHaveBeenCalledTimes(1);
    });

    it('writes the journal before the wrapper can leave, once per attempt', async () => {
        const order: string[] = [];
        const heads = [100, 102, 100, 100];
        const deps = dependencies({
            getBlockNumber: jest.fn(async () => heads.shift() ?? 100),
            submitSignedExtrinsic: jest.fn(async () => {
                order.push('submit');
                return '0xhash';
            }),
        });
        const onBeforeSubmit = jest.fn(async () => {
            order.push('journal');
        });
        await executePreparedStakingTransaction(shieldInput({ onBeforeSubmit }), deps);

        // The retry re-signed a new envelope, and each one was written down first.
        expect(onBeforeSubmit).toHaveBeenCalledTimes(2);
        expect(order).toEqual(['journal', 'journal', 'submit']);
        expect(onBeforeSubmit).toHaveBeenLastCalledWith(
            expect.objectContaining({ extrinsicHash: '0xinner-hash', bookedNonce: 8 })
        );
    });

    it('takes the pre-written entry back when nothing ever left the device', async () => {
        const deps = dependencies({
            getMevShieldNextKeyExpiry: jest.fn(async () => 102),
            getBlockNumber: jest.fn(async () => 101),
        });
        const onRejected = jest.fn();
        const outcome = await executePreparedStakingTransaction(shieldInput({ onRejected }), deps);

        // A verdict, not a take-back: the caller settles the pre-written entry with it, and
        // Activity keeps the words the form says.
        expect(onRejected).not.toHaveBeenCalled();
        expect(stakingSettlement(outcome, 'swap')).toEqual({
            verdict: 'did_not_happen',
            reason: 'The encrypted swap never reached a block, so it did not happen and nothing was charged. You can try again.',
        });
    });

    it('does not wait forever on a head that stopped advancing', async () => {
        // The node answers, but its head is frozen two short of the window: past the
        // poll ceiling every attempt is a missed window — nothing sent, booking back.
        const deps = dependencies({
            getMevShieldNextKeyExpiry: jest.fn(async () => 105),
            getBlockNumber: jest.fn(async () => 100),
        });
        const outcome = await executePreparedStakingTransaction(shieldInput(), deps);

        expect(outcome).toEqual({
            status: 'shield_missed',
            outcome: { status: 'wrapper_never_landed' },
        });
        expect(deps.submitSignedExtrinsic).not.toHaveBeenCalled();
        expect(deps.releaseNonce).toHaveBeenCalledWith('account', 8);
    });

    it('gives a remote signer one attempt: it cannot make the window twice', async () => {
        const deps = dependencies({
            getMevShieldNextKeyExpiry: jest.fn(async () => 102),
            getBlockNumber: jest.fn(async () => 101),
        });
        await executePreparedStakingTransaction(shieldInput({ localWrapperSigner: false }), deps);

        expect(deps.getMevShieldNextKey).toHaveBeenCalledTimes(1);
    });

    it('separates a wrapper that never landed from one that landed uselessly', async () => {
        const neverLanded = dependencies({
            watchExtrinsic: jest.fn(async () => ({ status: 'absent' as const })),
        });
        await expect(
            executePreparedStakingTransaction(shieldInput(), neverLanded)
        ).resolves.toEqual({
            status: 'shield_missed',
            outcome: { status: 'wrapper_never_landed' },
        });

        const landedUselessly = dependencies({
            watchExtrinsic: jest
                .fn()
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 100,
                })
                .mockResolvedValueOnce({ status: 'absent' }),
        });
        await expect(
            executePreparedStakingTransaction(shieldInput(), landedUselessly)
        ).resolves.toEqual({
            status: 'shield_missed',
            outcome: { status: 'wrapper_landed_trade_did_not' },
        });
    });

    it('carries the chain error’s name, so the form can say what it means', async () => {
        const deps = dependencies({
            watchExtrinsic: jest
                .fn()
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 100,
                })
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: false,
                    message: 'Amount too low',
                    errorName: 'AmountTooLow',
                }),
        });
        await expect(executePreparedStakingTransaction(shieldInput(), deps)).resolves.toEqual({
            status: 'failed',
            landed: true,
            message: 'Amount too low',
            errorName: 'AmountTooLow',
        });
    });

    it('reports a trade that ran and was rejected as a plain failure', async () => {
        const deps = dependencies({
            watchExtrinsic: jest
                .fn()
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 100,
                })
                .mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: false,
                    message: 'Slippage exceeded',
                }),
        });
        await expect(executePreparedStakingTransaction(shieldInput(), deps)).resolves.toEqual({
            status: 'failed',
            // The chain saw it: a verdict the journal can close on, unlike a refusal.
            landed: true,
            message: 'Slippage exceeded',
        });
        // The chain's own words, not ours: the user can act on a slippage error.
        expect(deps.reportShieldOutcome).toHaveBeenCalledWith(
            { status: 'trade_failed', message: 'Slippage exceeded' },
            STORY,
            INNER_ACTIVITY
        );
    });

    it('takes the relay route when the mode says so, whatever else is passed', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(
            shieldInput({ mode: 'external', relay: TEST_RELAY }),
            deps
        );

        expect(deps.submitViaRelay).toHaveBeenCalled();
        expect(deps.buildShieldInnerPayload).not.toHaveBeenCalled();
    });

    it('does not call the relay receipt a confirmed swap', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(
            shieldInput({ mode: 'external', relay: TEST_RELAY }),
            deps
        );

        // The receipt proves the envelope arrived. "Swap confirmed" is the chain's to say,
        // through reportShieldOutcome, once the trade inside has been seen.
        expect(deps.runSubmitWithConfirmingToast).toHaveBeenCalledWith(
            expect.objectContaining({ story: STORY })
        );
        expect(deps.reportShieldOutcome).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'executed' }),
            STORY,
            INNER_ACTIVITY
        );
    });

    it('looks for the trade in the block the relay named', async () => {
        const deps = dependencies({
            submitViaRelay: jest.fn(async () => ({
                success: true as const,
                submissionId: 'submission',
                blockHash: 'block',
                includedInBlock: 640,
            })),
        });
        await executePreparedStakingTransaction(
            shieldInput({ mode: 'external', relay: TEST_RELAY }),
            deps
        );

        expect(deps.watchExtrinsic).toHaveBeenCalledWith(
            expect.objectContaining({ fromBlockNumber: 640, blockWindow: 3 })
        );
        expect(deps.getBlockNumberForHash).not.toHaveBeenCalled();
    });

    it('says where the trade the relay carried landed', async () => {
        const deps = dependencies({
            submitViaRelay: jest.fn(async () => ({
                success: true as const,
                submissionId: 'submission',
                blockHash: 'block',
                includedInBlock: 640,
            })),
            watchExtrinsic: jest.fn(async () => ({
                status: 'included' as const,
                dispatchSuccess: true as const,
                blockNumber: 640,
                blockHash: '0xblock-640',
                extrinsicIndex: 9,
            })),
        });
        const outcome = await executePreparedStakingTransaction(
            shieldInput({ mode: 'external', relay: TEST_RELAY }),
            deps
        );
        expect(outcome).toEqual({
            status: 'included',
            relay: true,
            submissionId: 'submission',
            blockHash: 'block',
            inner: { blockHash: '0xblock-640', extrinsicIndex: 9, blockNumber: 640 },
        });
    });

    it('resolves the block from the hash when the relay gives no number', async () => {
        const deps = dependencies({
            getBlockNumberForHash: jest.fn(async () => 641),
        });
        await executePreparedStakingTransaction(
            shieldInput({ mode: 'external', relay: TEST_RELAY }),
            deps
        );

        expect(deps.getBlockNumberForHash).toHaveBeenCalledWith('block');
        expect(deps.watchExtrinsic).toHaveBeenCalledWith(
            expect.objectContaining({ fromBlockNumber: 641, blockWindow: 3 })
        );
    });

    it.each([
        ['the node cannot place the block', jest.fn(async () => null)],
        [
            'the lookup itself fails',
            jest.fn(async () => {
                throw new Error('rpc down');
            }),
        ],
    ])('says nothing is known when %s', async (_label, getBlockNumberForHash) => {
        // The head taken before the relay call is not a substitute: encrypting and waiting
        // on the relay take blocks of their own, and scanning from there can look straight
        // past a trade that has landed. Nothing known is said as nothing known — the
        // journal keeps the entry and the resume pass settles it.
        const deps = dependencies({ getBlockNumberForHash });
        await expect(
            executePreparedStakingTransaction(
                shieldInput({ mode: 'external', relay: TEST_RELAY }),
                deps
            )
        ).resolves.toEqual({ status: 'shield_missed', outcome: { status: 'undetermined' } });

        expect(deps.watchExtrinsic).not.toHaveBeenCalled();
        expect(deps.reportShieldOutcome).toHaveBeenCalledWith(
            { status: 'undetermined' },
            STORY,
            INNER_ACTIVITY
        );
    });

    it('takes the journal entry back when the relay refuses the envelope', async () => {
        const deps = dependencies({
            submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => ({
                success: false,
                refused: true,
                error: 'busy',
            })),
        });
        const onBeforeSubmit = jest.fn(async () => undefined);
        const onRejected = jest.fn();
        await expect(
            executePreparedStakingTransaction(
                shieldInput({ mode: 'external', relay: TEST_RELAY, onBeforeSubmit, onRejected }),
                deps
            )
        ).resolves.toEqual({ status: 'failed', refused: true });

        // Announced before the relay was asked (so a kill mid-request is recoverable),
        // taken back once the relay said no: nothing left the device.
        // Marked encrypted: the relay signs its own envelope, so there is no wrapper hash
        // to record, and without the flag the journal would judge it as a plain swap.
        expect(onBeforeSubmit).toHaveBeenCalledWith({
            extrinsicHash: '0xinner-hash',
            shielded: true,
            bookedNonce: 8,
            blockNumberAtSubmit: 100,
            signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 131 },
        });
        // The relay's no is a verdict the caller settles, in the form's own words.
        expect(onRejected).not.toHaveBeenCalled();
        expect(stakingSettlement({ status: 'failed', refused: true }, 'swap')).toEqual({
            verdict: 'did_not_happen',
            reason: 'The relay turned this swap down. Nothing was sent — try again.',
        });
    });

    it('takes the journal entry back when the envelope cannot be built', async () => {
        // Nothing was sent, so the entry announced a moment earlier must not outlive the
        // attempt and resurface as a swap nobody could confirm.
        const onRejected = jest.fn();
        const deps = dependencies({
            encryptForMevShield: jest.fn(async () => {
                throw new Error('no key');
            }),
        });
        await expect(
            executePreparedStakingTransaction(
                shieldInput({ mode: 'external', relay: TEST_RELAY, onRejected }),
                deps
            )
        ).rejects.toThrow('no key');
        expect(onRejected).toHaveBeenCalledWith({ extrinsicHash: '0xinner-hash' });
        expect(deps.submitViaRelay).not.toHaveBeenCalled();
    });

    it('keeps the journal entry when the relay never answers', async () => {
        // The client turns a dead request into `refused: false`: the envelope may have
        // been delivered, so the record stays and the chain is asked later.
        const deps = dependencies({
            submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => ({
                success: false,
                refused: false,
                error: 'Could not reach the relay.',
            })),
        });
        const onRejected = jest.fn();
        await expect(
            executePreparedStakingTransaction(
                shieldInput({ mode: 'external', relay: TEST_RELAY, onRejected }),
                deps
            )
        ).resolves.toEqual({ status: 'shield_missed', outcome: { status: 'undetermined' } });

        // The envelope may have arrived before the socket died; only the chain can tell.
        expect(onRejected).not.toHaveBeenCalled();
    });

    it('refuses the external mode on a network with no relay instead of falling back', async () => {
        const deps = dependencies();
        // Silently submitting this in the clear would leave the user believing an
        // unprotected trade was shielded.
        await expect(
            executePreparedStakingTransaction(shieldInput({ mode: 'external' }), deps)
        ).rejects.toThrow('no relay');
        expect(deps.signTransaction).not.toHaveBeenCalled();
    });
});

/**
 * Personal relay: the trade and its courier are signed by two different accounts of the
 * user's own. The nonce rule flips because of that, which is the part worth locking down.
 */
describe('executePreparedStakingTransaction — personal relay', () => {
    const PERSONAL_RELAY = { walletId: 'relay-wallet', address: 'relay-account' };

    function personalInput(overrides: Partial<ExecutePreparedStakingInput> = {}) {
        return {
            address: 'account',
            method,
            mode: 'personal' as const,
            relay: null,
            personalRelay: PERSONAL_RELAY,
            localWrapperSigner: true,
            story: STORY,
            onStatus: jest.fn(),
            ...overrides,
        };
    }

    it('leaves the trade on the current nonce and lets the relay carry its own', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(personalInput(), deps);

        // Nothing to step over: the wrapper is a different account's extrinsic.
        expect(deps.buildShieldInnerPayload).toHaveBeenCalledWith('account', method, 7);
        expect(deps.buildShieldWrapperPayload).toHaveBeenCalledWith(
            'relay-account',
            wrapperMethod,
            undefined
        );
    });

    it('signs the wrapper as the relay account and the trade as the trader', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(personalInput(), deps);

        expect(deps.signTransaction).toHaveBeenCalledTimes(1);
        expect(deps.signTransactionAs).toHaveBeenCalledWith('relay-wallet', wrapperPayload);
        expect(deps.submitSignedExtrinsic).toHaveBeenCalledWith('0xrelay-signed');
    });

    it('signs a relay account that is the trading account exactly as direct', async () => {
        const deps = dependencies();
        await executePreparedStakingTransaction(
            personalInput({
                personalRelay: { walletId: 'same', address: 'account' },
                localWrapperSigner: true,
            }),
            deps
        );

        // One account signs both: the wrapper takes the current nonce, the trade the next.
        expect(deps.buildShieldInnerPayload).toHaveBeenCalledWith('account', method, 8);
        expect(deps.buildShieldWrapperPayload).toHaveBeenCalledWith('account', wrapperMethod, 7);
        expect(deps.signTransaction).toHaveBeenCalledTimes(2);
        expect(deps.signTransactionAs).not.toHaveBeenCalled();
    });

    it('refuses personal mode with no relay account configured', async () => {
        const deps = dependencies();
        await expect(
            executePreparedStakingTransaction(personalInput({ personalRelay: null }), deps)
        ).rejects.toThrow('No relay account');
    });
});

describe('executePreparedStakingTransaction — the point of no return', () => {
    function input(overrides: Partial<ExecutePreparedStakingInput> = {}) {
        return {
            address: 'account',
            method,
            mode: 'direct' as const,
            relay: null,
            personalRelay: null,
            localWrapperSigner: true,
            story: STORY,
            onStatus: jest.fn(),
            onHandedOff: jest.fn(),
            ...overrides,
        };
    }

    it('is not reached when the connection drops while the shield holds its envelope', async () => {
        // The first read dates the envelope; the second is the hold's, and the socket is gone.
        const deps = dependencies({
            getBlockNumber: jest
                .fn()
                .mockResolvedValueOnce(100)
                .mockRejectedValueOnce(new Error('WebSocket connection closed')),
        });
        const run = input();
        await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow(
            'WebSocket connection closed'
        );
        // The screen said "submitting" during the hold, and still nothing left the device.
        expect(run.onStatus).toHaveBeenCalledWith('submitting');
        expect(run.onHandedOff).not.toHaveBeenCalled();
        expect(deps.submitSignedExtrinsic).not.toHaveBeenCalled();
    });

    it('is reached just before the shielded wrapper goes to the node', async () => {
        const run = input();
        const deps = dependencies({
            submitSignedExtrinsic: jest.fn(async () => {
                expect(run.onHandedOff).toHaveBeenCalledTimes(1);
                return '0xhash';
            }),
        });
        await executePreparedStakingTransaction(run, deps);
        expect(deps.submitSignedExtrinsic).toHaveBeenCalled();
    });

    it('is reached just before the relay is asked to carry the envelope', async () => {
        const run = input({ mode: 'external', relay: TEST_RELAY });
        const deps = dependencies({
            submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => {
                expect(run.onHandedOff).toHaveBeenCalled();
                return { success: true, submissionId: 'submission', blockHash: 'block' };
            }),
        });
        await executePreparedStakingTransaction(run, deps);
        expect(deps.submitViaRelay).toHaveBeenCalled();
    });

    it('is not reached when the relay envelope cannot even be built', async () => {
        const run = input({ mode: 'external', relay: TEST_RELAY });
        const deps = dependencies({
            encryptForMevShield: jest.fn(async () => {
                throw new Error('no key');
            }),
        });
        await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow('no key');
        expect(run.onHandedOff).not.toHaveBeenCalled();
    });
});

describe('executePreparedStakingTransaction — a routed trade in its leaf’s shield', () => {
    const LEAF = {
        walletId: 'leaf-wallet',
        target: 'target-account',
        methodHex: '0x11',
        genesisHash: '0xg',
        specVersion: 479,
    };
    const leafInner = {
        ...innerPayload,
        address: 'leaf-account',
        genesisHash: '0xG',
        specVersion: '0x1df',
    } as TransactionPayload;
    function routedInput(overrides: Partial<ExecutePreparedStakingInput> = {}) {
        return {
            address: 'leaf-account',
            method,
            mode: 'direct' as const,
            relay: null,
            personalRelay: null,
            localWrapperSigner: true,
            story: STORY,
            onStatus: jest.fn(),
            leaf: { ...LEAF, layers: ['proxy' as const] },
            ...overrides,
        };
    }
    function routedDependencies() {
        const signAsLeaf = jest.fn(async () => '0xleaf-signed');
        const deps = dependencies({ buildShieldInnerPayload: jest.fn(async () => leafInner) });
        (deps.createTransactionIntent as jest.Mock).mockImplementation(() => ({
            signTransaction: deps.signTransaction,
            signTransactionAs: deps.signTransactionAs,
            signAsLeaf,
        }));
        return { deps, signAsLeaf };
    }

    it('lets the leaf sign the trade and its wrapper for the account in view, in one consent', async () => {
        const { deps, signAsLeaf } = routedDependencies();
        await executePreparedStakingTransaction(routedInput(), deps);
        expect(deps.createTransactionIntent).toHaveBeenCalledTimes(1);
        expect(deps.signTransaction).not.toHaveBeenCalled();
        expect(signAsLeaf).toHaveBeenNthCalledWith(
            1,
            { leaf: 'leaf-wallet', target: 'target-account' },
            leafInner
        );
        expect(signAsLeaf).toHaveBeenNthCalledWith(
            2,
            { leaf: 'leaf-wallet', target: 'target-account' },
            wrapperPayload
        );
        // The leaf's own nonce, the wrapper first.
        expect(deps.getAccountNonce).toHaveBeenCalledWith('leaf-account');
        expect(deps.buildShieldInnerPayload).toHaveBeenCalledWith('leaf-account', method, 8);
    });

    it('reads whether the trade ran from the route’s own layers', async () => {
        const { deps } = routedDependencies();
        await executePreparedStakingTransaction(routedInput(), deps);
        const lookups = (deps.watchExtrinsic as jest.Mock).mock.calls.map(([params]) => params);
        // The wrapper is the leaf's own extrinsic; the trade inside it is the proxy call.
        expect(lookups[0].route).toBeUndefined();
        expect(lookups[1]).toMatchObject({ extrinsicHash: '0xinner-hash', route: ['proxy'] });
    });

    it('signs nothing that is not the call the route was judged on, for its chain and runtime', async () => {
        const { deps, signAsLeaf } = routedDependencies();
        for (const other of [{ methodHex: '0x99' }, { genesisHash: '0xh' }, { specVersion: 480 }]) {
            await expect(
                executePreparedStakingTransaction(
                    routedInput({ leaf: { ...LEAF, ...other, layers: ['proxy'] } }),
                    deps
                )
            ).rejects.toThrow('not the one that was checked');
        }
        expect(signAsLeaf).not.toHaveBeenCalled();
        expect(deps.reserveNonce).not.toHaveBeenCalled();
    });

    it('lets a personal relay carry it, the trade still the leaf’s', async () => {
        const { deps, signAsLeaf } = routedDependencies();
        await executePreparedStakingTransaction(
            routedInput({
                mode: 'personal',
                personalRelay: { walletId: 'relay-wallet', address: 'relay-account' },
            }),
            deps
        );
        expect(signAsLeaf).toHaveBeenCalledTimes(1);
        expect(deps.signTransactionAs).toHaveBeenCalledWith('relay-wallet', wrapperPayload);
    });

    it('is never sent through the TAOApp relay, nor by a Ledger', async () => {
        const { deps } = routedDependencies();
        await expect(
            executePreparedStakingTransaction(
                routedInput({ mode: 'external', relay: TEST_RELAY }),
                deps
            )
        ).rejects.toThrow('only by its in-app leaf');
        await expect(
            executePreparedStakingTransaction(routedInput({ mode: 'off' }), deps)
        ).rejects.toThrow('only by its in-app leaf');
        expect(deps.signTransaction).not.toHaveBeenCalled();
    });
});

describe('a trade is written down before it can leave the device', () => {
    /** A node that takes the bytes: its guard says when they left, then it answers. */
    function publishing(answer: () => Promise<string>, events: string[] = []) {
        return jest.fn(async (_signed: string, guard?: TransactionPublicationGuard) => {
            await guard?.check();
            guard?.assertCurrent();
            guard?.onHandedOff?.();
            events.push('sent');
            return answer();
        });
    }
    function plain(overrides: Partial<ExecutePreparedStakingInput> = {}) {
        return {
            address: 'account',
            method,
            mode: 'off' as const,
            relay: null,
            personalRelay: null,
            localWrapperSigner: true,
            story: STORY,
            onStatus: jest.fn(),
            onHandedOff: jest.fn(),
            onRejected: jest.fn(),
            onSubmitted: jest.fn(),
            ...overrides,
        };
    }

    describe('a plain trade', () => {
        it('is written with its hash and era before the bytes go, and not written twice', async () => {
            const events: string[] = [];
            const onBeforeSubmit = jest.fn(async () => {
                events.push('written');
            });
            const run = plain({ onBeforeSubmit, onHandedOff: () => events.push('handed off') });
            const deps = dependencies({
                submitSignedExtrinsic: publishing(async () => '0xinner-hash', events),
            });
            await executePreparedStakingTransaction(run, deps);

            expect(events).toEqual(['written', 'handed off', 'sent']);
            expect(onBeforeSubmit).toHaveBeenCalledWith({
                extrinsicHash: '0xinner-hash',
                signedValidity: transactionValidityFromPayload(payload),
                blockNumberAtSubmit: transactionValidityFromPayload(payload).firstValidBlock,
            });
            expect(run.onSubmitted).not.toHaveBeenCalled();
        });

        it('is not sent when the write fails', async () => {
            const run = plain({
                onBeforeSubmit: jest.fn(async () => {
                    throw new Error('disk full');
                }),
            });
            const deps = dependencies();
            await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow('disk full');
            expect(deps.submitSignedExtrinsic).not.toHaveBeenCalled();
            expect(run.onHandedOff).not.toHaveBeenCalled();
        });

        it('takes the entry back when the connection is lost before the bytes go', async () => {
            const run = plain({ onBeforeSubmit: jest.fn(async () => undefined) });
            const deps = dependencies({
                submitSignedExtrinsic: jest.fn(async () => {
                    throw new Error('WebSocket connection closed');
                }),
            });
            await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow(
                'WebSocket connection closed'
            );
            expect(run.onHandedOff).not.toHaveBeenCalled();
            expect(run.onRejected).toHaveBeenCalledWith({ extrinsicHash: '0xinner-hash' });
        });

        it('keeps the entry when the answer is lost after the bytes went', async () => {
            const run = plain({ onBeforeSubmit: jest.fn(async () => undefined) });
            const deps = dependencies({
                submitSignedExtrinsic: publishing(async () => {
                    throw new Error('socket hang up');
                }),
            });
            await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow(
                'socket hang up'
            );
            expect(run.onHandedOff).toHaveBeenCalledTimes(1);
            expect(run.onRejected).not.toHaveBeenCalled();
        });

        it('takes the entry back when the node itself refuses the bytes', async () => {
            const run = plain({ onBeforeSubmit: jest.fn(async () => undefined) });
            const deps = dependencies({
                submitSignedExtrinsic: publishing(async () => {
                    throw new Error('RPC Error: Invalid Transaction (1010)');
                }),
            });
            await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow('1010');
            expect(run.onRejected).toHaveBeenCalledWith({ extrinsicHash: '0xinner-hash' });
        });

        it('follows the very same bytes when the answer is not a verdict', async () => {
            const run = plain({ onBeforeSubmit: jest.fn(async () => undefined) });
            const deps = dependencies({
                submitSignedExtrinsic: publishing(async () => {
                    throw new ExtrinsicSubmissionUncertainError('0xinner-hash');
                }),
            });
            await expect(executePreparedStakingTransaction(run, deps)).resolves.toMatchObject({
                status: 'included',
                extrinsicHash: '0xinner-hash',
            });
            expect(run.onStatus).toHaveBeenCalledWith('verifying');
            expect(run.onRejected).not.toHaveBeenCalled();
            expect(deps.signTransaction).toHaveBeenCalledTimes(1);
            expect(deps.confirmAfterSubmit).toHaveBeenCalledWith({
                extrinsicHash: '0xinner-hash',
                story: STORY,
                fromBlockNumber: transactionValidityFromPayload(payload).firstValidBlock,
            });
        });
    });

    // The form holds the send for its journal write and takes a failed write as a stop
    // (swap-form.test.ts, "the trade’s journal entry"; the hook's side in
    // swap-submit-journal.test.ts); an entry found after a restart is shown as being checked,
    // never as taken by the node (pending-transactions-resume.test.ts).

    describe('a trade through the relay', () => {
        const relayed = (overrides: Partial<ExecutePreparedStakingInput> = {}) =>
            plain({ mode: 'external', relay: TEST_RELAY, ...overrides });

        it('is written before the relay is asked', async () => {
            const events: string[] = [];
            const onBeforeSubmit = jest.fn(async () => {
                events.push('written');
            });
            const deps = dependencies({
                submitViaRelay: jest.fn(async (): Promise<RelaySubmissionResult> => {
                    events.push('sent');
                    return { success: true, submissionId: 'submission', blockHash: 'block' };
                }),
            });
            await executePreparedStakingTransaction(relayed({ onBeforeSubmit }), deps);
            expect(events).toEqual(['written', 'sent']);
            expect(onBeforeSubmit).toHaveBeenCalledWith({
                extrinsicHash: '0xinner-hash',
                shielded: true,
                bookedNonce: 8,
                signedValidity: transactionValidityFromPayload(payload),
                blockNumberAtSubmit: 100,
            });
        });

        it('asks nothing of the relay and frees its number when the write fails', async () => {
            const run = relayed({
                onBeforeSubmit: jest.fn(async () => {
                    throw new Error('disk full');
                }),
            });
            const deps = dependencies();
            await expect(executePreparedStakingTransaction(run, deps)).rejects.toThrow('disk full');
            expect(deps.submitViaRelay).not.toHaveBeenCalled();
            expect(deps.releaseNonce).toHaveBeenCalled();
            expect(run.onRejected).toHaveBeenCalledWith({ extrinsicHash: '0xinner-hash' });
        });
    });
});
