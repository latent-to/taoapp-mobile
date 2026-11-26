import { grantRisks, typeReaches } from '../proxy-grant-risks';
import { filterTable } from './fixtures/proxy-test-kit';

const table = filterTable('479');
const type = (name: string) => table.types.find(candidate => candidate.name === name)!;
const BROAD = [
    'announce-bypass',
    'consent-griefing',
    'derivative-accounts',
    'grants-proxies',
    'preimage-holds',
];

describe('what a grant hands over, read from the 479 filters (§10.4)', () => {
    it('every one of the 19 types, as the chain filters them', () => {
        const risks = Object.fromEntries(
            table.types.map(entry => [entry.name, grantRisks(entry, { isMultisig: false })])
        );
        expect(risks).toEqual({
            Any: ['full-control', ...BROAD],
            Owner: [],
            NonCritical: BROAD,
            NonTransfer: BROAD,
            Senate: [],
            NonFungible: BROAD,
            Triumvirate: [],
            Governance: [],
            Staking: [],
            Registration: [],
            Transfer: [],
            SmallTransfer: [],
            RootWeights: [],
            ChildKeys: [],
            SudoUncheckedSetCode: [],
            SwapHotkey: [],
            SubnetLeaseBeneficiary: [],
            RootClaim: [],
            BasketTrading: [],
        });
        expect(table.types).toHaveLength(19);
    });

    it('on a multisig any live type bypasses its threshold; a deprecated one grants nothing', () => {
        expect(grantRisks(type('Staking'), { isMultisig: true })).toEqual(['threshold-bypass']);
        expect(grantRisks(type('Any'), { isMultisig: true })).toEqual([
            'full-control',
            ...BROAD,
            'threshold-bypass',
        ]);
        expect(grantRisks(type('Senate'), { isMultisig: true })).toEqual([]);
        expect(grantRisks(type('Staking'), { isMultisig: false })).toEqual([]);
        expect(grantRisks(type('Staking'), { isMultisig: true })).toEqual(['threshold-bypass']);
    });

    it('a call allowed only under a limit still counts as reached', () => {
        const limited = {
            index: 99,
            name: 'Limited',
            deprecated: false,
            mode: {
                kind: 'allow' as const,
                calls: [
                    {
                        pallet: 'Utility',
                        palletIndex: 11,
                        call: 'as_derivative',
                        callIndex: 1,
                        constraint: { kind: 'param-less-than' as const, param: 'index', limit: 1n },
                    },
                ],
            },
        };
        expect(typeReaches(limited, 'Utility', 'as_derivative')).toBe(true);
        expect(typeReaches({ ...limited, deprecated: true }, 'Utility', 'as_derivative')).toBe(
            false
        );
    });
});
