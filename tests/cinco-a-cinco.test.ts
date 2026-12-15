import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { raffleBlocks, raffleWinners } from '../src/modules/raffles/schema.js';
import type { AnularData, DetalleSorteoData, ResultadosData } from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** Bloques 5 a 5 (feature 5, fase 5). */

const app = createApp();
const kit = createSorteoKit(app, 'c');
const { admin, newEvent, addPersonas, newSorteo, sortear, sortearOk, detalle, tombola } = kit;

afterAll(kit.cleanup);

const setModo = (bloqueId: string, modo: string) => admin.put(`/api/bloques/${bloqueId}/modo`, { modo });
const winnersOf = (blockId: string) => db.select().from(raffleWinners).where(eq(raffleWinners.blockId, blockId));

/** Un sorteo abierto con un solo bloque de 12 lugares (2 de A, 5 de B y 5 de C), en 5 a 5. */
async function setup(people: number, premios: [string, number][] = [['Premio A', 2], ['Premio B', 5], ['Premio C', 5]]) {
    const eventId = await newEvent();
    const personas = await addPersonas(eventId, people);
    const total = premios.reduce((sum, [, n]) => sum + n, 0);
    const s = await newSorteo(eventId, premios, total);
    const block = s.detalle.bloques[0];
    if (block === undefined) throw new Error('Falta el bloque');
    const res = await setModo(block.id, 'cinco-a-cinco');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { eventId, personas, s, block };
}

describe('PUT /api/bloques/:id/modo', () => {
    it('pide la cookie y valida', async () => {
        expect((await request(app).put(`/api/bloques/${randomUUID()}/modo`).send({ modo: 'completo' })).status).toBe(401);
        const bad = await setModo('no-es-uuid', 'completo');
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('bloqueId');
        for (const modo of ['cinco', 'uno_a_uno', 1, null]) {
            const res = await admin.put(`/api/bloques/${randomUUID()}/modo`, { modo });
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string; message: string }[]>(res).data[0]).toEqual({
                path: 'modo',
                message: 'Elegí cómo se sortea el bloque.'
            });
        }
        expect((await admin.put(`/api/bloques/${randomUUID()}/modo`, {})).status).toBe(400);
        expect((await setModo(randomUUID(), 'completo')).status).toBe(404);
        // La ruta vieja ya no existe.
        expect((await admin.put(`/api/bloques/${randomUUID()}/uno-a-uno`, { unoAUno: true })).status).toBe(404);
    });

    it('cambia entre los tres modos, repetir no cambia nada y se ve en detalle y tómbola', async () => {
        const { s, block } = await setup(2, [['Premio A', 6]]);
        expect(block.modo).toBe('completo');
        expect((await detalle(s.sorteo.id)).bloques[0]?.modo).toBe('cinco-a-cinco');
        expect((await tombola(s.sorteo.id)).bloques[0]?.modo).toBe('cinco-a-cinco');
        for (const modo of ['cinco-a-cinco', 'uno-a-uno', 'completo', 'cinco-a-cinco'] as const) {
            const res = await setModo(block.id, modo);
            expect(res.status).toBe(200);
            expect(bodyOf<DetalleSorteoData>(res).data.bloques[0]?.modo).toBe(modo);
        }
        const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, block.id));
        expect(row?.drawMode).toBe('cinco_a_cinco');
    });

    it('da 409 con el sorteo cerrado y con ganadores', async () => {
        const { s, block } = await setup(6, [['Premio A', 6]]);
        await sortearOk(block.id);
        const started = await setModo(block.id, 'completo');
        expect(started.status).toBe(409);
        expect(bodyOf(started).message).toBe('El bloque ya empezó a sortearse.');

        const other = await setup(2, [['Premio A', 2]]);
        expect((await admin.put(`/api/sorteos/${other.s.sorteo.id}/estado`, { estado: 'cerrado' })).status).toBe(200);
        const closed = await setModo(other.block.id, 'completo');
        expect(closed.status).toBe(409);
        expect(bodyOf(closed).title).toBe('El sorteo está cerrado');
        expect(s.sorteo.id).not.toBe(other.s.sorteo.id);
    });
});

