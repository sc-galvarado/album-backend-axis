import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { raffleBlocks, raffleWinners } from '../src/modules/raffles/schema.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** El sorteo de un bloque (feature 4, fase 3). */

const app = createApp();
const kit = createSorteoKit(app, 's');
const { admin, newEvent, addPersona, addPersonas, newSorteo, sortear, sortearOk, detalle, tombola } = kit;

afterAll(kit.cleanup);

const winnersOf = (blockId: string) => db.select().from(raffleWinners).where(eq(raffleWinners.blockId, blockId));

describe('sin cookie', () => {
    it('da 401', async () => {
        expect((await request(app).post(`/api/bloques/${randomUUID()}/sortear`)).status).toBe(401);
        expect((await request(app).get(`/api/sorteos/${randomUUID()}/tombola`)).status).toBe(401);
    });
});

describe('validación y 404', () => {
    it('ids inválidos dan 400 y desconocidos 404', async () => {
        const bad = await admin.post('/api/bloques/no-es-uuid/sortear');
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('bloqueId');
        expect((await admin.get('/api/sorteos/no-es-uuid/tombola')).status).toBe(400);
        const nf = await sortear(randomUUID());
        expect(nf.status).toBe(404);
        expect(bodyOf(nf).title).toBe('Bloque no encontrado');
        const nr = await admin.get(`/api/sorteos/${randomUUID()}/tombola`);
        expect(nr.status).toBe(404);
        expect(bodyOf(nr).title).toBe('Sorteo no encontrado');
    });
});

describe('un sorteo correcto', () => {
    it('elige distintos elegibles, asigna cada lugar una vez y deja de ser elegibles también en otro sorteo', async () => {
        const eventId = await newEvent();
        const people = await addPersonas(eventId, 6);
        const a = await newSorteo(eventId, [['Smart TV', 1], ['Vale', 3]], 3);
        const b = await newSorteo(eventId, [['Cafetera', 2]], 2);
        const block = a.detalle.bloques[0];
        expect(block?.lugares).toHaveLength(3);

        const result = await sortearOk(block?.id ?? '');
        expect(result.bloque).toMatchObject({ id: block?.id, numero: 1 });
        expect(result.ganadores.map((g) => g.orden)).toEqual([1, 2, 3]);
        const boletos = result.ganadores.map((g) => g.boleto);
        expect(new Set(boletos).size).toBe(3);
        const validBoletos = new Set(people.map((p) => p.boleto));
        expect(boletos.every((n) => validBoletos.has(n))).toBe(true);
        expect(result.ganadores.map((g) => g.premio.nombre).sort()).toEqual(['Smart TV', 'Vale', 'Vale']);
        expect(result.elegibles).toBe(3);

        // Cada lugar del bloque asignado una sola vez y el bloque quedó sorteado.
        const rows = await winnersOf(block?.id ?? '');
        expect(new Set(rows.map((r) => r.slotId))).toEqual(new Set(block?.lugares.map((l) => l.id)));
        expect(new Set(rows.map((r) => r.eventParticipantId)).size).toBe(3);
        const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, block?.id ?? ''));
        expect(row?.status).toBe('sorteado');

        // Detalle: ganadores en el bloque sorteado, [] en el pendiente; elegibles restan ganadores.
        const d = await detalle(a.sorteo.id);
        expect(d.bloques[0]?.estado).toBe('sorteado');
        expect(d.bloques[0]?.ganadores).toEqual(result.ganadores);
        expect(d.bloques[1]?.ganadores).toEqual([]);
        expect(d.resumen.elegibles).toBe(3);

        // En la otro sorteo del mismo evento los ganadores ya no son elegibles.
        const db_ = await detalle(b.sorteo.id);
        expect(db_.resumen.elegibles).toBe(3);
        const second = await sortearOk(b.detalle.bloques[0]?.id ?? '');
        expect(second.ganadores).toHaveLength(2);
        expect(second.ganadores.every((g) => !boletos.includes(g.boleto))).toBe(true);
        expect(second.elegibles).toBe(1);
    });

    it('nunca gana un invitado, un excluido ni quien ya ganó', async () => {
        const eventId = await newEvent();
        const present = await addPersonas(eventId, 3);
        const invitado = await addPersona(eventId, false);
        const excluido = await addPersona(eventId, true);
        expect(
            (
                await admin.put(`/api/eventos/${eventId}/participantes/${excluido.id}/exclusion`, {
                    excluido: true,
                    motivo: 'No participa'
                })
            ).status
        ).toBe(200);
        const r = await newSorteo(eventId, [['Premio', 3]], 1);
        const seen: number[] = [];
        for (const block of r.detalle.bloques) {
            const res = await sortearOk(block.id);
            seen.push(...res.ganadores.map((g) => g.boleto));
        }
        expect(seen.sort()).toEqual(present.map((p) => p.boleto).sort());
        expect(seen).not.toContain(invitado.boleto);
        expect(seen).not.toContain(excluido.boleto);
    });
});

