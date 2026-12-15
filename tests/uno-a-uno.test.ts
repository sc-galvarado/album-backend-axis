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

/** Bloques 1 a 1 (feature 5, fase 1). */

const app = createApp();
const kit = createSorteoKit(app, 'u');
const { admin, newEvent, addPersona, addPersonas, newSorteo, sortear, sortearOk, detalle, tombola } = kit;

afterAll(kit.cleanup);

const setUnoAUno = (bloqueId: string, unoAUno: boolean) =>
    admin.put(`/api/bloques/${bloqueId}/modo`, { modo: unoAUno ? 'uno-a-uno' : 'completo' });
const winnersOf = (blockId: string) => db.select().from(raffleWinners).where(eq(raffleWinners.blockId, blockId));
const switchOn = async (bloqueId: string): Promise<void> => {
    const res = await setUnoAUno(bloqueId, true);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
};

/** Un sorteo abierto con los bloques (A, B, B) y (C); el primero queda en 1 a 1. */
async function setup(people: number) {
    const eventId = await newEvent();
    const personas = await addPersonas(eventId, people);
    const s = await newSorteo(eventId, [['Premio A', 1], ['Premio B', 2], ['Premio C', 1]], 3);
    const first = s.detalle.bloques[0];
    const second = s.detalle.bloques[1];
    if (first === undefined || second === undefined) throw new Error('Faltan bloques');
    await switchOn(first.id);
    return { eventId, personas, s, first, second };
}

describe('el switch', () => {
    it('pide la cookie y valida', async () => {
        expect((await request(app).put(`/api/bloques/${randomUUID()}/modo`).send({ modo: 'uno-a-uno' })).status).toBe(401);
        const bad = await setUnoAUno('no-es-uuid', true);
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('bloqueId');
        const body = await admin.put(`/api/bloques/${randomUUID()}/modo`, { modo: 'si' });
        expect(body.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(body).data[0]?.path).toBe('modo');
        expect((await setUnoAUno(randomUUID(), true)).status).toBe(404);
    });

    it('cambia el bloque, devuelve el detalle y lo muestra en detalle y tómbola', async () => {
        const { s, first, second } = await setup(4);
        expect(first.modo).toBe('completo');
        const off = await setUnoAUno(first.id, false);
        expect(off.status).toBe(200);
        expect(bodyOf<DetalleSorteoData>(off).data.bloques[0]?.modo).toBe('completo');
        const on = await setUnoAUno(first.id, true);
        expect(bodyOf<DetalleSorteoData>(on).data.bloques.map((b) => b.modo)).toEqual(['uno-a-uno', 'completo']);
        expect((await detalle(s.sorteo.id)).bloques.map((b) => b.modo)).toEqual(['uno-a-uno', 'completo']);
        const t = await tombola(s.sorteo.id);
        expect(t.bloques.map((b) => b.modo)).toEqual(['uno-a-uno', 'completo']);
        expect(t.bloques[0]?.siguientePremio).toMatchObject({ premio: { nombre: 'Premio A' }, numero: 1, total: 3 });
        expect(t.bloques[1]?.siguientePremio).toBeNull();
        expect(t.boletoMaximo).toBe(4);
        expect(second.modo).toBe('completo');
    });

    it('da 409 con el sorteo cerrado y con ganadores', async () => {
        const { s, first } = await setup(4);
        await sortearOk(first.id);
        const started = await setUnoAUno(first.id, false);
        expect(started.status).toBe(409);
        expect(bodyOf(started).message).toBe('El bloque ya empezó a sortearse.');

        const other = await setup(4);
        expect((await admin.put(`/api/sorteos/${other.s.sorteo.id}/estado`, { estado: 'cerrado' })).status).toBe(200);
        const closed = await setUnoAUno(other.first.id, false);
        expect(closed.status).toBe(409);
        expect(bodyOf(closed).title).toBe('El sorteo está cerrado');
        expect(s.sorteo.id).not.toBe(other.s.sorteo.id);
    });
});

