/**
 * The pure proxies still being created on the network in view, whoever their spawner: kept
 * before signing, settled from the finalized chain whenever one is kept or the app comes to the
 * front, and again every little while one stays open — a pure that landed is kept on this
 * device, one a multisig holds waits for its approvals, one that never landed is let go (§10.7).
 * Run once, by `PureIntentsHost`; only while the app is in front and unlocked, and not at all
 * while nothing is open.
 *
 * Bound to the network it started on: the client and the network are taken together, and a
 * switch since stops every write, so one network's chain never settles another's intent. Old
 * blocks are read through the historical endpoint where the network has one: a lite node keeps
 * the events of recent blocks only.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { v4 as uuidv4 } from 'uuid';
import { useWallet } from '@/src/hooks/useWallet';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { keepPureProxyAccount } from '@/src/lib/account-definitions';
import { suggestAccountName } from '@/src/lib/account-name';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    WRITE_REFUSALS,
} from '@/src/lib/network-cache-scope';
import { accountSs58 } from '@/src/lib/proxy-relations';
import type { CreatedPure } from '@/src/lib/routed-signing';
import {
    canStopFollowing,
    isPureIntent,
    OPEN_PURE_STATES,
    pureAnsweringIntent,
    settleOpenedPureIntent,
    settlePureIntent,
    STOP_FOLLOWING,
    type PureIntent,
} from '@/src/lib/pure-creation';
import {
    getActiveSubtensorClient,
    getHistoricalSubtensorClient,
} from '@/src/lib/subtensor-client-owner';
import {
    loadScopedRecoveryPackage,
    readIntents,
    subscribeIntents,
    updateIntent,
} from '@/src/lib/wallet-recovery-store';

/** How often an unsettled creation is asked about while the app is in front. */
const SETTLE_EVERY_MS = 15_000;
const NONE_CHECKED: ReadonlySet<string> = new Set();
/**
 * An intent still `signing` this long after it was kept was never sent: its hash is written
 * before publication, so a signature that went out would have left it `submitted`. Well past
 * a whole era (64 blocks, about 13 minutes), so a slow device signature is still in time.
 */
const NEVER_SENT_MS = 60 * 60_000;

