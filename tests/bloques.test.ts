import { randomUUID } from 'node:crypto';
import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, like, sql } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData } from '../src/modules/core/validators.js';
import { rafflePrizes, raffleBlocks, raffleSlots, raffles } from '../src/modules/raffles/schema.js';
import type { DetalleSorteoData, Premio, PremioData, Sorteo, SorteoData } from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';

/** Bloques y lugares de un sorteo (feature 4, fase 2). */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzb-${RUN}`;
const UPLOADS = path.resolve(process.env['UPLOADS_DIR'] ?? './uploads-test');
const app: Express = createApp();
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

const admin = {
    get: (url: string) => request(app).get(url).set('Cookie', adminCookie),
    post: (url: string, body: object = {}) => request(app).post(url).set('Cookie', adminCookie).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set('Cookie', adminCookie).send(body),
    put: (url: string, body: object) => request(app).put(url).set('Cookie', adminCookie).send(body),
    del: (url: string) => request(app).delete(url).set('Cookie', adminCookie)
};

let counter = 0;
async function newEvent(): Promise<string> {
    counter += 1;
    const res = await admin.post('/api/eventos', {
        name: `Zz Bloques ${RUN} ${counter}`,
        eventDate: '2027-02-10',
        slug: `${SLUG_PREFIX}-${counter}`
    });
    expect(res.status).toBe(201);
    return bodyOf<EventoData>(res).data.evento.id;
}

async function newSorteo(): Promise<Sorteo> {
    const res = await admin.post(`/api/eventos/${await newEvent()}/sorteos`, { nombre: 'Sorteo de bloques' });
    expect(res.status).toBe(201);
    return bodyOf<SorteoData>(res).data.sorteo;
}

async function newPremio(sorteoId: string, nombre: string, cantidad: number): Promise<Premio> {
    const res = await admin.post(`/api/sorteos/${sorteoId}/premios`, { nombre, cantidad });
    expect(res.status).toBe(201);
    return bodyOf<PremioData>(res).data.premio;
}

const detalle = async (sorteoId: string) => {
    const res = await admin.get(`/api/sorteos/${sorteoId}`);
    expect(res.status).toBe(200);
    return bodyOf<DetalleSorteoData>(res).data;
};
const data = (res: request.Response) => {
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return bodyOf<DetalleSorteoData>(res).data;
};
const dividir = (sorteoId: string, tamano: number) => admin.post(`/api/sorteos/${sorteoId}/bloques/dividir`, {
        escalones: [{ tamano, modo: 'completo' }],
        sobrantes: 'completo'
    });
const mover = (lugarId: string, bloqueId: string | null) => admin.put(`/api/lugares/${lugarId}/bloque`, { bloqueId });
const marcarSorteado = (bloqueId: string) =>
    db.update(raffleBlocks).set({ status: 'sorteado', drawnAt: new Date() }).where(eq(raffleBlocks.id, bloqueId));
const premiosDe = (d: DetalleSorteoData, bloque: number) => d.bloques[bloque]?.lugares.map((l) => l.premioId);

/** Cuenta lugares totales (bloques + sin asignar) y verifica que no haya ids repetidos. */
function totalLugares(d: DetalleSorteoData): number {
    const ids = [...d.bloques.flatMap((b) => b.lugares), ...d.sinAsignar].map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    return ids.length;
}

const filesOf = (sorteoId: string) => readdir(path.resolve(UPLOADS, `raffles/${sorteoId}`)).catch(() => [] as string[]);

afterAll(async () => {
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        const sorteos = await db.select({ id: raffles.id }).from(raffles).where(inArray(raffles.eventId, ids));
        for (const sorteo of sorteos) await rm(path.resolve(UPLOADS, `raffles/${sorteo.id}`), { recursive: true, force: true });
        await db.delete(raffles).where(inArray(raffles.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
    }
    await closeDb();
});

describe('migración 0010', () => {
    it('crea los lugares de los premios que ya existían (todos sin asignar)', async () => {
        const sorteo = await newSorteo();
        const [prize] = await db
            .insert(rafflePrizes)
            .values({ raffleId: sorteo.id, name: 'Premio viejo', quantity: 3, position: 1 })
            .returning();
        expect(await db.select().from(raffleSlots).where(eq(raffleSlots.prizeId, prize?.id ?? ''))).toHaveLength(0);

        const migration = await readFile(new URL('../drizzle/0010_bloques.sql', import.meta.url), 'utf8');
        const backfill = migration.split('--> statement-breakpoint').at(-1)?.trim() ?? '';
        expect(backfill).toMatch(/^INSERT INTO "raffle_slots"/);
        await db.execute(sql.raw(backfill));

        const slots = await db.select().from(raffleSlots).where(eq(raffleSlots.prizeId, prize?.id ?? ''));
        expect(slots).toHaveLength(3);
        expect(slots.every((slot) => slot.blockId === null && slot.raffleId === sorteo.id)).toBe(true);
        const d = await detalle(sorteo.id);
        expect(d.sinAsignar).toHaveLength(3);
        expect(d.premios[0]).toMatchObject({ cantidad: 3, enBloques: 0, libres: 3 });
    });
});

describe('cantidad y lugares', () => {
    it('crear, subir y bajar la cantidad mantienen los lugares; bajar con lugares en bloques da 409', async () => {
        const sorteo = await newSorteo();
        const premio = await newPremio(sorteo.id, 'Smart TV', 3);
        expect(premio).toMatchObject({ cantidad: 3, enBloques: 0, libres: 3 });
        let d = await detalle(sorteo.id);
        expect(d.sinAsignar).toHaveLength(3);
        expect(d.sorteo.lugares).toBe(3);

        const up = await admin.patch(`/api/premios/${premio.id}`, { cantidad: 5 });
        expect(bodyOf<PremioData>(up).data.premio).toMatchObject({ cantidad: 5, libres: 5 });
        const down = await admin.patch(`/api/premios/${premio.id}`, { cantidad: 4 });
        expect(bodyOf<PremioData>(down).data.premio).toMatchObject({ cantidad: 4, libres: 4 });

        // 2 lugares a un bloque: quedan 2 libres, bajar a 1 necesita quitar 3 y solo hay 2 libres.
        d = data(await dividir(sorteo.id, 2));
        const [first, second] = d.bloques;
        expect(first && second).toBeTruthy();
        expect(data(await mover(second?.lugares[0]?.id ?? '', null)).sinAsignar).toHaveLength(1);
        const blocked = await admin.patch(`/api/premios/${premio.id}`, { cantidad: 1 });
        expect(blocked.status).toBe(409);
        expect(bodyOf(blocked).title).toBe('Hay lugares en bloques');
        expect(bodyOf(blocked).message).toBe(
            'Quitá 2 lugar(es) de "Smart TV" de los bloques antes de bajar la cantidad.'
        );
        d = await detalle(sorteo.id);
        expect(d.premios[0]).toMatchObject({ cantidad: 4, enBloques: 3, libres: 1 });

        // Bajar a 3 saca el único libre.
        const ok = await admin.patch(`/api/premios/${premio.id}`, { cantidad: 3 });
        expect(bodyOf<PremioData>(ok).data.premio).toMatchObject({ cantidad: 3, enBloques: 3, libres: 0 });
        expect(totalLugares(await detalle(sorteo.id))).toBe(3);
    });

    it('borrar un premio borra sus lugares (también en bloques pendientes); con un bloque sorteado da 409', async () => {
        const sorteo = await newSorteo();
        const a = await newPremio(sorteo.id, 'Premio A', 2);
        const b = await newPremio(sorteo.id, 'Premio B', 2);
        let d = data(await dividir(sorteo.id, 2));
        expect(premiosDe(d, 0)).toEqual([a.id, a.id]);
        await marcarSorteado(d.bloques[0]?.id ?? '');

        const drawn = await admin.del(`/api/premios/${a.id}`);
        expect(drawn.status).toBe(409);
        expect(bodyOf(drawn).title).toBe('El premio ya se sorteó');

        expect((await admin.del(`/api/premios/${b.id}`)).status).toBe(200);
        d = await detalle(sorteo.id);
        expect(d.premios.map((p) => p.id)).toEqual([a.id]);
        expect(d.bloques[1]?.lugares).toEqual([]);
        expect(totalLugares(d)).toBe(2);
        const rows = await db.select().from(raffleSlots).where(eq(raffleSlots.prizeId, b.id));
        expect(rows).toHaveLength(0);
    });
});

describe('dividir', () => {
    it('arma bloques por tamaño (exacto y con resto) en el orden del inventario y vuelve a dividir sin duplicar', async () => {
        const sorteo = await newSorteo();
        const a = await newPremio(sorteo.id, 'Premio A', 3);
        const b = await newPremio(sorteo.id, 'Premio B', 2);

        let d = data(await dividir(sorteo.id, 2));
        expect(d.bloques.map((x) => [x.numero, x.estado, x.siguiente, x.lugares.length])).toEqual([
            [1, 'pendiente', true, 2],
            [2, 'pendiente', false, 2],
            [3, 'pendiente', false, 1]
        ]);
        expect(premiosDe(d, 0)).toEqual([a.id, a.id]);
        expect(premiosDe(d, 1)).toEqual([a.id, b.id]);
        expect(premiosDe(d, 2)).toEqual([b.id]);
        expect(d.sinAsignar).toEqual([]);
        expect(d.resumen).toMatchObject({ bloques: 3, sorteados: 0, sinAsignar: 0, lugares: 5, premios: 2 });
        expect(d.premios.map((p) => [p.enBloques, p.libres])).toEqual([
            [3, 0],
            [2, 0]
        ]);

        d = data(await dividir(sorteo.id, 5));
        expect(d.bloques).toHaveLength(1);
        expect(totalLugares(d)).toBe(5);
        d = data(await dividir(sorteo.id, 1));
        expect(d.bloques).toHaveLength(5);
        expect(totalLugares(d)).toBe(5);

        for (const tamano of [0, 101, 1.5, '2']) expect((await dividir(sorteo.id, tamano as number)).status).toBe(400);
    });

    it('no toca un bloque sorteado y reparte el resto después', async () => {
        const sorteo = await newSorteo();
        const a = await newPremio(sorteo.id, 'Premio A', 3);
        let d = data(await dividir(sorteo.id, 2));
        const drawnId = d.bloques[0]?.id ?? '';
        const drawnSlots = d.bloques[0]?.lugares.map((l) => l.id);
        await marcarSorteado(drawnId);

        const c = await newPremio(sorteo.id, 'Premio C', 2);
        d = data(await dividir(sorteo.id, 2));
        expect(d.bloques[0]).toMatchObject({ id: drawnId, estado: 'sorteado', siguiente: false });
        expect(d.bloques[0]?.lugares.map((l) => l.id)).toEqual(drawnSlots);
        expect(d.bloques[0]?.sorteadoEn).not.toBeNull();
        expect(d.bloques.slice(1).map((x) => x.estado)).toEqual(['pendiente', 'pendiente']);
        expect(d.bloques[1]?.siguiente).toBe(true);
        expect(premiosDe(d, 1)).toEqual([a.id, c.id]);
        expect(premiosDe(d, 2)).toEqual([c.id]);
        expect(totalLugares(d)).toBe(5);
        expect(d.resumen).toMatchObject({ bloques: 3, sorteados: 1 });
    });

    it('sin lugares para repartir da 409 y no deja cambios', async () => {
        const vacia = await newSorteo();
        const res = await dividir(vacia.id, 3);
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('No hay premios para repartir');

        // Todos los lugares en un bloque sorteado: tampoco hay qué repartir, y los pendientes vacíos no se pierden.
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 2);
        const d = data(await dividir(sorteo.id, 2));
        await marcarSorteado(d.bloques[0]?.id ?? '');
        await admin.post(`/api/sorteos/${sorteo.id}/bloques`);
        expect((await dividir(sorteo.id, 2)).status).toBe(409);
        expect((await detalle(sorteo.id)).bloques).toHaveLength(2);
    });

    it('dos dividir en paralelo terminan consistentes (sin lugares duplicados ni perdidos)', async () => {
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 7);
        await newPremio(sorteo.id, 'Premio B', 6);
        const results = await Promise.all([dividir(sorteo.id, 3), dividir(sorteo.id, 4), dividir(sorteo.id, 5)]);
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        const d = await detalle(sorteo.id);
        expect(totalLugares(d)).toBe(13);
        expect(d.sinAsignar).toEqual([]);
        expect(d.bloques.map((b) => b.numero)).toEqual(d.bloques.map((_, i) => i + 1));
        const rows = await db.select().from(raffleSlots).where(eq(raffleSlots.raffleId, sorteo.id));
        expect(rows).toHaveLength(13);
        const positions = await db.select().from(raffleBlocks).where(eq(raffleBlocks.raffleId, sorteo.id));
        expect(new Set(positions.map((b) => b.position)).size).toBe(positions.length);
    });
});

describe('mover lugares', () => {
    it('entre bloques, a sin asignar y desde sin asignar; 409 con bloque sorteado y 404 de otro sorteo', async () => {
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 4);
        let d = data(await dividir(sorteo.id, 2));
        const [b1, b2] = d.bloques;
        const slot = b1?.lugares[0]?.id ?? '';

        d = data(await mover(slot, b2?.id ?? ''));
        expect(d.bloques.map((b) => b.lugares.length)).toEqual([1, 3]);
        d = data(await mover(slot, null));
        expect(d.bloques.map((b) => b.lugares.length)).toEqual([1, 2]);
        expect(d.sinAsignar.map((l) => l.id)).toEqual([slot]);
        expect(d.premios[0]).toMatchObject({ enBloques: 3, libres: 1 });
        d = data(await mover(slot, b1?.id ?? ''));
        expect(d.bloques.map((b) => b.lugares.length)).toEqual([2, 2]);
        data(await mover(slot, b1?.id ?? '')); // mismo lugar: no cambia nada
        expect(totalLugares(await detalle(sorteo.id))).toBe(4);

        // Otro sorteo: 404.
        const otra = await newSorteo();
        await newPremio(otra.id, 'Otro', 1);
        const ajeno = data(await dividir(otra.id, 1)).bloques[0]?.id ?? '';
        const cross = await mover(slot, ajeno);
        expect(cross.status).toBe(404);
        expect(bodyOf(cross).title).toBe('Bloque no encontrado');
        expect((await mover(randomUUID(), null)).status).toBe(404);
        expect((await mover(slot, randomUUID())).status).toBe(404);
        expect((await mover('no-uuid', null)).status).toBe(400);
        expect((await admin.put(`/api/lugares/${slot}/bloque`, {})).status).toBe(400);

        // Bloque sorteado: ni desde ni hacia.
        await marcarSorteado(b2?.id ?? '');
        const toDrawn = await mover(slot, b2?.id ?? '');
        expect(toDrawn.status).toBe(409);
        expect(bodyOf(toDrawn).title).toBe('El bloque ya se sorteó');
        const fromDrawn = await mover(b2?.lugares[1]?.id ?? '', null);
        expect(fromDrawn.status).toBe(409);
        expect((await mover(b2?.lugares[1]?.id ?? '', b1?.id ?? '')).status).toBe(409);
    });
});

describe('bloques', () => {
    it('crear, borrar (los lugares vuelven a sin asignar) y siguiente en el primer pendiente', async () => {
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 4);
        let d = data(await admin.post(`/api/sorteos/${sorteo.id}/bloques`));
        expect(d.bloques).toHaveLength(1);
        expect(d.bloques[0]).toMatchObject({ numero: 1, estado: 'pendiente', lugares: [], siguiente: true });

        d = data(await dividir(sorteo.id, 2));
        const [b1, b2] = d.bloques;
        d = data(await admin.del(`/api/bloques/${b1?.id}`));
        expect(d.bloques.map((b) => [b.id, b.numero])).toEqual([[b2?.id, 1]]);
        expect(d.sinAsignar).toHaveLength(2);
        expect(d.bloques[0]?.siguiente).toBe(true);

        expect((await admin.del(`/api/bloques/${randomUUID()}`)).status).toBe(404);
        await marcarSorteado(b2?.id ?? '');
        const drawn = await admin.del(`/api/bloques/${b2?.id}`);
        expect(drawn.status).toBe(409);
        expect(bodyOf(drawn).title).toBe('El bloque ya se sorteó');
        d = data(await admin.post(`/api/sorteos/${sorteo.id}/bloques`));
        expect(d.bloques.map((b) => [b.numero, b.estado, b.siguiente])).toEqual([
            [1, 'sorteado', false],
            [2, 'pendiente', true]
        ]);
    });

    it('reordena solo los pendientes (set exacto) y los sorteados quedan fijos al principio', async () => {
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 4);
        let d = data(await dividir(sorteo.id, 1));
        const ids = d.bloques.map((b) => b.id);
        await marcarSorteado(ids[0] ?? '');
        const [, p1, p2, p3] = ids as [string, string, string, string];
        const orden = (bloqueIds: string[]) => admin.put(`/api/sorteos/${sorteo.id}/bloques/orden`, { bloqueIds });

        d = data(await orden([p3, p1, p2]));
        expect(d.bloques.map((b) => b.id)).toEqual([ids[0], p3, p1, p2]);
        expect(d.bloques.map((b) => b.numero)).toEqual([1, 2, 3, 4]);
        expect(d.bloques[1]?.siguiente).toBe(true);
        d = data(await orden([p2, p3, p1]));
        expect(d.bloques.map((b) => b.id)).toEqual([ids[0], p2, p3, p1]);

        for (const bad of [[p1, p2], [p1, p2, p3, randomUUID()], [p1, p1, p2], [ids[0] ?? '', p1, p2], []]) {
            const res = await orden(bad);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('bloqueIds');
        }
        expect((await orden(['no-uuid'])).status).toBe(400);
        expect((await detalle(sorteo.id)).bloques.map((b) => b.id)).toEqual([ids[0], p2, p3, p1]);
        expect((await admin.put(`/api/sorteos/${randomUUID()}/bloques/orden`, { bloqueIds: [] })).status).toBe(404);
    });
});

describe('borrar un lugar', () => {
    it('baja la cantidad; el último lugar borra el premio con su foto y recompacta el inventario', async () => {
        const sorteo = await newSorteo();
        const a = await newPremio(sorteo.id, 'Premio A', 2);
        const b = await newPremio(sorteo.id, 'Premio B', 1);
        const c = await newPremio(sorteo.id, 'Premio C', 1);
        const img = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#00aa00' } }).jpeg().toBuffer();
        expect(
            (await request(app).put(`/api/premios/${b.id}/foto`).set('Cookie', adminCookie).attach('foto', img, 'p.jpg')).status
        ).toBe(200);
        expect(await filesOf(sorteo.id)).toHaveLength(1);

        let d = await detalle(sorteo.id);
        const lugarA = d.sinAsignar.find((l) => l.premioId === a.id)?.id ?? '';
        d = data(await admin.del(`/api/lugares/${lugarA}`));
        expect(d.premios[0]).toMatchObject({ id: a.id, cantidad: 1, libres: 1 });
        expect(d.sorteo.lugares).toBe(3);

        const lugarB = d.sinAsignar.find((l) => l.premioId === b.id)?.id ?? '';
        d = data(await admin.del(`/api/lugares/${lugarB}`));
        expect(d.premios.map((p) => [p.id, p.orden])).toEqual([
            [a.id, 1],
            [c.id, 2]
        ]);
        expect(await filesOf(sorteo.id)).toHaveLength(0);
        expect((await admin.del(`/api/lugares/${lugarB}`)).status).toBe(404);
    });

    it('un lugar en un bloque da 409 "Sacalo del bloque primero"', async () => {
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 2);
        const d = data(await dividir(sorteo.id, 2));
        const res = await admin.del(`/api/lugares/${d.bloques[0]?.lugares[0]?.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('Sacalo del bloque primero');
        expect(totalLugares(await detalle(sorteo.id))).toBe(2);
    });
});

