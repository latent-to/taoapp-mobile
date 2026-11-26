import { test as base } from '@playwright/test';
import { isEnabledEnv, LOCALNET_FIXTURE_TIMEOUT_MS, LOCALNET_RUN_ARGS } from './config';
import { launchPhone, type PhoneHarness } from './phone';
import { LocalnetDocker } from './localnet';
import { ChainHarness } from './chain';

export const test = base.extend<{
    phone: PhoneHarness;
    chain: ChainHarness;
    localnet: LocalnetDocker;
    localnetRunArgs: string[];
    persistentMaestro: boolean;
}>({
    localnetRunArgs: [LOCALNET_RUN_ARGS, { option: true }],
    persistentMaestro: [false, { option: true }],
    localnet: [
        async ({ localnetRunArgs, persistentMaestro }, use, testInfo) => {
            if (persistentMaestro && isEnabledEnv(process.env.E2E_USE_EXISTING_LOCALNET)) {
                throw new Error(
                    'Persistent Maestro tests require their own isolated localnet. Unset E2E_USE_EXISTING_LOCALNET.',
                );
            }
            const localnet = new LocalnetDocker(
                `${testInfo.workerIndex}-${testInfo.title}`,
                undefined,
                localnetRunArgs,
            );
            let primaryError: unknown;
            try {
                await localnet.start();
                await use(localnet);
            } catch (error) {
                primaryError = error;
            }

            const cleanupErrors: unknown[] = [];
            if (primaryError !== undefined || testInfo.status !== testInfo.expectedStatus) {
                try {
                    await localnet.attachLogs(testInfo);
                } catch (error) {
                    cleanupErrors.push(error);
                }
            }
            try {
                await localnet.stop();
            } catch (error) {
                cleanupErrors.push(error);
            }

            if (primaryError !== undefined) {
                for (const error of cleanupErrors) {
                    testInfo.annotations.push({
                        type: 'localnet-cleanup-error',
                        description: error instanceof Error ? (error.stack ?? error.message) : String(error),
                    });
                }
                throw primaryError;
            }
            if (cleanupErrors.length === 1) throw cleanupErrors[0];
            if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, 'Localnet cleanup failed.');
        },
        { timeout: LOCALNET_FIXTURE_TIMEOUT_MS },
    ],
    chain: async ({ localnet }, use) => {
        const chain = new ChainHarness(localnet.wsEndpoint);
        await chain.connect();
        try {
            await use(chain);
        } finally {
            await chain.disconnect();
        }
    },
    // The app dials the node at the address the chain is read from; the phone makes it reachable.
    phone: async ({ persistentMaestro, localnet }, use, testInfo) => {
        const phone = await launchPhone(testInfo.outputPath('maestro'), persistentMaestro, [localnet.wsEndpoint]);
        try {
            await use(phone);
        } finally {
            await phone.close();
        }
    },
});

export { expect } from '@playwright/test';
