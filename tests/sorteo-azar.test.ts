import type * as NodeCrypto from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';

/** El azar del sorteo con `crypto.randomInt` determinista (feature 4, fase 3). */

const { calls } = vi.hoisted(() => ({ calls: [] as [number, number][] }));
vi.mock('node:crypto', async (importOriginal) => {
    const original = await importOriginal<typeof NodeCrypto>();
    return {
        ...original,
        // Determinista pero solo para el sorteo (min, max): siempre el mínimo.
        randomInt: ((min: number, max?: number) => {
            if (max === undefined) return original.randomInt(min);
            calls.push([min, max]);
            return min;
        }) as typeof original.randomInt
    };
});

const { createApp } = await import('../src/app.js');
const { createSorteoKit } = await import('./sorteo-kit.js');

const kit = createSorteoKit(createApp(), 'a');
afterAll(kit.cleanup);

describe('el azar', () => {
    it('los premios se reparten según la mezcla y no según el orden del bloque', async () => {
        const eventId = await kit.newEvent();
        await kit.addPersonas(eventId, 4);
        const r = await kit.newSorteo(eventId, [['Premio A', 1], ['Premio B', 1], ['Premio C', 1]], 3);
        const block = r.detalle.bloques[0];
        // El bloque tiene los lugares agrupados por inventario: A, B, C.
        expect(block?.lugares.map((l) => l.premioId)).toEqual(r.premios.map((p) => p.id));
        calls.length = 0;
        const res = await kit.sortearOk(block?.id ?? '');
        // Fisher-Yates con el mínimo siempre: [A, B, C] queda [B, C, A].
        expect(res.ganadores.map((g) => g.premio.nombre)).toEqual(['Premio B', 'Premio C', 'Premio A']);
        // Y los ganadores salen por boleto (el mínimo siempre elige al primero del pool).
        const boletos = res.ganadores.map((g) => g.boleto);
        expect(boletos).toEqual([...boletos].sort((x, y) => x - y));
        // Usó randomInt para elegir 3 (parcial) y para mezclar 3 lugares (2 pasos).
        expect(calls.length).toBe(3 + 2);
    });
});
