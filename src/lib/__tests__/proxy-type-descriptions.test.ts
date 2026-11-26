import { PROXY_TYPE_DESCRIPTIONS, proxyTypeDescription } from '../proxy-type-descriptions';

describe('what each proxy type lets its proxy do', () => {
    // The runtime's types that are not retired, as Finney's runtime 482 lists them.
    const LIVE_TYPES = [
        'Any',
        'Owner',
        'NonCritical',
        'NonTransfer',
        'NonFungible',
        'Staking',
        'Registration',
        'Transfer',
        'SmallTransfer',
        'ChildKeys',
        'SudoUncheckedSetCode',
        'SwapHotkey',
        'SubnetLeaseBeneficiary',
        'RootClaim',
        'BasketTrading',
        'Validate',
        'Weights',
    ];

    it('has a line for every type the runtime offers, the newest included', () => {
        for (const type of LIVE_TYPES)
            expect(proxyTypeDescription(type)).toEqual(expect.any(String));
        expect(Object.keys(PROXY_TYPE_DESCRIPTIONS).sort()).toEqual([...LIVE_TYPES].sort());
    });

    it('says nothing of a type it does not know, never a guess', () => {
        expect(proxyTypeDescription('NewType')).toBeNull();
        expect(proxyTypeDescription('toString')).toBeNull();
    });
});