describe('sortear un bloque 5 a 5', () => {
    it('saca tiradas de 5, 5 y 2 con los lugares siguientes del inventario y termina con la última', async () => {
        const { s, block, personas } = await setup(14);
        const order = block.lugares.map((l) => l.premioId);
        const seen = new Set<number>();
        const sizes = [5, 5, 2];
        let drawn = 0;
        for (const [index, size] of sizes.entries()) {
            const expected = (await detalle(s.sorteo.id)).bloques[0]?.lugares ?? [];
            const nextPrizes = expected.map((l) => l.premioId).slice(drawn, drawn + size);
            expect(nextPrizes).toEqual(order.slice(drawn, drawn + size));
            const r = await sortearOk(block.id);
            expect(r.ganadores).toHaveLength(size);
            expect(r.ganadores.map((g) => g.orden)).toEqual(Array.from({ length: size }, (_, i) => drawn + i + 1));
            // Exactamente los premios de los 5 lugares siguientes, en cualquier orden.
            expect(r.ganadores.map((g) => g.premio.id).sort()).toEqual([...nextPrizes].sort());
            expect(r.terminado).toBe(index === 2);
            expect(r.restantes).toBe(12 - drawn - size);
            expect(r.elegibles).toBe(14 - drawn - size);
            expect(r.bloque).toMatchObject({ id: block.id, numero: 1 });
            for (const g of r.ganadores) {
                expect(personas.some((p) => p.boleto === g.boleto)).toBe(true);
                expect(seen.has(g.boleto)).toBe(false);
                seen.add(g.boleto);
            }
            drawn += size;
            const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, block.id));
            expect(row?.status).toBe(index === 2 ? 'sorteado' : 'pendiente');
            expect(row?.drawnAt === null).toBe(index !== 2);
            expect((await detalle(s.sorteo.id)).bloques[0]?.ganadores).toHaveLength(drawn);
        }
        const rows = await winnersOf(block.id);
        expect(rows.map((w) => w.drawOrder).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
        expect(new Set(rows.map((w) => w.slotId)).size).toBe(12);
        const again = await sortear(block.id);
        expect(again.status).toBe(409);
        expect(bodyOf(again).title).toBe('El bloque ya se sorteó');
    });

    it('con 5 premios y un solo bloque de 5 termina en una tirada, con el mensaje del bloque', async () => {
        const { block } = await setup(5, [['Premio A', 5]]);
        const res = await sortear(block.id);
        expect(res.status).toBe(200);
        expect(bodyOf(res).title).toBe('Bloque sorteado');
        expect(bodyOf<{ terminado: boolean; restantes: number }>(res).data).toMatchObject({ terminado: true, restantes: 0 });
    });

    it('una tirada intermedia responde con el título de varios premios', async () => {
        const { block } = await setup(8, [['Premio A', 7]]);
        const res = await sortear(block.id);
        expect(res.status).toBe(200);
        expect(bodyOf(res).title).toBe('Premios sorteados');
        expect(bodyOf(res).message).toContain('5 premios');
    });

    it('la tómbola anuncia la siguiente tirada y no adelanta los premios', async () => {
        const { s, block } = await setup(14);
        const first = await tombola(s.sorteo.id);
        expect(first.bloques[0]?.siguienteTirada).toEqual({ numero: 1, total: 3, cantidad: 5 });
        expect(first.bloques[0]?.siguientePremio).toBeNull();
        await sortearOk(block.id);
        expect((await tombola(s.sorteo.id)).bloques[0]?.siguienteTirada).toEqual({ numero: 2, total: 3, cantidad: 5 });
        await sortearOk(block.id);
        const third = await tombola(s.sorteo.id);
        expect(third.bloques[0]?.siguienteTirada).toEqual({ numero: 3, total: 3, cantidad: 2 });
        expect(third.bloques[0]?.ganadores).toHaveLength(10);
        expect(third.premiosPorSortear).toBe(2);
        await sortearOk(block.id);
        const done = await tombola(s.sorteo.id);
        expect(done.bloques[0]?.siguienteTirada).toBeNull();
        expect(done.bloques[0]?.estado).toBe('sorteado');
    });

    it('los bloques completo y 1 a 1 tienen siguienteTirada null', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 3);
        const s = await newSorteo(eventId, [['Premio A', 4]], 2);
        const first = s.detalle.bloques[0]?.id ?? '';
        expect((await setModo(first, 'uno-a-uno')).status).toBe(200);
        const t = await tombola(s.sorteo.id);
        expect(t.bloques.map((b) => b.modo)).toEqual(['uno-a-uno', 'completo']);
        expect(t.bloques.map((b) => b.siguienteTirada)).toEqual([null, null]);
        expect(t.bloques[0]?.siguientePremio).not.toBeNull();
    });

    it('con menos elegibles que la tirada da 409 Faltan participantes y no deja nada a medias', async () => {
        const { block } = await setup(4, [['Premio A', 5]]);
        const res = await sortear(block.id);
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({
            title: 'Faltan participantes',
            message: 'Hay 5 premios y solo 4 participantes elegibles.',
            data: { premios: 5, elegibles: 4 }
        });
        expect(await winnersOf(block.id)).toHaveLength(0);

        // En una tirada posterior: 7 personas para 12 lugares: sale la primera y la segunda no alcanza.
        const later = await setup(7);
        await sortearOk(later.block.id);
        const fail = await sortear(later.block.id);
        expect(fail.status).toBe(409);
        expect(bodyOf(fail).data).toEqual({ premios: 5, elegibles: 2 });
        expect(await winnersOf(later.block.id)).toHaveLength(5);
    });

    it('da los mismos 409 del sorteo normal: no abierto y bloque vacío', async () => {
        const { s, block } = await setup(6, [['Premio A', 5]]);
        expect((await admin.put(`/api/sorteos/${s.sorteo.id}/estado`, { estado: 'borrador' })).status).toBe(200);
        const closed = await sortear(block.id);
        expect(closed.status).toBe(409);
        expect(bodyOf(closed).title).toBe('El sorteo no está abierto');
        expect((await admin.put(`/api/sorteos/${s.sorteo.id}/estado`, { estado: 'abierto' })).status).toBe(200);

        const empty = await admin.post(`/api/sorteos/${s.sorteo.id}/bloques`);
        expect(empty.status).toBe(200);
        const emptyBlock = bodyOf<DetalleSorteoData>(empty).data.bloques[1];
        expect(emptyBlock?.modo).toBe('completo');
        expect((await setModo(emptyBlock?.id ?? '', 'cinco-a-cinco')).status).toBe(200);
        const vacio = await sortear(emptyBlock?.id ?? '');
        expect(vacio.status).toBe(409);
        expect(bodyOf(vacio).title).toBe('El bloque está vacío');
    });

    it('seis tiradas en paralelo no repiten lugares ni ganadores ni pasan del total', async () => {
        const { block } = await setup(20);
        const results = await Promise.all(Array.from({ length: 6 }, () => sortear(block.id)));
        expect(results.filter((r) => r.status === 200)).toHaveLength(3);
        expect(results.filter((r) => r.status === 409)).toHaveLength(3);
        const rows = await winnersOf(block.id);
        expect(rows).toHaveLength(12);
        expect(new Set(rows.map((w) => w.slotId)).size).toBe(12);
        expect(new Set(rows.map((w) => w.eventParticipantId)).size).toBe(12);
        expect(rows.map((w) => w.drawOrder).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
        const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, block.id));
        expect(row?.status).toBe('sorteado');
    });
});

