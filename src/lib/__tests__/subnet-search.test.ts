import { searchSubnets } from '@/src/lib/subnet-search';

const subnets = [
    { netuid: 6, subnet_name: 'Infinite Games' },
    { netuid: 16, subnet_name: 'BitMind' },
    { netuid: 66, subnet_name: 'Alpha Network' },
    { netuid: 116, subnet_name: 'Cloud Compute' },
    { netuid: 126, subnet_name: 'τ Academy' },
];

describe('searchSubnets', () => {
    it('matches every netuid containing the numeric query', () => {
        expect(searchSubnets(subnets, '6').map(item => item.netuid)).toEqual([6, 16, 66, 116, 126]);
        expect(searchSubnets(subnets, '16').map(item => item.netuid)).toEqual([16, 116]);
    });

    it('matches subnet names case-insensitively and trims the query', () => {
        expect(searchSubnets(subnets, '  cLoUd  ').map(item => item.netuid)).toEqual([116]);
    });

    it('normalizes the tau character consistently', () => {
        expect(searchSubnets(subnets, 't academy').map(item => item.netuid)).toEqual([126]);
    });

    it('keeps numeric matching when a subnet name is missing', () => {
        expect(searchSubnets([{ netuid: 116 }], '16').map(item => item.netuid)).toEqual([116]);
    });

    it('returns all subnets for an empty query without mutating the input array', () => {
        const result = searchSubnets(subnets, '   ');

        expect(result).toEqual(subnets);
        expect(result).not.toBe(subnets);
    });
});
