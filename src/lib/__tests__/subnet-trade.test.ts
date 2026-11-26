import { mergeSubnetTradeItems, resolveSubnetTradePresentation } from '../subnet-trade';

describe('minimal on-chain subnet trade model', () => {
    it('decodes byte names, u16 netuids, prices and alpha liquidity in TAO units', () => {
        const items = mergeSubnetTradeItems(
            [
                {
                    netuid: 0,
                    subnetName: [...Buffer.from('Root')],
                    tokenSymbol: [...Buffer.from('TAO')],
                    tempo: 100,
                    taoIn: '0',
                    alphaIn: '0',
                },
                {
                    netuid: 513,
                    subnetName: [...Buffer.from('Large netuid')],
                    tokenSymbol: [...Buffer.from('LG')],
                    tempo: 100,
                    taoIn: '1000000000',
                    alphaIn: '123500000000',
                },
            ],
            [
                { netuid: 0, price: '1000000000' },
                { netuid: 513, price: '2500000000' },
            ]
        );

        expect(items).toEqual([
            {
                netuid: 0,
                subnetName: 'Root',
                tokenSymbol: 'TAO',
                price: 1,
                alphaLiquidity: 0,
                isActiveDiscover: false,
            },
            {
                netuid: 513,
                subnetName: 'Large netuid',
                tokenSymbol: 'LG',
                price: 2.5,
                alphaLiquidity: 123.5,
                isActiveDiscover: true,
            },
        ]);
    });

    it('does not fabricate a non-root price missing from the runtime result', () => {
        expect(
            mergeSubnetTradeItems(
                [{ netuid: 9, subnetName: [], tokenSymbol: [], alphaIn: '1000000000' }],
                []
            )
        ).toEqual([
            {
                netuid: 0,
                subnetName: 'Root',
                tokenSymbol: 'TAO',
                price: 1,
                alphaLiquidity: 0,
                isActiveDiscover: false,
            },
        ]);
    });

    it('feeds direct Testnet price/name/liquidity into buy and sell limit prices', () => {
        const direct = [
            {
                netuid: 513,
                subnetName: 'Direct',
                tokenSymbol: 'DIR',
                price: 2.5,
                alphaLiquidity: 123,
            },
        ];
        const presentation = resolveSubnetTradePresentation({
            useBackend: false,
            backendItems: [{ netuid: 513, subnet_name: 'Finney', price: 9, alpha_in: 999 }],
            directItems: direct,
        });
        expect(presentation.find(item => item.netuid === 513)).toEqual(direct[0]);
    });
});