describe('sortear un bloque 1 a 1', () => {
    it('saca un lugar por tirada en el orden del inventario y termina con el último', async () => {
        const { s, first, personas } = await setup(6);
        const premios = ['Premio A', 'Premio B', 'Premio B'];
        const seen = new Set<number>();
        for (const [index, nombre] of premios.entries()) {
            const r = await sortearOk(first.id);
            expect(r.ganadores).toHaveLength(1);
            expect(r.ganadores[0]).toMatchObject({ orden: index + 1, premio: { nombre } });
            expect(r.terminado).toBe(index === 2);
            expect(r.restantes).toBe(2 - index);
            expect(r.elegibles).toBe(6 - (index + 1));
            expect(r.bloque).toMatchObject({ id: first.id, numero: 1 });
            const boleto = r.ganadores[0]?.boleto ?? 0;
            expect(personas.some((p) => p.boleto === boleto)).toBe(true);
            expect(seen.has(boleto)).toBe(false);
            seen.add(boleto);

            const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, first.id));
            expect(row?.status).toBe(index === 2 ? 'sorteado' : 'pendiente');
            expect(row?.drawnAt === null).toBe(index !== 2);
            // El detalle muestra los ganadores que ya salieron.
            const d = await detalle(s.sorteo.id);
            expect(d.bloques[0]?.ganadores).toHaveLength(index + 1);
            expect(d.bloques[0]?.estado).toBe(index === 2 ? 'sorteado' : 'pendiente');
        }
        expect((await winnersOf(first.id)).map((w) => w.drawOrder).sort()).toEqual([1, 2, 3]);
        const again = await sortear(first.id);
        expect(again.status).toBe(409);
        expect(bodyOf(again).title).toBe('El bloque ya se sorteó');
    });

    it('la tómbola anuncia el siguiente premio de cada tirada', async () => {
        const { s, first } = await setup(5);
        await sortearOk(first.id);
        const t = await tombola(s.sorteo.id);
        expect(t.bloques[0]?.siguientePremio).toMatchObject({ premio: { nombre: 'Premio B' }, numero: 2, total: 3 });
        expect(t.bloques[0]?.ganadores).toHaveLength(1);
        // 3 lugares del bloque - 1 sorteado + 1 del otro bloque.
        expect(t.premiosPorSortear).toBe(3);
        await sortearOk(first.id);
        await sortearOk(first.id);
        const done = await tombola(s.sorteo.id);
        expect(done.bloques[0]?.siguientePremio).toBeNull();
        expect(done.bloques[0]?.estado).toBe('sorteado');
    });

    it('funciona con un solo elegible y da 409 sin ninguno', async () => {
        const eventId = await newEvent();
        await addPersona(eventId);
        const s = await newSorteo(eventId, [['Vale', 2]], 2);
        const block = s.detalle.bloques[0]?.id ?? '';
        await switchOn(block);
        const one = await sortearOk(block);
        expect(one).toMatchObject({ terminado: false, restantes: 1, elegibles: 0 });
        const none = await sortear(block);
        expect(none.status).toBe(409);
        expect(bodyOf(none).message).toBe('No quedan participantes elegibles.');
        expect(await winnersOf(block)).toHaveLength(1);
    });

    it('los bloques normales no cambian: sin terminado ni restantes', async () => {
        const { second, s } = await setup(5);
        const r = await sortearOk(second.id);
        expect(r.ganadores).toHaveLength(1);
        expect(r).not.toHaveProperty('terminado');
        expect(r).not.toHaveProperty('restantes');
        expect((await detalle(s.sorteo.id)).bloques[1]?.estado).toBe('sorteado');
    });

    it('dos tiradas en paralelo no repiten lugar ni ganador ni pasan del total', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 8);
        const s = await newSorteo(eventId, [['Vale', 4]], 4);
        const block = s.detalle.bloques[0]?.id ?? '';
        await switchOn(block);
        const results = await Promise.all(Array.from({ length: 7 }, () => sortear(block)));
        const ok = results.filter((r) => r.status === 200);
        const failed = results.filter((r) => r.status === 409);
        expect(ok).toHaveLength(4);
        expect(failed).toHaveLength(3);
        const rows = await winnersOf(block);
        expect(rows).toHaveLength(4);
        expect(new Set(rows.map((r) => r.slotId)).size).toBe(4);
        expect(new Set(rows.map((r) => r.eventParticipantId)).size).toBe(4);
        expect(rows.map((r) => r.drawOrder).sort()).toEqual([1, 2, 3, 4]);
        const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, block));
        expect(row?.status).toBe('sorteado');
    });
});

