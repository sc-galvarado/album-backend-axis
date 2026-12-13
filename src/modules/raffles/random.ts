import { randomInt } from 'node:crypto';

/**
 * El azar del sorteo: solo `crypto.randomInt` (nunca `Math.random`), solo en el backend.
 */

/** Elige `count` elementos distintos con un Fisher-Yates parcial (el orden del resultado es el de salida). */
export function pickDistinct<T>(items: readonly T[], count: number): T[] {
    const pool = [...items];
    const take = Math.min(count, pool.length);
    for (let i = 0; i < take; i += 1) {
        const j = randomInt(i, pool.length);
        const current = pool[i] as T;
        pool[i] = pool[j] as T;
        pool[j] = current;
    }
    return pool.slice(0, take);
}

/** Una mezcla completa (Fisher-Yates) de una copia de la lista. */
export function shuffle<T>(items: readonly T[]): T[] {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i -= 1) {
        const j = randomInt(0, i + 1);
        const current = result[i] as T;
        result[i] = result[j] as T;
        result[j] = current;
    }
    return result;
}

/** Un elemento al azar de una lista que no está vacía. */
export function pickOne<T>(items: readonly T[]): T {
    const item = items[randomInt(0, items.length)];
    if (item === undefined) throw new Error('No hay de dónde elegir');
    return item;
}
