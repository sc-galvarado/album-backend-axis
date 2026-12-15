import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DetalleSorteoData, Premio, PremioData, SorteoData } from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** "Agregar premios" a un bloque (feature 5, fase 4). */

const app = createApp();
const kit = createSorteoKit(app, 'ap');
const { admin, newEvent, addPersonas, sortear } = kit;

afterAll(kit.cleanup);

type Setup = { sorteoId: string; bloqueId: string; premios: Premio[] };

/** Un sorteo con los premios dados (todos sin asignar) y un bloque vacío. */
async function setup(
    cantidades: [string, number][],
    estado: 'borrador' | 'abierto' | 'cerrado' = 'abierto',
    eventId?: string
): Promise<Setup> {
    const evento = eventId ?? (await newEvent());
    const res = await admin.post(`/api/eventos/${evento}/sorteos`, { nombre: 'Sorteo de premios' });
    const sorteoId = bodyOf<SorteoData>(res).data.sorteo.id;
    const premios: Premio[] = [];
    for (const [nombre, cantidad] of cantidades) {
        const p = await admin.post(`/api/sorteos/${sorteoId}/premios`, { nombre, cantidad });
        expect(p.status).toBe(201);
        premios.push(bodyOf<PremioData>(p).data.premio);
    }
    const block = await admin.post(`/api/sorteos/${sorteoId}/bloques`);
    expect(block.status).toBe(200);
    const bloqueId = bodyOf<DetalleSorteoData>(block).data.bloques[0]?.id ?? '';
    if (estado !== 'borrador') expect((await admin.put(`/api/sorteos/${sorteoId}/estado`, { estado })).status).toBe(200);
    return { sorteoId, bloqueId, premios };
}

const agregar = (bloqueId: string, premios: { premioId: string; cantidad: number }[]) =>
    admin.post(`/api/bloques/${bloqueId}/lugares`, { premios });

const detalleDe = async (sorteoId: string) => {
    const res = await admin.get(`/api/sorteos/${sorteoId}`);
    return bodyOf<DetalleSorteoData>(res).data;
};