describe('un bloque a medias', () => {
    it('queda bloqueado para las operaciones de bloques y lugares', async () => {
        const { s, first, second } = await setup(6);
        await sortearOk(first.id);
        const firstSlot = first.lugares[0]?.id ?? '';
        const secondSlot = second.lugares[0]?.id ?? '';
        const premioB = s.premios[1]?.id ?? '';

        const blocked = [
            await admin.del(`/api/bloques/${first.id}`),
            await admin.put(`/api/lugares/${firstSlot}/bloque`, { bloqueId: null }),
            await admin.put(`/api/lugares/${secondSlot}/bloque`, { bloqueId: first.id }),
            await admin.del(`/api/premios/${premioB}`),
            await admin.put(`/api/sorteos/${s.sorteo.id}/bloques/orden`, { bloqueIds: [first.id] })
        ];
        expect(blocked.map((r) => r.status)).toEqual([409, 409, 409, 409, 400]);
        expect(bodyOf(blocked[0] as request.Response).title).toBe('El bloque ya empezó a sortearse');

        // Reordenar: el bloque a medias queda primero y el otro detrás.
        const order = await admin.put(`/api/sorteos/${s.sorteo.id}/bloques/orden`, { bloqueIds: [second.id] });
        expect(order.status).toBe(200);
        expect(bodyOf<DetalleSorteoData>(order).data.bloques.map((b) => b.id)).toEqual([first.id, second.id]);

        // Dividir conserva el bloque a medias con sus lugares y reparte el resto.
        const split = await admin.post(`/api/sorteos/${s.sorteo.id}/bloques/dividir`, {
            escalones: [{ tamano: 1, modo: 'completo' }],
            sobrantes: 'completo'
        });
        expect(split.status).toBe(200);
        const after = bodyOf<DetalleSorteoData>(split).data;
        expect(after.bloques[0]).toMatchObject({ id: first.id, estado: 'pendiente', modo: 'uno-a-uno' });
        expect(after.bloques[0]?.lugares).toHaveLength(3);
        expect(after.bloques[0]?.ganadores).toHaveLength(1);
        expect(after.bloques).toHaveLength(2);
        expect(after.bloques[1]?.lugares).toHaveLength(1);
    });

    it('anular lo devuelve a pendiente sin ganadores, y sin ganadores da 409', async () => {
        const { s, first } = await setup(5);
        const none = await admin.post(`/api/bloques/${first.id}/anular`);
        expect(none.status).toBe(409);
        await sortearOk(first.id);
        await sortearOk(first.id);
        const res = await admin.post(`/api/bloques/${first.id}/anular`);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodyOf<AnularData>(res).data.elegibles).toBe(5);
        expect(await winnersOf(first.id)).toHaveLength(0);
        const d = await detalle(s.sorteo.id);
        expect(d.bloques[0]).toMatchObject({ estado: 'pendiente', sorteadoEn: null, ganadores: [] });
        expect(d.bloques[0]?.lugares).toHaveLength(3);
        // Vuelve a ser editable y se sortea desde el primer lugar.
        expect((await setUnoAUno(first.id, false)).status).toBe(200);
        expect((await setUnoAUno(first.id, true)).status).toBe(200);
        const r = await sortearOk(first.id);
        expect(r.ganadores[0]).toMatchObject({ orden: 1, premio: { nombre: 'Premio A' } });
    });

    it('en resultados aparece con completo false y el CSV incluye sus ganadores', async () => {
        const { s, first, second } = await setup(6);
        await sortearOk(first.id);
        await sortearOk(first.id);
        let res = await admin.get(`/api/sorteos/${s.sorteo.id}/resultados`);
        expect(res.status).toBe(200);
        let data = bodyOf<ResultadosData>(res).data;
        expect(data.bloques).toHaveLength(1);
        expect(data.bloques[0]).toMatchObject({ id: first.id, completo: false, sorteadoEn: null, total: 3 });
        expect(data.bloques[0]?.ganadores).toHaveLength(2);
        expect(data.totales).toEqual({ premios: 4, sorteados: 2, sinSortear: 2, ganadores: 2 });
        expect(data.sinSortear.map((p) => [p.nombre, p.cantidad])).toEqual([['Premio B', 1], ['Premio C', 1]]);
        const csv = await admin.get(`/api/sorteos/${s.sorteo.id}/resultados.csv`);
        expect(csv.status).toBe(200);
        expect(csv.text.trim().split(/\r?\n/)).toHaveLength(3);

        await sortearOk(first.id);
        await sortearOk(second.id);
        res = await admin.get(`/api/sorteos/${s.sorteo.id}/resultados`);
        data = bodyOf<ResultadosData>(res).data;
        expect(data.bloques.map((b) => b.completo)).toEqual([true, true]);
        expect(data.bloques.every((b) => b.sorteadoEn !== null)).toBe(true);
        expect(data.totales.sinSortear).toBe(0);
    });
});
