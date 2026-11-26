import { positionLabel } from '@/src/lib/position-label';

describe('position label', () => {
    it('names Root and counts it in τ whatever the presentation says', () => {
        expect(positionLabel(0, { subnetName: 'root', tokenSymbol: 'Τ' })).toEqual({
            name: 'Root',
            symbol: 'τ',
        });
        expect(positionLabel(0)).toEqual({ name: 'Root', symbol: 'τ' });
    });

    it("uses a subnet's own name and token", () => {
        expect(positionLabel(64, { subnetName: 'Chutes', tokenSymbol: 'ش' })).toEqual({
            name: 'Chutes',
            symbol: 'ش',
        });
    });

    it('falls back when the name or token is missing or blank, never showing an empty label', () => {
        expect(positionLabel(12)).toEqual({ name: 'Subnet 12', symbol: 'α' });
        expect(positionLabel(12, { subnetName: '', tokenSymbol: '' })).toEqual({
            name: 'Subnet 12',
            symbol: 'α',
        });
        expect(positionLabel(12, { subnetName: '   ', tokenSymbol: null })).toEqual({
            name: 'Subnet 12',
            symbol: 'α',
        });
    });
});
