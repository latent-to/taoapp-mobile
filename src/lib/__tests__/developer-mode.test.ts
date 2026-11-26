import { resolveDeveloperMode, turnOffDeveloperMode } from '../developer-mode';

describe('Developer mode', () => {
    it('is on when chosen, and on whenever a dev network is active', () => {
        expect(resolveDeveloperMode(false, 'finney')).toBe(false);
        expect(resolveDeveloperMode(true, 'finney')).toBe(true);
        expect(resolveDeveloperMode(false, 'testnet')).toBe(true);
        expect(resolveDeveloperMode(false, 'custom')).toBe(true);
    });

    it('turns off on Finney without touching the network', async () => {
        const selectFinney = jest.fn();
        const write = jest.fn().mockResolvedValue(true);
        await expect(
            turnOffDeveloperMode({ networkId: 'finney', selectFinney, write })
        ).resolves.toEqual({
            ok: true,
        });
        expect(selectFinney).not.toHaveBeenCalled();
        expect(write).toHaveBeenCalledWith(false);
    });

    it.each(['testnet', 'custom'] as const)(
        'returns to Finney from %s before writing',
        async networkId => {
            const order: string[] = [];
            const selectFinney = jest.fn(async () => {
                order.push('switch');
                return { status: 'switched' as const };
            });
            const write = jest.fn(async () => {
                order.push('write');
                return true;
            });
            await expect(turnOffDeveloperMode({ networkId, selectFinney, write })).resolves.toEqual(
                {
                    ok: true,
                }
            );
            expect(order).toEqual(['switch', 'write']);
        }
    );

    it('stays on when the switch to Finney fails', async () => {
        const write = jest.fn();
        await expect(
            turnOffDeveloperMode({
                networkId: 'testnet',
                selectFinney: async () => ({ status: 'failed', message: 'No connection.' }),
                write,
            })
        ).resolves.toEqual({ ok: false, message: 'No connection.' });
        expect(write).not.toHaveBeenCalled();
    });

    it('says so when the preference could not be saved', async () => {
        await expect(
            turnOffDeveloperMode({
                networkId: 'finney',
                selectFinney: jest.fn(),
                write: async () => false,
            })
        ).resolves.toEqual({ ok: false, message: null });
    });
});
