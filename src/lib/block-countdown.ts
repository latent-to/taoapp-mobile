/**
 * How long until a block, said in words (§7.5): counted from the last block read, at
 * `BLOCK_TIME_MS` a block, always rounded up — a wait is never said shorter than it is. It ticks
 * as the extension's does: the block is estimated from when it was read, one block per
 * block time, until the next read says where the chain is. Pure.
 */
import { groupThousands } from './group-thousands';
import { BLOCK_TIME_MS } from './pending-transactions';

const MINUTE_MS = 60_000;
const SECOND_MS = 1_000;

/**
 * The block the chain is likely at `now`, from the block read at `readAt`: one more each block
 * time since. Counted from when the read came back — later than the block itself was made — so
 * the wait it gives is never shorter than the chain's.
 */
export function estimatedBlock(readBlock: number, readAt: number, now: number): number {
    return readBlock + Math.max(0, Math.floor((now - readAt) / BLOCK_TIME_MS));
}

/**
 * A wait for `maturity`, as a countdown says it: blocks still to go on the estimate, but never
 * none until a block read says so — "ready" is the chain's word, not the clock's. Infinity when it
 * can never run; zero only when the read block is there.
 */
export function blocksToWait(maturity: number, readBlock: number, estimated: number): number {
    if (!Number.isFinite(maturity)) return Infinity;
    if (readBlock >= maturity) return 0;
    return Math.max(1, maturity - estimated);
}

/** "~2 min 24 s": the time those blocks take. */
export function countdownTime(blocks: number): string {
    const ms = blocks * BLOCK_TIME_MS;
    if (ms >= 60 * MINUTE_MS) return `~${countdownWords(blocks)}`;
    const minutes = Math.floor(ms / MINUTE_MS);
    const seconds = Math.ceil((ms % MINUTE_MS) / SECOND_MS);
    const time =
        minutes === 0
            ? `${seconds} s`
            : seconds === 0
              ? `${minutes} min`
              : `${minutes} min ${seconds} s`;
    return `~${time}`;
}

/** "~12 blocks (~2 min 24 s)": the blocks still to wait and their time, as the extension says it. */
export function countdownLine(blocks: number): string {
    const count = `~${groupThousands(String(blocks))} ${blocks === 1 ? 'block' : 'blocks'}`;
    return `${count} (${countdownTime(blocks)})`;
}

/** Blocks still to wait for `target`, from `current`; never below zero. */
export function blocksLeft(target: number, current: number): number {
    return Math.max(0, target - current);
}

/**
 * The block an announcement made at `height` can be executed from: its delay counted from
 * there, the smallest delay of the relations it may be executed through (§3.3).
 */
export function announcementMaturity(height: number, delays: readonly number[]): number {
    if (delays.length === 0) throw new Error('An announcement without a relation to run it');
    return height + Math.min(...delays);
}

/**
 * How long ago, from `blocks` gone by, in its largest unit — "just now", "5 min ago", "3 h ago",
 * "2 d ago": an age read at a glance, not a countdown to trust to the minute.
 */
export function agoWords(blocks: number): string {
    const minutes = Math.floor((Math.max(0, blocks) * BLOCK_TIME_MS) / MINUTE_MS);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    return `${Math.floor(hours / 24)} d ago`;
}

/** "now", "5 min", "3 h 20 min", "2 d 4 h" — a wait of `blocks`, rounded up to the minute. */
export function countdownWords(blocks: number): string {
    if (blocks <= 0) return 'now';
    const minutes = Math.ceil((blocks * BLOCK_TIME_MS) / MINUTE_MS);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    if (hours < 24) return restMinutes === 0 ? `${hours} h` : `${hours} h ${restMinutes} min`;
    // Days and hours: the hours rounded up, so the wait is still never said shorter.
    const totalHours = Math.ceil(minutes / 60);
    const days = Math.floor(totalHours / 24);
    const restHours = totalHours % 24;
    return restHours === 0 ? `${days} d` : `${days} d ${restHours} h`;
}
