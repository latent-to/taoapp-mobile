/**
 * Exact fractions over BigInt, for every figure that feeds an operation (AGENTS.md, the
 * amount invariant). A price or a percentage arrives as a JS number; it enters here as the
 * exact decimal its own shortest string spells, and from then on nothing is rounded until
 * the one rounding the caller asks for, at the end.
 */
import { RAO_PER_TAO } from './amount';

export interface Ratio {
    readonly n: bigint;
    /** Always positive. */
    readonly d: bigint;
}

export const ZERO: Ratio = { n: 0n, d: 1n };
export const ONE: Ratio = { n: 1n, d: 1n };

/**
 * The exact decimal a non-negative finite JS number's round-trip string spells —
 * `0.1` is one tenth, not the binary double nearest it. Null for anything else.
 */
export function ratioOfNumber(value: number): Ratio | null {
    if (!Number.isFinite(value) || value < 0) return null;
    const match = value.toString().match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
    if (!match) return null;
    const fraction = match[2] ?? '';
    const exponent = Number(match[3] ?? '0') - fraction.length;
    const digits = BigInt(`${match[1]}${fraction}`);
    return exponent >= 0
        ? { n: digits * 10n ** BigInt(exponent), d: 1n }
        : { n: digits, d: 10n ** BigInt(-exponent) };
}

/**
 * An amount in rao as the token count it is: rao / 10^9. A price held as rao (TAO rao per
 * one whole alpha) reads the same way: rao / 10^9 TAO per alpha.
 */
export const ratioOfRao = (rao: bigint): Ratio => ({ n: rao, d: RAO_PER_TAO });

/**
 * A price that arrived as a JS number — the backend's — in rao per whole token: its exact
 * decimal, rounded to the nearest rao. The chain quotes prices to the rao, so this is the
 * same grain; nothing finer than a rao exists to keep. Null for no usable price.
 */
export function priceRaoOfNumber(price: number): bigint | null {
    const r = ratioOfNumber(price);
    if (!r || r.n <= 0n) return null;
    const rao = (2n * r.n * RAO_PER_TAO + r.d) / (2n * r.d);
    return rao > 0n ? rao : null;
}

export const mul = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.n, d: a.d * b.d });

/** Null when dividing by zero. */
export function div(a: Ratio, b: Ratio): Ratio | null {
    if (b.n === 0n) return null;
    const sign = b.n < 0n ? -1n : 1n;
    return { n: a.n * b.d * sign, d: a.d * b.n * sign };
}

export const add = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
export const sub = (a: Ratio, b: Ratio): Ratio => ({ n: a.n * b.d - b.n * a.d, d: a.d * b.d });

/** `1 + percent / 100` or `1 - percent / 100`, exactly. */
export function percentFactor(percent: number, direction: 1 | -1): Ratio | null {
    const p = ratioOfNumber(percent);
    if (!p) return null;
    const share: Ratio = { n: p.n, d: p.d * 100n };
    return direction === 1 ? add(ONE, share) : sub(ONE, share);
}

/** The ratio in rao, rounded toward negative infinity: floor(r · 10^9). */
export function floorRao(r: Ratio): bigint {
    const scaled = r.n * RAO_PER_TAO;
    const q = scaled / r.d;
    // BigInt division truncates toward zero; a negative remainder needs one more step down.
    return scaled % r.d !== 0n && scaled < 0n ? q - 1n : q;
}

export const isPositive = (r: Ratio): boolean => r.n > 0n;
