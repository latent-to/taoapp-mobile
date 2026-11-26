import {
    DeveloperMenuSessionController,
    DeveloperNetworkSwitchController,
    getDeveloperNetworkFailureMessage,
} from '@/src/lib/developer-network-switch';

describe('DeveloperMenuSessionController', () => {
    it('suppresses a failed request after close and on the next open', () => {
        const session = new DeveloperMenuSessionController(true);
        const failedRequest = session.capture();
        session.setVisible(false);
        expect(session.canPublish(failedRequest)).toBe(false);
        session.setVisible(true);
        expect(session.canPublish(failedRequest)).toBe(false);
        expect(session.canPublish(session.capture())).toBe(true);
    });

    it('invalidates a request captured before its mounted session is replaced', () => {
        const session = new DeveloperMenuSessionController(true);
        const request = session.capture();

        // DeveloperNetworkSection performs this invalidation from its unmount cleanup.
        session.setVisible(false);

        expect(session.canPublish(request)).toBe(false);
    });
});

describe('developer network failure recovery copy', () => {
    it('does not offer an unavailable same-network retry after promotion', () => {
        expect(getDeveloperNetworkFailureMessage('Finney warming failed.')).toBe(
            'Finney warming failed. Keep TAOApp open and unlocked. If the target is not active, try again. If it is already active, switch to another network before trying again.'
        );
    });
});

describe('DeveloperNetworkSwitchController', () => {
    it('switches once and deduplicates concurrent attempts', async () => {
        let active: 'finney' | 'testnet' = 'finney';
        let release!: () => void;
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        const switchNetwork = jest.fn(async (networkId: 'finney' | 'testnet') => {
            await gate;
            active = networkId;
        });
        const controller = new DeveloperNetworkSwitchController(() => active, switchNetwork);
        const first = controller.select('testnet');
        const duplicate = controller.select('testnet');
        release();
        await expect(first).resolves.toEqual({ status: 'switched' });
        await expect(duplicate).resolves.toEqual({ status: 'switched' });
        expect(switchNetwork).toHaveBeenCalledTimes(1);
    });

    it('does nothing when the selected network is already active', async () => {
        const switchNetwork = jest.fn();
        const controller = new DeveloperNetworkSwitchController(() => 'finney', switchNetwork);
        await expect(controller.select('finney')).resolves.toEqual({ status: 'unchanged' });
        expect(switchNetwork).not.toHaveBeenCalled();
    });

    it('reports guard or candidate failure and leaves the old network active', async () => {
        let active: 'finney' | 'testnet' = 'finney';
        const controller = new DeveloperNetworkSwitchController(
            () => active,
            async () => {
                throw new Error('Network switching is unavailable right now');
            }
        );
        await expect(controller.select('testnet')).resolves.toEqual({
            status: 'failed',
            message: 'Network switching is unavailable right now',
        });
        expect(active).toBe('finney');
    });

    it('allows an explicit retry after a failed candidate', async () => {
        let active: 'finney' | 'testnet' = 'finney';
        let attempt = 0;
        const controller = new DeveloperNetworkSwitchController(
            () => active,
            async networkId => {
                attempt += 1;
                if (attempt === 1) throw new Error('Candidate is offline');
                active = networkId;
            }
        );
        await expect(controller.select('testnet')).resolves.toMatchObject({ status: 'failed' });
        await expect(controller.select('testnet')).resolves.toEqual({ status: 'switched' });
        expect(active).toBe('testnet');
    });
});
