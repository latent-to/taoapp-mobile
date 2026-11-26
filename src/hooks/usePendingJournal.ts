/**
 * The journal of transactions in the air, as the Pending pages read it: which items an action
 * was sent for and are not settled on the block they are read on ("checking"), and which
 * accounts still hold a transaction a new signature would have to wait for — asked ahead of the
 * signature, with its own words.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    BLOCK_TIME_MS,
    blocksUntilAccountSettles,
    isPendingItemHeld,
    pendingItemsInFlight,
    readPendingTransactions,
    subscribeToPendingTransactions,
} from '@/src/lib/pending-transactions';
import { accountBusy, type AccountBusy } from '@/src/lib/routed-signing';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';

const NONE: ReadonlySet<string> = new Set();

/**
 * Whether a Pending item reads "checking": an action sent for it has no verdict yet, or it
 * landed past the finalized block the item was read on (`readBlock`) — until a read reaches it
 * the item would look as before, and its action could be signed a second time.
 */
export function usePendingItemChecking(): (item: string, readBlock: number) => boolean {
    const { generation } = useNetwork();
    const [inFlight, setInFlight] = useState<ReadonlySet<string>>(NONE);
    const [token, setToken] = useState(0);
    useEffect(() => subscribeToPendingTransactions(() => setToken(value => value + 1)), []);
    useFocusEffect(
        useCallback(() => {
            let live = true;
            readPendingTransactions()
                .then(entries => {
                    if (live) setInFlight(pendingItemsInFlight(entries));
                })
                .catch(() => undefined);
            return () => {
                live = false;
            };
        }, [generation, token])
    );
    return (item, readBlock) => inFlight.has(item) || isPendingItemHeld(item, readBlock);
}

type ChainReader = {
    accountNonce(address: string): Promise<number>;
    headBlockNumber(): Promise<number>;
};

/**
 * One reading of the journal against the chain, kept on screen: made when the page is in view,
 * again whenever the journal changes or `refresh` is called, and again a block later while the
 * last answer asks for it (`again`). Without a key to read for, or without a chain to ask, the
 * answer is `empty`; before the first answer, `initial`. The last answer stays while a new key
 * is read.
 */
function useJournalReading<T>(
    key: string,
    read: ((chain: ChainReader) => Promise<{ value: T; again: boolean }>) | null,
    empty: () => T,
    initial: () => T = empty
): [T, () => void] {
    const { generation } = useNetwork();
    const [value, setValue] = useState<T>(initial);
    const [token, setToken] = useState(0);
    const reading = useRef(read);
    reading.current = read;
    const emptyOf = useRef(empty);
    emptyOf.current = empty;
    useEffect(() => subscribeToPendingTransactions(() => setToken(next => next + 1)), []);
    useFocusEffect(
        useCallback(() => {
            const readNow = reading.current;
            if (readNow === null) {
                setValue(emptyOf.current());
                return undefined;
            }
            let chain: ReturnType<typeof getActiveSubtensorClient>;
            try {
                chain = getActiveSubtensorClient();
            } catch {
                // No chain to ask: nothing is said ahead; the signature still asks itself.
                setValue(emptyOf.current());
                return undefined;
            }
            let live = true;
            let timer: ReturnType<typeof setTimeout> | null = null;
            readNow({
                accountNonce: (address: string) => chain.getAccountNonce(address),
                headBlockNumber: () => chain.getBlockNumber(),
            })
                .then(answer => {
                    if (!live) return;
                    setValue(answer.value);
                    // A wait counts down by the block: asked again at the next one while it lasts.
                    if (answer.again) timer = setTimeout(() => setToken(v => v + 1), BLOCK_TIME_MS);
                })
                // A read that throws says nothing ahead, as one with no chain to ask: the
                // signature still asks itself.
                .catch(() => {
                    if (live) setValue(emptyOf.current());
                });
            return () => {
                live = false;
                if (timer) clearTimeout(timer);
            };
        }, [key, generation, token])
    );
    const refresh = useCallback(() => setToken(next => next + 1), []);
    return [value, refresh];
}

/**
 * How many blocks each account must still wait before it may sign again — the very answer the
 * signature itself gets (`blocksUntilAccountSettles`); absent when it need not wait. Asked again
 * when the journal changes, and block by block while any account waits.
 */
export function useSettlingBlocks(addresses: readonly string[]): ReadonlyMap<string, number> {
    const signature = [...new Set(addresses)].sort().join(',');
    const [blocks] = useJournalReading<ReadonlyMap<string, number>>(
        signature,
        signature === ''
            ? null
            : reader =>
                  Promise.all(
                      signature.split(',').map(async address => {
                          const wait = await blocksUntilAccountSettles(address, reader).catch(
                              () => 0
                          );
                          return [address, wait] as const;
                      })
                  ).then(read => {
                      const waiting = new Map(read.filter(([, wait]) => wait > 0));
                      return { value: waiting, again: waiting.size > 0 };
                  }),
        () => new Map()
    );
    return blocks;
}

/**
 * Whether the accounts a signature spends from have a transaction whose outcome is not known
 * yet (`accountBusy`), said before the slide (Send, Swap): `targets` the accounts it spends from,
 * `leaf` the key a route signs with. 'unknown' until the first answer for the account on this
 * network; a new relay or leaf keeps the last answer while it is read. A read that fails says free — the
 * signature asks again itself. Asked again by the block while busy, and on `refresh`.
 */
export function useAccountBusy(input: {
    readonly targets: readonly string[];
    readonly leaf: string | null;
}): AccountBusy & {
    readonly known: boolean;
    /** Changes with every answer read, so a caller can tell a fresh one from the last. */
    readonly answered: number;
    readonly refresh: () => void;
} {
    const { generation } = useNetwork();
    const targets = input.targets.join(',');
    // Whose answer it is: the account on this network. A relay beside it, or a route's leaf,
    // changes what is read, not whose page it is — the last answer holds while it is read.
    const owner = `${generation}:${input.targets[0] ?? ''}`;
    const key = `${generation}:${targets}|${input.leaf ?? ''}`;
    const free = { busy: false, blocks: null, address: null } as const;
    const [answer, refresh] = useJournalReading<
        AccountBusy & { readonly owner: string | null; readonly answered: number }
    >(
        key,
        targets === ''
            ? null
            : reader =>
                  accountBusy({ targets: targets.split(','), leaf: input.leaf }, reader)
                      .catch(() => free)
                      .then(found => ({
                          value: { ...found, owner, answered: Date.now() },
                          again: found.busy,
                      })),
        () => ({ ...free, owner, answered: Date.now() }),
        () => ({ ...free, owner: null, answered: 0 })
    );
    if (answer.owner !== owner) return { ...free, known: false, answered: 0, refresh };
    return {
        busy: answer.busy,
        blocks: answer.blocks,
        address: answer.address,
        known: true,
        answered: answer.answered,
        refresh,
    };
}
