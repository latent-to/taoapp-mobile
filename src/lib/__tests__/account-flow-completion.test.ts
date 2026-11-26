jest.mock('@react-navigation/native', () => ({
    StackActions: { pop: (count: number) => ({ type: 'POP', payload: { count } }) },
    CommonActions: {
        reset: (resetState: unknown) => ({ type: 'RESET', payload: resetState }),
    },
}));
import { getAccountFlowCompletionAction } from '../account-flow-completion';

const state = (names: string[]) => ({
    key: 'root',
    index: names.length - 1,
    routes: names.map((name, index) => ({ name, key: `${name}-${index}` })),
});

describe('owned account-flow completion', () => {
    it.each([
        [['Main', 'AddAccount', 'WalletSetup'], 2],
        [['Main', 'Accounts', 'AddAccount', 'WalletSetup'], 2],
        [['Main', 'SettingsPage', 'WalletSetup'], 1],
    ])('closes only setup and its preceding owned hub: %s', (names, count) => {
        const stack = state(names as string[]);
        const top = stack.routes[stack.index];
        const previous = stack.routes[stack.index - 1];
        const action = getAccountFlowCompletionAction(
            stack,
            top.key,
            previous.name === 'AddAccount' ? previous.key : undefined
        );
        expect(action).toEqual({
            type: 'POP',
            payload: { count },
            source: top.key,
            target: 'root',
        });
    });
    it('does not remove a hub with a different identity', () => {
        const stack = state(['Main', 'AddAccount', 'WalletSetup']);
        expect(
            (
                getAccountFlowCompletionAction(stack, 'WalletSetup-2', 'old-hub')?.payload as
                    { count?: number } | undefined
            )?.count
        ).toBe(1);
    });
    it('ignores a callback under another top route and a repeated callback after success', () => {
        expect(
            getAccountFlowCompletionAction(
                state(['Main', 'AddAccount', 'WalletSetup', 'SavantChat']),
                'WalletSetup-2',
                'AddAccount-1'
            )
        ).toBeNull();
        expect(
            getAccountFlowCompletionAction(state(['Main']), 'WalletSetup-2', 'AddAccount-1')
        ).toBeNull();
    });
    it('welcome closes to an existing Main, or installs Main over a live Welcome stack', () => {
        const stack = state(['Main', 'AddAccount', 'WalletSetup']);
        const pop = getAccountFlowCompletionAction(
            stack,
            'WalletSetup-2',
            'AddAccount-1',
            'welcome'
        );
        expect(pop && 'payload' in pop && (pop.payload as { count?: number }).count).toBe(2);
        // The first-start stack sits on a live Welcome with no Main below:
        // the finished flow installs Main itself, retiring Welcome with it.
        const reset = getAccountFlowCompletionAction(
            state(['Welcome', 'StartOptions', 'WalletSetup']),
            'WalletSetup-2',
            undefined,
            'welcome'
        );
        expect(reset?.type).toBe('RESET');
        expect(
            reset && 'payload' in reset
                ? (reset.payload as { routes?: Array<{ name: string }> }).routes
                : null
        ).toEqual([{ name: 'Main' }]);
    });
});

describe('the pages a flow is opened through', () => {
    const named = (...names: string[]) => ({
        key: 'root',
        index: names.length - 1,
        routes: names.map(name => ({ key: name, name })),
    });
    const popped = (action: ReturnType<typeof getAccountFlowCompletionAction>) =>
        (action as { payload: { count: number } } | null)?.payload.count;

    it('ends a proxy flow where every other way of adding one ends: past Add account', () => {
        expect(
            popped(
                getAccountFlowCompletionAction(
                    named('Main', 'AddAccount', 'AddProxy', 'ActAsAccount'),
                    'ActAsAccount',
                    'AddAccount'
                )
            )
        ).toBe(3);
        expect(
            popped(
                getAccountFlowCompletionAction(
                    named('Main', 'AddAccount', 'AddProxy', 'FindAccountsToActFor', 'ActAsAccount'),
                    'ActAsAccount',
                    'AddAccount'
                )
            )
        ).toBe(4);
    });

    it('takes Find accounts to act for with it, and leaves any other page below', () => {
        expect(
            popped(
                getAccountFlowCompletionAction(
                    named('Main', 'AccountDetails', 'FindAccountsToActFor', 'ActAsAccount'),
                    'ActAsAccount',
                    undefined
                )
            )
        ).toBe(2);
        expect(
            popped(
                getAccountFlowCompletionAction(
                    named('Main', 'Accounts', 'ActAsAccount'),
                    'ActAsAccount',
                    undefined
                )
            )
        ).toBe(1);
    });
});