describe('sorteo cerrado y sesión', () => {
    it('las operaciones de bloques y lugares dan 409 con el sorteo cerrado', async () => {
        const sorteo = await newSorteo();
        await newPremio(sorteo.id, 'Premio A', 2);
        const d = data(await dividir(sorteo.id, 1));
        const [b1, b2] = d.bloques;
        const slot = b1?.lugares[0]?.id ?? '';
        expect((await admin.put(`/api/sorteos/${sorteo.id}/estado`, { estado: 'cerrado' })).status).toBe(200);

        const calls = [
            await dividir(sorteo.id, 2),
            await admin.post(`/api/sorteos/${sorteo.id}/bloques`),
            await admin.del(`/api/bloques/${b2?.id}`),
            await admin.put(`/api/sorteos/${sorteo.id}/bloques/orden`, { bloqueIds: [b1?.id, b2?.id] }),
            await mover(slot, b2?.id ?? ''),
            await admin.del(`/api/lugares/${slot}`)
        ];
        for (const res of calls) {
            expect(res.status).toBe(409);
            expect(bodyOf(res).title).toBe('El sorteo está cerrado');
        }
        expect((await detalle(sorteo.id)).bloques).toHaveLength(2);
    });

    it('401 sin cookie', async () => {
        const id = randomUUID();
        const calls: [string, string][] = [
            ['post', `/api/sorteos/${id}/bloques/dividir`],
            ['post', `/api/sorteos/${id}/bloques`],
            ['put', `/api/sorteos/${id}/bloques/orden`],
            ['delete', `/api/bloques/${id}`],
            ['put', `/api/lugares/${id}/bloque`],
            ['delete', `/api/lugares/${id}`]
        ];
        for (const [method, url] of calls) {
            expect((await request(app)[method as 'get'](url)).status, `${method} ${url}`).toBe(401);
        }
    });
});