describe('POST /api/bloques/:bloqueId/lugares', () => {
    it('pide la cookie y valida el body y los ids', async () => {
        expect((await request(app).post(`/api/bloques/${randomUUID()}/lugares`).send({})).status).toBe(401);
        const { bloqueId, premios } = await setup([['Premio A', 3]]);
        const a = premios[0]?.id ?? '';
        const bad = [
            {},
            { premios: [] },
            { premios: 'x' },
            { premios: [{ premioId: 'no-es-uuid', cantidad: 1 }] },
            { premios: [{ premioId: a, cantidad: 0 }] },
            { premios: [{ premioId: a, cantidad: 501 }] },
            { premios: [{ premioId: a, cantidad: 1.5 }] },
            { premios: [{ premioId: a, cantidad: 1 }, { premioId: a, cantidad: 2 }] },
            { premios: Array.from({ length: 101 }, () => ({ premioId: randomUUID(), cantidad: 1 })) }
        ];
        for (const body of bad) {
            const res = await admin.post(`/api/bloques/${bloqueId}/lugares`, body);
            expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
        }
        expect((await admin.post('/api/bloques/no-es-uuid/lugares', { premios: [] })).status).toBe(400);
        expect((await agregar(randomUUID(), [{ premioId: a, cantidad: 1 }])).status).toBe(404);
        // Nada cambió.
        expect((await detalleDe((await setup([['Premio Z', 1]])).sorteoId)).sinAsignar).toHaveLength(1);
    });

    it('agrega varios premios de una vez y los lugares quedan en el orden del inventario', async () => {
        const { sorteoId, bloqueId, premios } = await setup([['Premio A', 3], ['Premio B', 2]]);
        const [a, b] = [premios[0]?.id ?? '', premios[1]?.id ?? ''];
        // B primero en el body: igual quedan A, A, B (orden del inventario).
        const res = await agregar(bloqueId, [{ premioId: b, cantidad: 1 }, { premioId: a, cantidad: 2 }]);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodyOf(res)).toMatchObject({ title: 'Premios agregados', message: 'Agregamos 3 premios al bloque.' });
        const data = bodyOf<DetalleSorteoData>(res).data;
        expect(data.bloques[0]?.lugares.map((l) => l.premioId)).toEqual([a, a, b]);
        expect(data.sinAsignar.map((l) => l.premioId).sort()).toEqual([a, b].sort());
        expect(data.premios.map((p) => [p.enBloques, p.libres])).toEqual([[2, 1], [1, 1]]);
        expect((await detalleDe(sorteoId)).bloques[0]?.lugares).toHaveLength(3);

        // Se puede seguir sumando al mismo bloque.
        const more = await agregar(bloqueId, [{ premioId: a, cantidad: 1 }]);
        expect(bodyOf<DetalleSorteoData>(more).data.bloques[0]?.lugares).toHaveLength(4);
    });

    it('no tiene tope: más de 10 lugares en un bloque', async () => {
        const { bloqueId, premios } = await setup([['Premio C', 25]]);
        const res = await agregar(bloqueId, [{ premioId: premios[0]?.id ?? '', cantidad: 25 }]);
        expect(res.status).toBe(200);
        expect(bodyOf<DetalleSorteoData>(res).data.bloques[0]?.lugares).toHaveLength(25);
        expect(bodyOf<DetalleSorteoData>(res).data.sinAsignar).toHaveLength(0);
    });

    it('409 si pide más de los que quedan sin asignar y no agrega nada de ningún premio', async () => {
        const { sorteoId, bloqueId, premios } = await setup([['Premio A', 3], ['Premio B', 2]]);
        const res = await agregar(bloqueId, [
            { premioId: premios[0]?.id ?? '', cantidad: 2 },
            { premioId: premios[1]?.id ?? '', cantidad: 5 }
        ]);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({ title: 'No alcanzan los premios', message: 'De "Premio B" quedan 2 sin asignar.' });
        const d = await detalleDe(sorteoId);
        expect(d.bloques[0]?.lugares).toHaveLength(0);
        expect(d.sinAsignar).toHaveLength(5);
    });

    it('lo que ya está en otro bloque no cuenta como sin asignar', async () => {
        const { sorteoId, bloqueId, premios } = await setup([['Premio A', 2]]);
        const a = premios[0]?.id ?? '';
        expect((await agregar(bloqueId, [{ premioId: a, cantidad: 2 }])).status).toBe(200);
        const second = await admin.post(`/api/sorteos/${sorteoId}/bloques`);
        const other = bodyOf<DetalleSorteoData>(second).data.bloques[1]?.id ?? '';
        const res = await agregar(other, [{ premioId: a, cantidad: 1 }]);
        expect(res.status).toBe(409);
        expect(bodyOf(res).message).toBe('De "Premio A" quedan 0 sin asignar.');
    });

    it('404 con un premio de otro sorteo y no agrega nada', async () => {
        const one = await setup([['Premio A', 2]]);
        const two = await setup([['Premio X', 2]]);
        const res = await agregar(one.bloqueId, [
            { premioId: one.premios[0]?.id ?? '', cantidad: 1 },
            { premioId: two.premios[0]?.id ?? '', cantidad: 1 }
        ]);
        expect(res.status).toBe(404);
        expect(bodyOf(res).title).toBe('Premio no encontrado');
        expect((await detalleDe(one.sorteoId)).bloques[0]?.lugares).toHaveLength(0);
        expect((await detalleDe(two.sorteoId)).sinAsignar).toHaveLength(2);
        expect((await agregar(one.bloqueId, [{ premioId: randomUUID(), cantidad: 1 }])).status).toBe(404);
    });

    it('409 con el sorteo cerrado', async () => {
        const { bloqueId, premios } = await setup([['Premio A', 2]], 'cerrado');
        const res = await agregar(bloqueId, [{ premioId: premios[0]?.id ?? '', cantidad: 1 }]);
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('El sorteo está cerrado');
    });

    it('409 con un bloque sorteado y con un bloque 1 a 1 con ganadores', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 4);

        const sorted = await setup([['Premio A', 3]], 'abierto', eventId);
        const a = sorted.premios[0]?.id ?? '';
        expect((await agregar(sorted.bloqueId, [{ premioId: a, cantidad: 1 }])).status).toBe(200);
        expect((await sortear(sorted.bloqueId)).status).toBe(200);
        const drawn = await agregar(sorted.bloqueId, [{ premioId: a, cantidad: 1 }]);
        expect(drawn.status).toBe(409);
        expect(bodyOf(drawn).title).toBe('El bloque ya se sorteó');

        const half = await setup([['Premio B', 4]], 'abierto', eventId);
        const b = half.premios[0]?.id ?? '';
        expect((await agregar(half.bloqueId, [{ premioId: b, cantidad: 2 }])).status).toBe(200);
        expect((await admin.put(`/api/bloques/${half.bloqueId}/uno-a-uno`, { unoAUno: true })).status).toBe(200);
        expect((await sortear(half.bloqueId)).status).toBe(200);
        const started = await agregar(half.bloqueId, [{ premioId: b, cantidad: 1 }]);
        expect(started.status).toBe(409);
        expect(bodyOf(started).title).toBe('El bloque ya empezó a sortearse');
        expect((await detalleDe(half.sorteoId)).bloques[0]?.lugares).toHaveLength(2);
    });

    it('un bloque 1 a 1 pendiente acepta premios y sortea en el orden del inventario', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 4);
        const { bloqueId, premios } = await setup([['Premio A', 1], ['Premio B', 2]], 'abierto', eventId);
        expect((await admin.put(`/api/bloques/${bloqueId}/uno-a-uno`, { unoAUno: true })).status).toBe(200);
        await agregar(bloqueId, [{ premioId: premios[1]?.id ?? '', cantidad: 2 }]);
        await agregar(bloqueId, [{ premioId: premios[0]?.id ?? '', cantidad: 1 }]);
        const first = bodyOf<{ ganadores: { premio: { nombre: string } }[] }>(await sortear(bloqueId)).data;
        expect(first.ganadores[0]?.premio.nombre).toBe('Premio A');
    });
});
