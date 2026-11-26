/**
 * The one lockout clock every PIN surface shares: the counter read on mount,
 * a one-second tick that runs only while a wait is live, and the derived
 * status line — so the lock screen, the fresh-auth overlay and the PIN-change
 * screen can never drift apart or freeze their countdowns.
 */
import { useCallback, useEffect, useState } from 'react';
import {
    computePinLockout,
    describePinWait,
    PIN_EXHAUSTED_MESSAGE,
    type AppLockPinAttempts,
    type PinLockoutStatus,
} from '@/src/lib/app-lock-pin';

export interface PinLockoutView {
    attempts: AppLockPinAttempts | null;
    lockout: PinLockoutStatus | null;
    /** A live, counting-down wait (exhausted is not "waiting" — it never ends). */
    waiting: boolean;
    exhausted: boolean;
    /** "Try again in N minutes." / the exhausted line; null when entry is free. */
    statusLine: string | null;
    /** Feed a verify outcome's attempts back in (cheaper than a re-read). */
    noteAttempts: (attempts: AppLockPinAttempts) => void;
    refresh: () => void;
}

export function usePinLockoutStatus(
    readPinAttempts: () => Promise<AppLockPinAttempts>,
    /** Bump to force a re-read (the lock screen keys this on the generation). */
    refreshKey: unknown = null
): PinLockoutView {
    const [attempts, setAttempts] = useState<AppLockPinAttempts | null>(null);
    const [nowTick, setNowTick] = useState(() => Date.now());

    useEffect(() => {
        let active = true;
        void readPinAttempts().then(value => {
            if (!active) return;
            setAttempts(value);
            setNowTick(Date.now());
        });
        return () => {
            active = false;
        };
    }, [readPinAttempts, refreshKey]);

    const lockout = attempts ? computePinLockout(attempts, nowTick) : null;
    const exhausted = lockout?.exhausted === true;
    const waiting = lockout !== null && lockout.lockedOut && !exhausted;

    useEffect(() => {
        if (!waiting) return;
        const timer = setInterval(() => setNowTick(Date.now()), 1_000);
        return () => clearInterval(timer);
    }, [waiting]);

    const noteAttempts = useCallback((value: AppLockPinAttempts) => {
        setAttempts(value);
        setNowTick(Date.now());
    }, []);

    const refresh = useCallback(() => {
        void readPinAttempts().then(value => {
            setAttempts(value);
            setNowTick(Date.now());
        });
    }, [readPinAttempts]);

    return {
        attempts,
        lockout,
        waiting,
        exhausted,
        statusLine: exhausted
            ? PIN_EXHAUSTED_MESSAGE
            : waiting && lockout
              ? describePinWait(lockout.remainingMs)
              : null,
        noteAttempts,
        refresh,
    };
}
