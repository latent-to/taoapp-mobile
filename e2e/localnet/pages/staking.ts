import { E2E_ALICE_ADDRESS } from '../fixtures/config';
import type { PhoneApp } from '../fixtures/phone';

export async function openStakingForm(page: PhoneApp, entry: 'Buy', advancedOn = false): Promise<void> {
    await page.runFlow('open_staking_form.yaml', { ENTRY: entry, ...(advancedOn ? { ADVANCED_ON: 'true' } : {}) });
}

export async function selectStakingSubnet(
    page: PhoneApp,
    inputLabel: 'Source amount' | 'Destination amount',
    netuid: number,
): Promise<void> {
    await page.runFlow('select_staking_subnet.yaml', {
        SIDE: inputLabel === 'Source amount' ? 'source' : 'dest',
        NETUID: String(netuid),
    });
}

export async function prepareBuy(page: PhoneApp, netuid: number, onWallet = false): Promise<void> {
    await page.runFlow('prepare_buy_journey.yaml', {
        NETUID: String(netuid),
        AMOUNT: '0.1',
        VALIDATOR: E2E_ALICE_ADDRESS,
        ...(onWallet ? { ON_WALLET: 'true' } : {}),
    });
}

/** The amount and the validator on the open form, for whichever account is in view. */
export async function fillBuy(page: PhoneApp): Promise<void> {
    await page.runFlow('prepare_buy.yaml', { AMOUNT: '0.1', VALIDATOR: E2E_ALICE_ADDRESS });
}

export async function selectProxyExecution(page: PhoneApp): Promise<void> {
    await page.runFlow('select_proxy_execution.yaml', { SIGNATORY_LABEL: 'Bob' });
}

export async function openAdvancedStakingSettings(page: PhoneApp): Promise<void> {
    await page.runFlow('open_advanced_staking_settings.yaml');
}

export async function applyAdvancedStakingSettings(page: PhoneApp): Promise<void> {
    await page.runFlow('apply_advanced_staking_settings.yaml');
}

export async function disableMev(page: PhoneApp): Promise<void> {
    await openAdvancedStakingSettings(page);
    await page.runFlow('disable_mev.yaml');
    await applyAdvancedStakingSettings(page);
}

export async function configureDelayedProxyStaking(page: PhoneApp): Promise<void> {
    await openAdvancedStakingSettings(page);
    await page.runFlow('disable_mev.yaml');
    await page.runFlow('configure_delayed_proxy_staking.yaml');
    await applyAdvancedStakingSettings(page);
}

export async function submitBuy(page: PhoneApp): Promise<void> {
    await page.runFlow('submit_buy.yaml', { AMOUNT: '0.1', RESULT_TIMEOUT_MS: '240000' });
}

export async function expectForcedProxyRoutes(page: PhoneApp, realLabel: string): Promise<void> {
    await page.runFlow('expect_forced_proxy_routes.yaml', { REAL_LABEL: realLabel });
}

export async function switchForcedProxyDelegate(page: PhoneApp, label: string): Promise<void> {
    await page.runFlow('switch_forced_proxy_delegate.yaml', { SIGNATORY_LABEL: label });
}
