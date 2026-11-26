import { proxyRemovedOf, pureCreatedOf, pureKilledOf, readEvents } from '../proxy-events';
import { publicKeyOf } from '../proxy-relations';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const proxyEvent = (method: string, data: string[]) => ({ section: 'proxy', method, data });

describe('the proxy events the app acts on', () => {
    it('reads a creation and a kill as the chain names them, keys as public keys', () => {
        const fields = [BOB, ALICE, 'Any', '0'];
        const read = { pure: publicKeyOf(BOB), spawner: publicKeyOf(ALICE), proxyType: 'Any' };
        expect(pureCreatedOf(proxyEvent('PureCreated', fields))).toEqual({ ...read, index: 0 });
        expect(pureKilledOf(proxyEvent('PureKilled', [BOB, ALICE, 'Any', '7']))).toEqual({
            ...read,
            index: 7,
        });
    });

    it('reads a removed relation with its delay', () => {
        expect(proxyRemovedOf(proxyEvent('ProxyRemoved', [ALICE, BOB, 'Staking', '100']))).toEqual({
            real: publicKeyOf(ALICE),
            delegate: publicKeyOf(BOB),
            proxyType: 'Staking',
            delay: 100,
        });
    });

    it('answers null for another event, of this pallet or another', () => {
        expect(pureCreatedOf(proxyEvent('PureKilled', [BOB, ALICE, 'Any', '0']))).toBeNull();
        expect(pureKilledOf(proxyEvent('PureCreated', [BOB, ALICE, 'Any', '0']))).toBeNull();
        expect(
            proxyRemovedOf({
                section: 'balances',
                method: 'ProxyRemoved',
                data: [ALICE, BOB, 'Any', '0'],
            })
        ).toBeNull();
    });

    it('tells an event it cannot read from one that is not there', () => {
        for (const data of [
            [BOB, ALICE, 'Any'],
            ['not-an-account', ALICE, 'Any', '0'],
            [BOB, ALICE, '', '0'],
            [BOB, ALICE, 'Any', '-1'],
            [BOB, ALICE, 'Any', '1.5'],
        ]) {
            expect(pureCreatedOf(proxyEvent('PureCreated', data))).toBe('unreadable');
        }
        expect(proxyRemovedOf(proxyEvent('ProxyRemoved', [ALICE, BOB, 'Any', 'x']))).toBe(
            'unreadable'
        );
    });

    it('keeps only the events read', () => {
        const read = [
            proxyEvent('PureCreated', [BOB, ALICE, 'Any', '0']),
            proxyEvent('PureCreated', ['bad', ALICE, 'Any', '0']),
            proxyEvent('Announced', [ALICE, BOB, '0x00']),
        ].map(pureCreatedOf);
        expect(readEvents(read)).toEqual([
            { pure: publicKeyOf(BOB), spawner: publicKeyOf(ALICE), proxyType: 'Any', index: 0 },
        ]);
    });
});
