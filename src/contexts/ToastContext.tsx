import React, { useMemo, createContext, useContext, useState, useCallback, useRef } from 'react';
import { Toast, ToastType } from '@/src/components/Toast';
import { isExtrinsicHash } from '@/src/lib/notification-navigation';
import { askToOpenActivity } from '@/src/navigation/open-activity';

interface ToastState {
    id: number;
    expiresAt: number | null;
    visible: boolean;
    message: string;
    type: ToastType;
    position: 'top' | 'bottom';
    loading: boolean;
    duration: number;
    activity: string | null;
}

export interface ToastOptions {
    type?: ToastType;
    position?: 'top' | 'bottom';
    /** Spinner + no auto-dismiss until next toast (default false). */
    loading?: boolean;
    /** Auto-hide ms; default 2500. Ignored when loading is true. */
    duration?: number;
    /** A transaction's verdict (`verdictAnnouncement`): never given up for news. */
    verdict?: boolean;
    /**
     * The extrinsic hash of the Activity row this toast is about — given only once that row
     * exists. The toast then wears the open chevron, and a tap opens the row's details sheet.
     */
    activity?: string;
}

interface ToastContextValue {
    /** Returns the toast's id, for `hideToast` — every other caller ignores it. */
    showToast: (message: string, options?: ToastOptions) => number;
    /**
     * Takes down the one toast the id names — a loading toast whose work ended without a
     * verdict to replace it. A newer toast is never touched, as the host's own hide works.
     */
    hideToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

const ToastStateContext = createContext<(ToastState & { onHide: () => void }) | undefined>(
    undefined
);

/** The one toast, drawn over the whole app — sheets included, which live in the same window. */
export function ToastHost() {
    const toast = useContext(ToastStateContext);
    if (!toast) return null;
    if (toast.expiresAt !== null && toast.expiresAt <= Date.now()) return null;
    const { activity, ...shown } = toast;
    return (
        <Toast
            key={toast.id}
            {...shown}
            {...(activity !== null ? { onOpen: () => askToOpenActivity(activity) } : {})}
        />
    );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
    // Monotonic across the provider's life: an id, once handed out, names one toast only.
    const [toastIdBox] = useState({ current: 0 });
    const [toast, setToast] = useState<ToastState>({
        id: 0,
        expiresAt: null,
        visible: false,
        message: '',
        type: 'success',
        position: 'top',
        loading: false,
        duration: 2500,
        activity: null,
    });

    // The toast on screen, readable from the stable callbacks below.
    const toastRef = useRef(toast);
    toastRef.current = toast;
    // At most one toast waits behind a protected one; the newest waiter wins, except that
    // news never displaces a waiting verdict.
    const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingIsVerdictRef = useRef(false);

    const showToast = useCallback((message: string, options?: ToastOptions) => {
        const shownId = ++toastIdBox.current;
        const loading = options?.loading ?? false;
        const type = options?.type || 'success';
        // Bad news takes longer to read than "done": an error names what happened
        // and what to do, and a toast that dies mid-sentence explains nothing.
        const restingTime = type === 'error' ? 8000 : 2500;
        const duration = loading ? 0 : (options?.duration ?? restingTime);
        const next: ToastState = {
            id: shownId,
            expiresAt: duration > 0 ? Date.now() + duration : null,
            visible: true,
            message,
            type,
            position: options?.position || 'top',
            loading,
            duration,
            // Only a row the chain could name earns the chevron: anything else leads nowhere.
            activity: isExtrinsicHash(options?.activity) ? options.activity : null,
        };
        const prev = toastRef.current;
        const protectedUntil =
            prev.visible && prev.type === 'error' && prev.expiresAt !== null
                ? prev.expiresAt
                : null;
        if (
            protectedUntil !== null &&
            protectedUntil > Date.now() &&
            type !== 'error' &&
            !loading
        ) {
            // Bad news keeps its stage: a verdict used to be erased mid-read by the
            // next "Address copied". The newcomer waits out the error's resting time.
            const verdict = options?.verdict === true;
            if (pendingTimerRef.current && pendingIsVerdictRef.current && !verdict) return shownId;
            if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
            pendingIsVerdictRef.current = verdict;
            const protectedId = prev.id;
            pendingTimerRef.current = setTimeout(() => {
                pendingTimerRef.current = null;
                pendingIsVerdictRef.current = false;
                setToast(current =>
                    current.id === protectedId
                        ? {
                              ...next,
                              expiresAt: duration > 0 ? Date.now() + duration : null,
                          }
                        : current
                );
            }, protectedUntil - Date.now());
            return shownId;
        }
        // Read by the next call before any render: an error and a success said in one
        // tick must see each other.
        toastRef.current = next;
        setToast(next);
        return shownId;
    }, []);

    const hideById = useCallback((id: number) => {
        setToast(prev => (prev.id === id ? { ...prev, visible: false } : prev));
    }, []);

    // The host's own hide — the swipe, the tap — which always means the toast on screen.
    const hideCurrent = useCallback(() => {
        setToast(prev => (prev.id === toast.id ? { ...prev, visible: false } : prev));
    }, [toast.id]);

    // The one function this hands out is already stable; wrapping it keeps the object
    // stable too, so a toast appearing does not re-render all eighteen consumers.
    const toastApi = useMemo(() => ({ showToast, hideToast: hideById }), [showToast, hideById]);

    return (
        <ToastContext.Provider value={toastApi}>
            <ToastStateContext.Provider value={{ ...toast, onHide: hideCurrent }}>
                {children}
                <ToastHost />
            </ToastStateContext.Provider>
        </ToastContext.Provider>
    );
}

export function useToast() {
    const context = useContext(ToastContext);
    if (!context) {
        throw new Error('useToast must be used within a ToastProvider');
    }
    return context;
}
