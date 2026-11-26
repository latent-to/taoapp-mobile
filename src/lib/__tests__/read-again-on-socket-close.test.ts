import { readAgainOnSocketClose } from '../read-again-on-socket-close';
import { SocketClosedError } from '../subtensor-ws-client';

describe('a read the socket closed under', () => {
    const closed = () => new SocketClosedError('WebSocket connection closed');

    it('is read once and answered when nothing went wrong', async () => {
        const read = jest.fn(async () => 7);
        const untilActive = jest.fn(async () => undefined);
        await expect(
            readAgainOnSocketClose(read, { untilActive, stillWanted: () => true })
        ).resolves.toEqual({ status: 'read', value: 7 });
        expect(read).toHaveBeenCalledTimes(1);
        expect(untilActive).not.toHaveBeenCalled();
    });

    it('is asked again once the app is back, not before', async () => {
        let comeBack: () => void = () => undefined;
        const untilActive = jest.fn(() => new Promise<void>(resolve => (comeBack = resolve)));
        const read = jest.fn().mockRejectedValueOnce(closed()).mockResolvedValueOnce(7);
        const answer = readAgainOnSocketClose(read, { untilActive, stillWanted: () => true });

        await new Promise(resolve => setImmediate(resolve));
        expect(read).toHaveBeenCalledTimes(1);
        comeBack();
        await expect(answer).resolves.toEqual({ status: 'read', value: 7 });
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('is asked again only once: a second close is the answer', async () => {
        const second = closed();
        const read = jest.fn().mockRejectedValueOnce(closed()).mockRejectedValueOnce(second);
        await expect(
            readAgainOnSocketClose(read, {
                untilActive: async () => undefined,
                stillWanted: () => true,
            })
        ).rejects.toBe(second);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('is not asked again for any other failure', async () => {
        const failure = new Error('Request timeout for state_call');
        const read = jest.fn().mockRejectedValueOnce(failure);
        const untilActive = jest.fn(async () => undefined);
        await expect(
            readAgainOnSocketClose(read, { untilActive, stillWanted: () => true })
        ).rejects.toBe(failure);
        expect(read).toHaveBeenCalledTimes(1);
        expect(untilActive).not.toHaveBeenCalled();
    });

    it('is not asked again once a newer read owns the answer', async () => {
        const read = jest.fn().mockRejectedValueOnce(closed());
        await expect(
            readAgainOnSocketClose(read, {
                untilActive: async () => undefined,
                stillWanted: () => false,
            })
        ).resolves.toEqual({ status: 'superseded' });
        expect(read).toHaveBeenCalledTimes(1);
    });
});
