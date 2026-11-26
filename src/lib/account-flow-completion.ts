import { CommonActions, StackActions } from '@react-navigation/native';

type StackState = {
    key: string;
    index: number;
    routes: readonly { key: string; name: string }[];
};

/**
 * The pages a flow is opened through on its way from Add account — Add Proxy, and Find
 * accounts to act for under it: they are part of the flow and go with it, so every way of
 * adding an account ends where Add account was opened from.
 */
const FLOW_DOORS: ReadonlySet<string> = new Set(['AddProxy', 'FindAccountsToActFor']);

/** How many pages right under `at` are the doors the flow came through. */
export function flowDoorsBelow(routes: readonly { name: string }[], at: number): number {
    let doors = 0;
    while (at - 1 - doors >= 0 && FLOW_DOORS.has(routes[at - 1 - doors].name)) doors += 1;
    return doors;
}

/** Only the captured top route, the doors under it and its captured hub may be removed. */
export function getAccountFlowCompletionAction(
    state: StackState,
    ownerKey: string,
    hubKey: string | undefined,
    entry?: 'welcome'
) {
    const owner = state.routes[state.index];
    if (owner?.key !== ownerKey) return null;
    if (entry === 'welcome') {
        // A Main below us (legacy stacks) is popped back to; the first-start
        // stack sits on a LIVE Welcome instead — there the finished flow
        // installs Main itself, retiring Welcome with it.
        const mainIndex = state.routes
            .slice(0, state.index)
            .findIndex(route => route.name === 'Main');
        if (mainIndex < 0) {
            return {
                ...CommonActions.reset({ index: 0, routes: [{ name: 'Main' }] }),
                target: state.key,
            };
        }
        return {
            ...StackActions.pop(state.index - mainIndex),
            source: ownerKey,
            target: state.key,
        };
    }
    const doors = flowDoorsBelow(state.routes, state.index);
    const preceding = state.routes[state.index - 1 - doors];
    const hub = preceding?.name === 'AddAccount' && preceding.key === hubKey ? 1 : 0;
    return { ...StackActions.pop(1 + doors + hub), source: ownerKey, target: state.key };
}