describe('los 409', () => {
    it('sorteo no abierto (borrador y cerrado)', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 2);
        const draft = await newSorteo(eventId, [['Premio', 1]], 1, 'borrador');
        const res = await sortear(draft.detalle.bloques[0]?.id ?? '');
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({ title: 'El sorteo no está abierto', message: 'Abrilo para sortear.' });
        const closed = await newSorteo(eventId, [['Premio', 1]], 1, 'cerrado');
        expect((await sortear(closed.detalle.bloques[0]?.id ?? '')).status).toBe(409);
        expect(await winnersOf(draft.detalle.bloques[0]?.id ?? '')).toHaveLength(0);
    });

    it('bloque ya sorteado', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 3);
        const r = await newSorteo(eventId, [['Premio', 1]], 1);
        const id = r.detalle.bloques[0]?.id ?? '';
        await sortearOk(id);
        const res = await sortear(id);
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('El bloque ya se sorteó');
        expect(await winnersOf(id)).toHaveLength(1);
    });

    it('bloque vacío', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 2);
        const r = await newSorteo(eventId, [['Premio', 1]], 1);
        const created = await admin.post(`/api/sorteos/${r.sorteo.id}/bloques`);
        expect(created.status).toBe(200);
        const empty = (await detalle(r.sorteo.id)).bloques.find((b) => b.lugares.length === 0);
        const res = await sortear(empty?.id ?? '');
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('El bloque está vacío');
    });

    it('faltan participantes: no sortea nada', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 2);
        const r = await newSorteo(eventId, [['Premio', 3]], 3);
        const id = r.detalle.bloques[0]?.id ?? '';
        const res = await sortear(id);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Faltan participantes',
            message: 'Hay 3 premios y solo 2 participantes elegibles.',
            data: { premios: 3, elegibles: 2 }
        });
        expect(await winnersOf(id)).toHaveLength(0);
        expect((await detalle(r.sorteo.id)).bloques[0]?.estado).toBe('pendiente');
    });
});