describe('un bloque 5 a 5 a medias', () => {
    it('queda bloqueado para bloques y lugares, también para agregar premios', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 8);
        const s = await newSorteo(eventId, [['Premio A', 7], ['Premio B', 3]], 7);
        const [first, second] = s.detalle.bloques;
        if (first === undefined || second === undefined) throw new Error('Faltan bloques');
        expect((await setModo(first.id, 'cinco-a-cinco')).status).toBe(200);
        await sortearOk(first.id);

        const blocked = [
            await admin.del(`/api/bloques/${first.id}`),
            await admin.put(`/api/lugares/${first.lugares[0]?.id ?? ''}/bloque`, { bloqueId: null }),
            await admin.put(`/api/lugares/${second.lugares[0]?.id ?? ''}/bloque`, { bloqueId: first.id }),
            await admin.post(`/api/bloques/${first.id}/lugares`, { premios: [{ premioId: s.premios[1]?.id, cantidad: 1 }] }),
            await setModo(first.id, 'completo')
        ];
        expect(blocked.map((r) => r.status)).toEqual([409, 409, 409, 409, 409]);
        expect(bodyOf(blocked[3] as request.Response).title).toBe('El bloque ya empezó a sortearse');

        // Dividir lo conserva con sus lugares y su modo.
        const split = await admin.post(`/api/sorteos/${s.sorteo.id}/bloques/dividir`, {
            escalones: [{ tamano: 2, modo: 'completo' }],
            sobrantes: 'completo'
        });
        expect(split.status).toBe(200);
        const after = bodyOf<DetalleSorteoData>(split).data;
        expect(after.bloques[0]).toMatchObject({ id: first.id, estado: 'pendiente', modo: 'cinco-a-cinco' });
        expect(after.bloques[0]?.lugares).toHaveLength(7);
        expect(after.bloques[0]?.ganadores).toHaveLength(5);
        expect(after.bloques.slice(1).map((b) => b.lugares.length)).toEqual([2, 1]);
    });

    it('anular lo devuelve a pendiente sin ganadores y se vuelve a sortear desde el principio', async () => {
        const { s, block } = await setup(14);
        expect((await admin.post(`/api/bloques/${block.id}/anular`)).status).toBe(409);
        await sortearOk(block.id);
        await sortearOk(block.id);
        const res = await admin.post(`/api/bloques/${block.id}/anular`);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodyOf<AnularData>(res).data.elegibles).toBe(14);
        expect(await winnersOf(block.id)).toHaveLength(0);
        const d = await detalle(s.sorteo.id);
        expect(d.bloques[0]).toMatchObject({ estado: 'pendiente', sorteadoEn: null, ganadores: [], modo: 'cinco-a-cinco' });
        expect((await tombola(s.sorteo.id)).bloques[0]?.siguienteTirada).toEqual({ numero: 1, total: 3, cantidad: 5 });
        expect((await sortearOk(block.id)).ganadores.map((g) => g.orden)).toEqual([1, 2, 3, 4, 5]);
    });

    it('en resultados aparece con completo false y después completo true', async () => {
        const { s, block } = await setup(14);
        await sortearOk(block.id);
        let res = await admin.get(`/api/sorteos/${s.sorteo.id}/resultados`);
        let data = bodyOf<ResultadosData>(res).data;
        expect(data.bloques[0]).toMatchObject({ id: block.id, completo: false, sorteadoEn: null, total: 12 });
        expect(data.bloques[0]?.ganadores).toHaveLength(5);
        expect(data.totales).toEqual({ premios: 12, sorteados: 5, sinSortear: 7, ganadores: 5 });
        await sortearOk(block.id);
        await sortearOk(block.id);
        res = await admin.get(`/api/sorteos/${s.sorteo.id}/resultados`);
        data = bodyOf<ResultadosData>(res).data;
        expect(data.bloques[0]).toMatchObject({ completo: true, total: 12 });
        expect(data.bloques[0]?.sorteadoEn).not.toBeNull();
        expect(data.totales.sinSortear).toBe(0);
    });
});