export function usePureIntents() {
    const { reloadWallets, labelsOnDevice } = useWallet();
    const { generation } = useNetwork();
    const { state: lockState } = useAppLock();
    const unlocked =
        lockState.status === 'disabled' ||
        (lockState.status === 'enabled' && lockState.session === 'unlocked');
    const [foreground, setForeground] = useState(AppState.currentState === 'active');
    const [intents, setIntents] = useState<readonly PureIntent[]>([]);
    // The open creations the chain answered for since the app came to the front: until then,
    // what one waits on is only what was last seen, and a page says it is checking.
    const [checked, setChecked] = useState<ReadonlySet<string>>(NONE_CHECKED);
    const [token, setToken] = useState(0);
    const names = labelsOnDevice;
    // A run under way is never cut short by an intent moved meanwhile — its own moves among
    // them, or a pure kept would go unlisted: it reads again once it ends.
    const running = useRef(false);
    const movedMeanwhile = useRef(false);

    useEffect(() => {
        const app = AppState.addEventListener('change', state => {
            setForeground(state === 'active');
            if (state === 'active') setChecked(NONE_CHECKED);
        });
        const kept = subscribeIntents(() => {
            if (running.current) movedMeanwhile.current = true;
            else setToken(value => value + 1);
        });
        return () => {
            app.remove();
            kept();
        };
    }, []);

    useEffect(() => {
        if (!unlocked || !foreground) return;
        let active = true;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const run = async () => {
            // Taken together, before any wait: the intents, the chain and the network.
            const scope = captureNetworkCacheScope();
            const client = getActiveSubtensorClient();
            const history = getHistoricalSubtensorClient() ?? client;
            const current = () => active && isNetworkCacheScopeActive(scope);
            const genesis = scope.genesisHash;
            const isOpen = (intent: PureIntent) => OPEN_PURE_STATES.includes(intent.state);
            const every = async () => (await readIntents(scope)).filter(isPureIntent);
            // Read and then kept up within the pass: a pure answers one creation, not two.
            let all = await every();
            const own = all.filter(isOpen);
            if (!current()) return;
            setIntents(own);
            if (own.length === 0) return;
            const table = await client.getProxyFilterTable();
            const indexOf = (name: string) =>
                table.types.find(type => type.name === name)?.index ?? null;
            let settled = false;
            const answered: string[] = [];
            const keptPures = Object.values(
                (await loadScopedRecoveryPackage(scope)).networks[genesis.toLowerCase()]
                    ?.pureMetas ?? {}
            );
            for (const intent of own) {
                if (!current()) return;
                // Kept by another way already: nothing is left to find on chain.
                const kept = pureAnsweringIntent(intent, keptPures, all);
                if (kept) {
                    await updateIntent(
                        scope,
                        intent.id,
                        { state: 'settled', pure: kept.address },
                        still => still.state === intent.state
                    ).catch(error => console.warn('[usePureIntents] could not close:', error));
                    all = all.map(entry =>
                        entry.id === intent.id ? { ...entry, pure: kept.address } : entry
                    );
                    settled = true;
                    continue;
                }
                if (
                    intent.state === 'signing' &&
                    Date.now() - Date.parse(intent.createdAt) > NEVER_SENT_MS
                ) {
                    // Only if still unsent: a signature finishing now has made it `submitted`.
                    await updateIntent(
                        scope,
                        intent.id,
                        { state: 'absent' },
                        kept => kept.state === 'signing'
                    );
                    settled = true;
                    continue;
                }
                const keep = (created: Extract<CreatedPure, { status: 'created' }>) => {
                    if (!current()) throw new Error(WRITE_REFUSALS['network-changed']);
                    return keepPureProxyAccount({
                        id: uuidv4(),
                        label: intent.label || suggestAccountName(names),
                        createdAt: new Date().toISOString(),
                        genesis,
                        meta: {
                            address: accountSs58(created.pure),
                            spawner: accountSs58(created.spawner),
                            proxyType: created.proxyType,
                            index: created.index,
                            height: created.height,
                            extIndex: created.extIndex,
                        },
                        proxyTypeIndex: indexOf(created.proxyType),
                        scope,
                    });
                };
                const update = (patch: Partial<PureIntent>) => {
                    // Another network's chain never settles this one's intent.
                    if (!current()) throw new Error(WRITE_REFUSALS['network-changed']);
                    // A person who stopped following it meanwhile is not overruled.
                    return updateIntent(
                        scope,
                        intent.id,
                        patch,
                        still => still.state === intent.state
                    );
                };
                if (intent.state === 'opened') {
                    // Waiting on a record of the chain: followed to where it went.
                    const opened = await settleOpenedPureIntent(
                        {
                            chain: {
                                finalizedHeight: async () => {
                                    const height = await client.getBlockNumberForHash(
                                        await client.getFinalizedBlockHash()
                                    );
                                    if (height === null) throw new Error('No finalized block');
                                    return height;
                                },
                                blockHashAt: height => history.getBlockHashAt(height),
                                storageAt: (hash, pallet, item, ...args) =>
                                    history.readStorageAtBlock(hash, pallet, item, ...args),
                                blockEvents: hash => history.getBlockEvents(hash),
                                extrinsicCallAt: (hash, index) =>
                                    history.extrinsicCallTreeAt(hash, index),
                                proxyTypeIndexOf: indexOf,
                            },
                            keep,
                            update,
                            // Not a move: this run is not read again for it.
                            noteSeen: height => {
                                if (!current()) throw new Error(WRITE_REFUSALS['network-changed']);
                                return updateIntent(
                                    scope,
                                    intent.id,
                                    { lastSeen: height },
                                    undefined,
                                    { quiet: true }
                                );
                            },
                        },
                        intent
                    ).catch(error => {
                        console.warn('[usePureIntents] could not capture:', error);
                        return 'unknown' as const;
                    });
                    if (opened === 'settled') settled = true;
                    if (opened !== 'unknown') answered.push(intent.id);
                    continue;
                }
                const outcome = await settlePureIntent(
                    {
                        chain: {
                            getFinalizedBlockHash: () => client.getFinalizedBlockHash(),
                            getBlockNumberForHash: hash => client.getBlockNumberForHash(hash),
                            findExtrinsicInRange: (hash, from, to, route) =>
                                history.findExtrinsicInRange(hash, from, to, route),
                            getExtrinsicEvents: receipt => history.getExtrinsicEvents(receipt),
                        },
                        proxyTypeIndexOf: indexOf,
                        keep,
                        update,
                    },
                    intent
                ).catch(error => {
                    console.warn('[usePureIntents] could not settle:', error);
                    return { status: 'unknown' as const };
                });
                if (outcome.status !== 'unknown') {
                    settled = true;
                    answered.push(intent.id);
                }
            }
            if (settled && current()) await reloadWallets();
            const left = (await every()).filter(isOpen);
            if (!current()) return;
            setIntents(left);
            if (answered.length > 0) {
                setChecked(before => new Set([...before, ...answered]));
            }
            // Not final yet: asked again shortly, for as long as the app stays in front.
            if (
                left.some(
                    intent =>
                        intent.state !== 'opened' ||
                        (intent.waitsOn !== undefined && intent.shareNeeded !== true)
                )
            ) {
                timer = setTimeout(() => setToken(value => value + 1), SETTLE_EVERY_MS);
            }
        };
        running.current = true;
        movedMeanwhile.current = false;
        void run()
            .catch(error => console.warn('[usePureIntents] read failed:', error))
            .finally(() => {
                if (!active) return;
                running.current = false;
                if (movedMeanwhile.current) setToken(value => value + 1);
            });
        return () => {
            active = false;
            running.current = false;
            if (timer) clearTimeout(timer);
        };
        // `names` only names a pure kept on the way; it never starts a read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [generation, token, reloadWallets, unlocked, foreground]);

    const refresh = useCallback(() => setToken(value => value + 1), []);
    const stopFollowing = useCallback(async (intent: PureIntent) => {
        if (!canStopFollowing(intent)) return;
        const { patch, onlyIf } = STOP_FOLLOWING;
        await updateIntent(captureNetworkCacheScope(), intent.id, patch, onlyIf);
    }, []);
    return { intents, checked, refresh, stopFollowing };
}