describe('concurrencia', () => {
    it('dos sortear del mismo bloque: uno 200 y otro 409', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 4);
        const r = await newSorteo(eventId, [['Premio', 2]], 2);
        const id = r.detalle.bloques[0]?.id ?? '';
        const results = await Promise.all([sortear(id), sortear(id)]);
        expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
        expect(await winnersOf(id)).toHaveLength(2);
    });

    it('dos bloques de sorteos distintas del mismo evento: ningún ganador repetido', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 6);
        const a = await newSorteo(eventId, [['Premio A', 3]], 3);
        const b = await newSorteo(eventId, [['Premio B', 3]], 3);
        const [ra, rb] = await Promise.all([
            sortear(a.detalle.bloques[0]?.id ?? ''),
            sortear(b.detalle.bloques[0]?.id ?? '')
        ]);
        expect([ra.status, rb.status]).toEqual([200, 200]);
        const boletos = [...bodyOf<{ ganadores: { boleto: number }[] }>(ra).data.ganadores, ...bodyOf<{ ganadores: { boleto: number }[] }>(rb).data.ganadores].map((g) => g.boleto);
        expect(new Set(boletos).size).toBe(6);
    });

    it('con 4 elegibles y dos bloques de 3 en paralelo: uno 200 y otro 409, sin repetidos', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 4);
        const a = await newSorteo(eventId, [['Premio A', 3]], 3);
        const b = await newSorteo(eventId, [['Premio B', 3]], 3);
        const res = await Promise.all([
            sortear(a.detalle.bloques[0]?.id ?? ''),
            sortear(b.detalle.bloques[0]?.id ?? '')
        ]);
        expect(res.map((x) => x.status).sort()).toEqual([200, 409]);
        const [first, second] = [await winnersOf(a.detalle.bloques[0]?.id ?? ''), await winnersOf(b.detalle.bloques[0]?.id ?? '')];
        expect(first.length + second.length).toBe(3);
    });
});

describe('otros endpoints', () => {
    it('GET /api/sorteos/:sorteoId/tombola', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 5);
        const r = await newSorteo(eventId, [['Smart TV', 1], ['Vale', 2]], 2);
        await admin.post(`/api/sorteos/${r.sorteo.id}/bloques`); // un bloque vacío al final
        const before = await tombola(r.sorteo.id);
        expect(before).toMatchObject({
            sorteo: { id: r.sorteo.id, estado: 'abierto' },
            evento: { id: eventId },
            elegibles: 5,
            premiosPorSortear: 3,
            ganadoresTotal: 0
        });
        expect(before.bloques).toHaveLength(3);
        expect(before.bloques.map((b) => b.siguiente)).toEqual([true, false, false]);
        expect(before.bloques[0]?.premios).toEqual([
            { premioId: r.premios[0]?.id, nombre: 'Smart TV', fotoUrl: null, cantidad: 1 },
            { premioId: r.premios[1]?.id, nombre: 'Vale', fotoUrl: null, cantidad: 1 }
        ]);
        expect(before.bloques[2]?.premios).toEqual([]);

        const drawn = await sortearOk(before.bloques[0]?.id ?? '');
        const after = await tombola(r.sorteo.id);
        expect(after).toMatchObject({ elegibles: 3, premiosPorSortear: 1, ganadoresTotal: 2 });
        expect(after.bloques[0]).toMatchObject({ estado: 'sorteado', siguiente: false, ganadores: drawn.ganadores });
        expect(after.bloques[0]?.sorteadoEn).toBe(drawn.bloque.sorteadoEn);
        expect(after.bloques[1]).toMatchObject({ estado: 'pendiente', siguiente: true, ganadores: [] });
    });

    it('borrar un sorteo con ganadores da 409', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 2);
        const r = await newSorteo(eventId, [['Premio', 1]], 1);
        await sortearOk(r.detalle.bloques[0]?.id ?? '');
        const res = await admin.del(`/api/sorteos/${r.sorteo.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({ title: 'El sorteo ya tiene ganadores' });
        expect((await admin.get(`/api/sorteos/${r.sorteo.id}`)).status).toBe(200);
    });

    it('quitar de la lista a un ganador da el 409 de Core', async () => {
        const eventId = await newEvent();
        const people = await addPersonas(eventId, 1);
        const r = await newSorteo(eventId, [['Premio', 1]], 1);
        await sortearOk(r.detalle.bloques[0]?.id ?? '');
        const res = await admin.del(`/api/eventos/${eventId}/participantes/${people[0]?.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'No se puede quitar de la lista',
            message: 'Tiene fotos o ganó un premio en este evento.'
        });
    });
});
