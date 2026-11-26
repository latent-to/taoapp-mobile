/**
 * Opening something as an account: at once when it is in view; else after it becomes the
 * one in view. A switch another selection superseded stays silent; a real failure says one
 * sentence, and nothing opens.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { SwitchSupersededError, switchFailureSentence } from '@/src/lib/account-switch';

let mockHarness: ReactHookHarness<any>;
const mockSwitch = jest.fn<Promise<void>, [string]>();
const mockToast = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useCallback: (fn: unknown, deps: unknown[]) => mockHarness.useCallback(fn as never, deps),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ activeWallet: { id: 'a' }, switchWallet: mockSwitch }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));

import { useAsAccount } from '../useAsAccount';

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockSwitch.mockReset().mockResolvedValue(undefined);
    mockToast.mockReset();
});
afterEach(() => mockHarness.unmount());

const asAccount = (say?: (sentence: string) => void) => mockHarness.render(() => useAsAccount(say));

it('opens at once for the account in view, else after the switch', async () => {
    const open = jest.fn();
    await asAccount()('a', open);
    expect(mockSwitch).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    await asAccount()('b', open);
    expect(mockSwitch).toHaveBeenCalledWith('b');
    expect(open).toHaveBeenCalledTimes(2);
});

it('says nothing for a superseded switch, one sentence for a real failure, opening nothing', async () => {
    const open = jest.fn();
    mockSwitch.mockRejectedValueOnce(new SwitchSupersededError());
    await asAccount()('b', open);
    expect(mockToast).not.toHaveBeenCalled();
    mockSwitch.mockRejectedValueOnce(new Error('adapter said something long'));
    await asAccount()('b', open);
    expect(mockToast).toHaveBeenCalledWith('Could not switch account.', { type: 'error' });
    const say = jest.fn();
    mockSwitch.mockRejectedValueOnce(new Error('again'));
    await asAccount(say)('b', open);
    expect(say).toHaveBeenCalledWith('Could not switch account.');
    expect(open).not.toHaveBeenCalled();
    expect(switchFailureSentence(new SwitchSupersededError())).toBeNull();
});
