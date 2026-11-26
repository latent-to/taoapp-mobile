/**
 * The clock a countdown ticks by, once a block time — one timer for a whole screen, as
 * the extension's. Each read is counted from its own block and time (`estimatedBlock`), so a row
 * from an older read never ticks from a newer one. When the estimate reaches a block a read waits
 * for and no read has shown it yet, it asks for one read, once for that block: the chain says when
 * something can run, the clock only counts down to it.
 */
import { useEffect, useRef, useState } from 'react';
import { estimatedBlock } from '@/src/lib/block-countdown';
import { BLOCK_TIME_MS } from '@/src/lib/pending-transactions';

export interface CountedRead {
    readonly blockNumber: number;
    readonly readAt: number;
    /** Blocks it waits for: an announcement's maturity. */
    readonly waitsFor: readonly number[];
}

/** Now, ticking once a block time while there is anything to count. */
export function useBlockCountdown(reads: readonly CountedRead[], readAgain: () => void): number {
    const [now, setNow] = useState(() => Date.now());
    // Only what is still ahead of its read is counted: nothing ticks once all is due or done.
    const counting = reads.some(read =>
        read.waitsFor.some(block => Number.isFinite(block) && block > read.blockNumber)
    );
    // A read from before this screen opened (a last-good one) is not read again for: the
    // screen's own read is already on its way.
    const openedAt = useRef(Date.now());
    useEffect(() => {
        if (!counting) return undefined;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), BLOCK_TIME_MS);
        return () => clearInterval(timer);
    }, [counting]);

    const asked = useRef(new Set<string>());
    const readAgainRef = useRef(readAgain);
    readAgainRef.current = readAgain;
    useEffect(() => {
        for (const read of reads) {
            if (read.readAt < openedAt.current) continue;
            const estimated = estimatedBlock(read.blockNumber, read.readAt, now);
            const due = read.waitsFor.find(
                block =>
                    Number.isFinite(block) &&
                    block > read.blockNumber &&
                    block <= estimated &&
                    !asked.current.has(`${block}`)
            );
            if (due === undefined) continue;
            asked.current.add(`${due}`);
            readAgainRef.current();
            return;
        }
        // The reads are looked at on each tick; a new array of the same reads starts nothing.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [now]);
    return now;
}
