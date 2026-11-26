import { isSameAccount, truncateAddress, truncateAddressesInText } from '@/src/lib/address-format';

const ADDRESS = '5GDza9tb2SoibLC5SFhKBZEjDghAB5W9vASQtQMkX6x4sedV';

describe('truncateAddress', () => {
    it('keeps a row caption short', () => {
        expect(truncateAddress(ADDRESS)).toBe('5GDza9…sedV');
    });

    it('gives a card more of the address to show', () => {
        expect(truncateAddress(ADDRESS, 'long')).toBe('5GDza9tb2S…MkX6x4sedV');
    });

    it('keeps the ends that identify the account', () => {
        const long = truncateAddress(ADDRESS, 'long');
        expect(long.startsWith(ADDRESS.slice(0, 10))).toBe(true);
        expect(long.endsWith(ADDRESS.slice(-10))).toBe(true);
    });

    it('leaves anything already short enough alone', () => {
        expect(truncateAddress('5GDza9tb')).toBe('5GDza9tb');
        expect(truncateAddress('5GDza9tb', 'long')).toBe('5GDza9tb');
    });

    it('never returns something longer than the address', () => {
        for (const form of ['short', 'long'] as const) {
            expect(truncateAddress(ADDRESS, form).length).toBeLessThanOrEqual(ADDRESS.length);
        }
    });
});

describe('truncateAddressesInText', () => {
    const address = '5DbtGcM42wXhGj9eoBSU7ojKJxcywuBJgWRwzDVysngZaf6S';

    it('shortens every address a sentence quotes and leaves the words alone', () => {
        expect(truncateAddressesInText(`Summarize recent activity for wallet ${address}`)).toBe(
            'Summarize recent activity for wallet 5DbtGc…af6S'
        );
        expect(truncateAddressesInText(`${address} and ${address}`)).toBe(
            '5DbtGc…af6S and 5DbtGc…af6S'
        );
    });

    it('leaves text with no whole address untouched', () => {
        expect(truncateAddressesInText('What does SN 5 do?')).toBe('What does SN 5 do?');
        expect(truncateAddressesInText(`x${address}`)).toBe(`x${address}`);
    });
});

describe('isSameAccount', () => {
    const ALICE_SS58_42 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const ALICE_HEX = '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';
    const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

    it('matches one account however it is written', () => {
        expect(isSameAccount(ALICE_SS58_42, ALICE_SS58_42)).toBe(true);
        expect(isSameAccount(ALICE_SS58_42, ALICE_HEX)).toBe(true);
    });

    it('tells two accounts apart, and matches nothing that does not decode', () => {
        expect(isSameAccount(ALICE_SS58_42, BOB)).toBe(false);
        expect(isSameAccount(ALICE_SS58_42, 'not-an-address')).toBe(false);
    });
});
