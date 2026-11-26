import React, {
    useMemo,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import { getData, storeData } from '@/src/lib/storage';
import {
    APP_MODE_STORAGE_KEY,
    decodeAppMode,
    getAppModeChangeAction,
    type AppMode,
    type SetAppModeResult,
} from '@/src/lib/app-mode';
import { useTransactionActivity } from './TransactionActivityContext';

interface AppModeContextValue {
    mode: AppMode;
    isHydrated: boolean;
    isChanging: boolean;
    setMode(mode: AppMode): Promise<SetAppModeResult>;
}

const AppModeContext = createContext<AppModeContextValue | undefined>(undefined);

export function AppModeProvider({ children }: { children: React.ReactNode }) {
    const [mode, setModeState] = useState<AppMode>('lite');
    const [isHydrated, setIsHydrated] = useState(false);
    const [isChanging, setIsChanging] = useState(false);
    const modeRef = useRef<AppMode>('lite');
    const pendingModeRef = useRef<AppMode | null>(null);
    const { isTransactionActive } = useTransactionActivity();

    useEffect(() => {
        let active = true;
        void getData<unknown>(APP_MODE_STORAGE_KEY).then(value => {
            if (active) {
                setModeState(decodeAppMode(value));
                modeRef.current = decodeAppMode(value);
                setIsHydrated(true);
            }
        });
        return () => {
            active = false;
        };
    }, []);

    const setMode = useCallback(
        async (nextMode: AppMode): Promise<SetAppModeResult> => {
            const action = getAppModeChangeAction(
                modeRef.current,
                pendingModeRef.current,
                nextMode
            );
            if (action === 'noop') return { ok: true };
            if (action === 'pending') return { ok: false, reason: 'mode-change-pending' };
            if (isTransactionActive()) {
                return { ok: false, reason: 'transaction-active' };
            }
            pendingModeRef.current = nextMode;
            setIsChanging(true);
            try {
                await storeData(APP_MODE_STORAGE_KEY, nextMode);
                modeRef.current = nextMode;
                setModeState(nextMode);
                return { ok: true };
            } catch {
                return { ok: false, reason: 'storage-error' };
            } finally {
                pendingModeRef.current = null;
                setIsChanging(false);
            }
        },
        [isTransactionActive]
    );

    const value = useMemo(
        () => ({ mode, isHydrated, isChanging, setMode }),
        [mode, isHydrated, isChanging, setMode]
    );

    return <AppModeContext.Provider value={value}>{children}</AppModeContext.Provider>;
}

export function useAppMode(): AppModeContextValue {
    const context = useContext(AppModeContext);
    if (!context) {
        throw new Error('useAppMode must be used within AppModeProvider');
    }
    return context;
}
