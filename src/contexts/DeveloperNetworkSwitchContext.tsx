import React, {
    useMemo,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import { AccessibilityInfo } from 'react-native';
import type { KnownTaoNetworkId, TaoNetworkId } from '@/src/config/tao-network';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import {
    DeveloperNetworkSwitchController,
    type DeveloperNetworkSwitchResult,
} from '@/src/lib/developer-network-switch';
import { getNetworkDisplayName, getNetworkSwitchReadiness } from '@/src/lib/network-ux';

export interface DeveloperNetworkSwitchProgress {
    readonly target: TaoNetworkId;
    readonly phase: 'switching' | 'warming' | 'failed';
    readonly message?: string;
    readonly startGeneration: number;
}

interface DeveloperNetworkSwitchContextValue {
    readonly progress: DeveloperNetworkSwitchProgress | null;
    selectNetwork(networkId: KnownTaoNetworkId): Promise<DeveloperNetworkSwitchResult>;
    selectCustomRpc(endpoint: string): Promise<DeveloperNetworkSwitchResult>;
    dismissFailure(): void;
}

const DeveloperNetworkSwitchContext = createContext<DeveloperNetworkSwitchContextValue | null>(
    null
);

export function DeveloperNetworkSwitchProvider({ children }: { children: React.ReactNode }) {
    const { profile, switchNetwork, switchCustomRpc, generation } = useNetwork();
    const subtensor = useContext(SubtensorContext);
    const portfolio = usePortfolio();
    const taoUsd = useTaoUsdPrice();
    const profileRef = useRef(profile);
    const switchRef = useRef(switchNetwork);
    const switchCustomRef = useRef(switchCustomRpc);
    const generationRef = useRef(generation);
    profileRef.current = profile;
    switchRef.current = switchNetwork;
    switchCustomRef.current = switchCustomRpc;
    generationRef.current = generation;
    const [progress, setProgress] = useState<DeveloperNetworkSwitchProgress | null>(null);
    const controllerRef = useRef<DeveloperNetworkSwitchController | null>(null);
    const operationRef = useRef<Promise<DeveloperNetworkSwitchResult> | null>(null);
    const completionRef = useRef<((result: DeveloperNetworkSwitchResult) => void) | null>(null);

    if (!controllerRef.current) {
        controllerRef.current = new DeveloperNetworkSwitchController(
            () => profileRef.current.id,
            networkId => switchRef.current(networkId)
        );
    }

    const selectNetwork = useCallback((networkId: KnownTaoNetworkId) => {
        if (operationRef.current) return operationRef.current;
        const startGeneration = generationRef.current;
        const operation = (async (): Promise<DeveloperNetworkSwitchResult> => {
            setProgress({ target: networkId, phase: 'switching', startGeneration });
            const result = await controllerRef.current!.select(networkId);
            if (result.status !== 'switched') {
                setProgress(null);
                return result;
            }
            setProgress({ target: networkId, phase: 'warming', startGeneration });
            return await new Promise<DeveloperNetworkSwitchResult>(resolve => {
                completionRef.current = resolve;
            });
        })().finally(() => {
            operationRef.current = null;
        });
        operationRef.current = operation;
        return operation;
    }, []);

    const selectCustomRpc = useCallback((endpoint: string) => {
        if (operationRef.current) return operationRef.current;
        const startGeneration = generationRef.current;
        const operation = (async (): Promise<DeveloperNetworkSwitchResult> => {
            setProgress({ target: 'custom', phase: 'switching', startGeneration });
            try {
                await switchCustomRef.current(endpoint);
            } catch (error) {
                setProgress(null);
                return {
                    status: 'failed',
                    message:
                        error instanceof Error ? error.message : 'Could not connect to Custom RPC.',
                };
            }
            setProgress({ target: 'custom', phase: 'warming', startGeneration });
            return await new Promise<DeveloperNetworkSwitchResult>(resolve => {
                completionRef.current = resolve;
            });
        })().finally(() => {
            operationRef.current = null;
        });
        operationRef.current = operation;
        return operation;
    }, []);

    useEffect(() => {
        if (!progress || progress.phase !== 'warming' || !subtensor) return;
        const readiness = getNetworkSwitchReadiness({
            target: progress.target,
            activeNetwork: profile.id,
            startGeneration: progress.startGeneration,
            activeGeneration: generation,
            subtensorReadyGeneration: subtensor.readyGeneration,
            subnetMetadataStatus: subtensor.subnetMetadataStatus,
            subnetMetadataError: subtensor.subnetMetadataError,
            subnetMetadataErrorGeneration: subtensor.subnetMetadataErrorGeneration,
            subnetTradeError: subtensor.subnetTradeError,
            subnetTradeErrorGeneration: subtensor.subnetTradeErrorGeneration,
            portfolioReadyGeneration: portfolio.snapshotNetworkGeneration,
            portfolioChainError: portfolio.chainError,
            portfolioChainErrorGeneration: portfolio.chainErrorGeneration,
            taoUsdReadyGeneration: taoUsd.readyGeneration,
            taoUsdErrorGeneration: taoUsd.errorGeneration,
        });
        if (readiness.status === 'waiting') return;
        const complete = completionRef.current;
        completionRef.current = null;
        if (readiness.status === 'failed') {
            setProgress({ ...progress, phase: 'failed', message: readiness.message });
            complete?.({ status: 'failed', message: readiness.message });
            return;
        }
        setProgress(null);
        AccessibilityInfo.announceForAccessibility(
            `Network changed to ${getNetworkDisplayName(progress.target)}`
        );
        complete?.({ status: 'switched' });
    }, [generation, portfolio, profile.id, progress, subtensor, taoUsd]);

    const dismissFailure = useCallback(() => {
        setProgress(current => (current?.phase === 'failed' ? null : current));
    }, []);

    useEffect(
        () => () => {
            completionRef.current?.({
                status: 'failed',
                message: 'Network switch was interrupted.',
            });
            completionRef.current = null;
        },
        []
    );

    const value = useMemo(
        () => ({ progress, selectNetwork, selectCustomRpc, dismissFailure }),
        [progress, selectNetwork, selectCustomRpc, dismissFailure]
    );

    return (
        <DeveloperNetworkSwitchContext.Provider value={value}>
            {children}
        </DeveloperNetworkSwitchContext.Provider>
    );
}

export function useDeveloperNetworkSwitch(): DeveloperNetworkSwitchContextValue {
    const value = useContext(DeveloperNetworkSwitchContext);
    if (!value) {
        throw new Error(
            'useDeveloperNetworkSwitch must be used within DeveloperNetworkSwitchProvider'
        );
    }
    return value;
}
