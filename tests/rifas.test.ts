import { randomInt, randomUUID } from 'node:crypto';
import { access, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData, ParticipanteEvento, ParticipanteEventoData } from '../src/modules/core/validators.js';
import { rafflePrizes, raffles } from '../src/modules/raffles/schema.js';
import type {
    DetalleRifaData,
    Premio,
    PremioData,
    PremiosData,
    Rifa,
    RifaData,
    RifasData
} from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';

/** Rifas e inventario (feature 4, fase 1). */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzr-${RUN}`;
const PREFIX = `Zz${RUN}`;
const UPLOADS = path.resolve(process.env['UPLOADS_DIR'] ?? './uploads-test');
const usedIdentidades = new Set<string>();
const app: Express = createApp();
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

const admin = {
    get: (url: string) => request(app).get(url).set('Cookie', adminCookie),
    post: (url: string, body: object) => request(app).post(url).set('Cookie', adminCookie).send(body),
    patch: (url: string, body: object) => request(app).patch(url).set('Cookie', adminCookie).send(body),
    put: (url: string, body: object) => request(app).put(url).set('Cookie', adminCookie).send(body),
    del: (url: string) => request(app).delete(url).set('Cookie', adminCookie)
};

let counter = 0;
async function newEvent(eventDate = '2027-02-10'): Promise<{ id: string; slug: string }> {
    counter += 1;
    const res = await admin.post('/api/eventos', {
        name: `${PREFIX} Evento ${counter}`,
        eventDate,
        slug: `${SLUG_PREFIX}-${counter}`
    });
    expect(res.status).toBe(201);
    const { evento } = bodyOf<EventoData>(res).data;
    return { id: evento.id, slug: evento.slug };
}

async function addParticipante(eventId: string): Promise<ParticipanteEvento> {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
    const res = await admin.post(`/api/eventos/${eventId}/participantes`, {
        name: `${PREFIX} Persona ${randomUUID().slice(0, 4)}`,
        identidad: digits
    });
    expect(res.status).toBe(201);
    return bodyOf<ParticipanteEventoData>(res).data.participante;
}

async function newRifa(eventId: string, body: object = { nombre: 'Rifa de cierre' }): Promise<Rifa> {
    const res = await admin.post(`/api/eventos/${eventId}/rifas`, body);
    expect(res.status).toBe(201);
    return bodyOf<RifaData>(res).data.rifa;
}

async function newPremio(rifaId: string, nombre = 'Smart TV', cantidad = 1): Promise<Premio> {
    const res = await admin.post(`/api/rifas/${rifaId}/premios`, { nombre, cantidad });
    expect(res.status).toBe(201);
    return bodyOf<PremioData>(res).data.premio;
}

const detalle = async (rifaId: string) => {
    const res = await admin.get(`/api/rifas/${rifaId}`);
    expect(res.status).toBe(200);
    return bodyOf<DetalleRifaData>(res).data;
};

const setEstado = (rifaId: string, estado: string) => admin.put(`/api/rifas/${rifaId}/estado`, { estado });

const image = (format: 'jpeg' | 'png' | 'webp' = 'jpeg', width = 1600, height = 1000) =>
    sharp({ create: { width, height, channels: 3, background: '#cc3366' } })
        .toFormat(format)
        .toBuffer();

const subirFoto = async (premioId: string, buffer: Buffer, filename = 'premio.jpg') =>
    request(app).put(`/api/premios/${premioId}/foto`).set('Cookie', adminCookie).attach('foto', buffer, filename);

const exists = (relative: string) =>
    access(path.resolve(UPLOADS, relative)).then(
        () => true,
        () => false
    );

const raffleDir = (rifaId: string) => path.resolve(UPLOADS, `raffles/${rifaId}`);
const filesOf = (rifaId: string) => readdir(raffleDir(rifaId)).catch(() => [] as string[]);

afterAll(async () => {
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        const rifas = await db.select({ id: raffles.id }).from(raffles).where(inArray(raffles.eventId, ids));
        for (const rifa of rifas) await rm(raffleDir(rifa.id), { recursive: true, force: true });
        await db.delete(raffles).where(inArray(raffles.eventId, ids));
        await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
    }
    if (usedIdentidades.size > 0) await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

describe('sin cookie', () => {
    it('todos los endpoints dan 401', async () => {
        const id = randomUUID();
        const calls: [string, string][] = [
            ['get', `/api/eventos/${id}/rifas`],
            ['post', `/api/eventos/${id}/rifas`],
            ['get', `/api/rifas/${id}`],
            ['patch', `/api/rifas/${id}`],
            ['put', `/api/rifas/${id}/estado`],
            ['delete', `/api/rifas/${id}`],
            ['post', `/api/rifas/${id}/premios`],
            ['put', `/api/rifas/${id}/premios/orden`],
            ['patch', `/api/premios/${id}`],
            ['delete', `/api/premios/${id}`],
            ['put', `/api/premios/${id}/foto`],
            ['delete', `/api/premios/${id}/foto`],
            ['get', `/api/premios/${id}/foto`]
        ];
        for (const [method, url] of calls) {
            const res = await request(app)[method as 'get'](url);
            expect(res.status, `${method} ${url}`).toBe(401);
        }
    });

    it('una ruta inexistente sigue dando 404 (el módulo no toma todo /api)', async () => {
        expect((await request(app).get('/api/no-existe')).status).toBe(404);
    });
});

describe('rifas', () => {
    it('crea con la fecha del evento por defecto, lista de la más nueva a la más vieja y valida', async () => {
        const event = await newEvent('2027-03-05');
        const a = await newRifa(event.id, { nombre: '  Rifa A  ', descripcion: '  ' });
        expect(a).toMatchObject({
            nombre: 'Rifa A',
            descripcion: null,
            fecha: '2027-03-05',
            estado: 'borrador',
            premios: 0,
            lugares: 0
        });
        const b = await newRifa(event.id, { nombre: 'Rifa B', descripcion: 'Con premios', fecha: '2027-03-06' });
        expect(b.fecha).toBe('2027-03-06');
        expect(b.descripcion).toBe('Con premios');

        const list = await admin.get(`/api/eventos/${event.id}/rifas`);
        expect(bodyOf<RifasData>(list).data.rifas.map((r) => r.id)).toEqual([b.id, a.id]);

        for (const body of [{}, { nombre: 'ab' }, { nombre: 'Rifa', fecha: '2027-02-30' }, { nombre: 'Rifa', fecha: 'x' }]) {
            const bad = await admin.post(`/api/eventos/${event.id}/rifas`, body);
            expect(bad.status).toBe(400);
        }
        expect((await admin.post(`/api/eventos/${randomUUID()}/rifas`, { nombre: 'Rifa' })).status).toBe(404);
        expect((await admin.get(`/api/eventos/${randomUUID()}/rifas`)).status).toBe(404);
        expect((await admin.get('/api/eventos/no-uuid/rifas')).status).toBe(400);
    });

    it('edita, cambia de estado (idempotente, cualquier cambio) y borra', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);

        const edited = await admin.patch(`/api/rifas/${rifa.id}`, { nombre: 'Nueva', descripcion: null, fecha: '2027-04-01' });
        expect(edited.status).toBe(200);
        expect(bodyOf<RifaData>(edited).data.rifa).toMatchObject({ nombre: 'Nueva', descripcion: null, fecha: '2027-04-01' });

        for (const estado of ['abierta', 'abierta', 'cerrada', 'abierta', 'borrador']) {
            const res = await setEstado(rifa.id, estado);
            expect(res.status).toBe(200);
            expect(bodyOf<RifaData>(res).data.rifa.estado).toBe(estado);
        }
        expect((await setEstado(rifa.id, 'otro')).status).toBe(400);

        expect((await admin.del(`/api/rifas/${rifa.id}`)).status).toBe(200);
        expect((await admin.get(`/api/rifas/${rifa.id}`)).status).toBe(404);
        expect((await admin.del(`/api/rifas/${rifa.id}`)).status).toBe(404);
        expect((await admin.patch(`/api/rifas/${randomUUID()}`, { nombre: 'Rifa' })).status).toBe(404);
        expect((await setEstado(randomUUID(), 'abierta')).status).toBe(404);
    });

    it('un evento con rifas no se puede borrar', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const res = await admin.del(`/api/eventos/${event.id}`);
        expect(res.status).toBe(409);
        expect(bodyOf(res).title).toBe('No se puede eliminar');
        await admin.del(`/api/rifas/${rifa.id}`);
        expect((await admin.del(`/api/eventos/${event.id}`)).status).toBe(200);
    });
});

describe('detalle y resumen', () => {
    it('premios, lugares y elegibles (presentes no excluidos)', async () => {
        const event = await newEvent('2027-05-01');
        const [ana, beto, caro, dani] = [
            await addParticipante(event.id),
            await addParticipante(event.id),
            await addParticipante(event.id),
            await addParticipante(event.id)
        ];
        const presente = (p: ParticipanteEvento) =>
            admin.put(`/api/eventos/${event.id}/participantes/${p.id}/asistencia`, { presente: true });
        for (const p of [ana, beto, caro]) expect((await presente(p)).status).toBe(200);
        // caro presente pero excluido; dani sigue invitado.
        const excl = await admin.put(`/api/eventos/${event.id}/participantes/${caro.id}/exclusion`, {
            excluido: true,
            motivo: 'No participa'
        });
        expect(excl.status).toBe(200);
        expect(dani.asistencia).toBe('invitado');

        const rifa = await newRifa(event.id);
        await newPremio(rifa.id, 'Smart TV', 1);
        await newPremio(rifa.id, 'Vale de compras', 3);

        const data = await detalle(rifa.id);
        expect(data.resumen).toEqual({
            premios: 2,
            lugares: 4,
            elegibles: 2,
            bloques: 0,
            sorteados: 0,
            sinAsignar: 4
        });
        expect(data.rifa).toMatchObject({ premios: 2, lugares: 4 });
        expect(data.evento).toMatchObject({ id: event.id, slug: event.slug, fecha: '2027-05-01' });
        expect(data.premios.map((p) => [p.nombre, p.cantidad, p.orden, p.fotoUrl])).toEqual([
            ['Smart TV', 1, 1, null],
            ['Vale de compras', 3, 2, null]
        ]);
        const list = bodyOf<RifasData>(await admin.get(`/api/eventos/${event.id}/rifas`)).data.rifas;
        expect(list[0]).toMatchObject({ premios: 2, lugares: 4 });
    });
});

describe('premios', () => {
    it('crea al final, edita, valida y recompacta el orden al borrar', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const [a, b, c] = [await newPremio(rifa.id, 'Premio A'), await newPremio(rifa.id, 'Premio B', 2), await newPremio(rifa.id, 'Premio C')];
        expect([a.orden, b.orden, c.orden]).toEqual([1, 2, 3]);

        const edited = await admin.patch(`/api/premios/${b.id}`, { nombre: 'Premio B2', cantidad: 5 });
        expect(bodyOf<PremioData>(edited).data.premio).toMatchObject({ nombre: 'Premio B2', cantidad: 5, orden: 2 });
        expect((await admin.patch(`/api/premios/${b.id}`, {})).status).toBe(200);

        for (const body of [{ nombre: 'x', cantidad: 1 }, { nombre: 'Premio', cantidad: 0 }, { nombre: 'Premio', cantidad: 1001 }, { nombre: 'Premio', cantidad: 1.5 }, { nombre: 'Premio', cantidad: '2' }, { nombre: 'Premio' }]) {
            expect((await admin.post(`/api/rifas/${rifa.id}/premios`, body)).status).toBe(400);
        }
        expect((await admin.patch(`/api/premios/${b.id}`, { cantidad: 0 })).status).toBe(400);
        expect((await admin.post(`/api/rifas/${randomUUID()}/premios`, { nombre: 'Premio', cantidad: 1 })).status).toBe(404);
        expect((await admin.patch(`/api/premios/${randomUUID()}`, { nombre: 'Premio' })).status).toBe(404);

        expect((await admin.del(`/api/premios/${a.id}`)).status).toBe(200);
        expect((await admin.del(`/api/premios/${a.id}`)).status).toBe(404);
        const after = await detalle(rifa.id);
        expect(after.premios.map((p) => [p.nombre, p.orden])).toEqual([
            ['Premio B2', 1],
            ['Premio C', 2]
        ]);
        const next = await newPremio(rifa.id, 'Premio D');
        expect(next.orden).toBe(3);
    });

    it('reordena con el set exacto de ids (válido, falta, sobra, repetido y dos seguidos)', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const [a, b, c] = [await newPremio(rifa.id, 'Premio A'), await newPremio(rifa.id, 'Premio B'), await newPremio(rifa.id, 'Premio C')];
        const orden = (ids: string[]) => admin.put(`/api/rifas/${rifa.id}/premios/orden`, { premioIds: ids });

        const ok = await orden([c.id, a.id, b.id]);
        expect(ok.status).toBe(200);
        expect(bodyOf<PremiosData>(ok).data.premios.map((p) => [p.nombre, p.orden])).toEqual([
            ['Premio C', 1],
            ['Premio A', 2],
            ['Premio B', 3]
        ]);
        const again = await orden([b.id, c.id, a.id]);
        expect(bodyOf<PremiosData>(again).data.premios.map((p) => p.id)).toEqual([b.id, c.id, a.id]);
        expect((await detalle(rifa.id)).premios.map((p) => p.id)).toEqual([b.id, c.id, a.id]);

        const otra = await newRifa(event.id);
        const ajeno = await newPremio(otra.id, 'Ajeno');
        for (const ids of [[a.id, b.id], [a.id, b.id, c.id, randomUUID()], [a.id, a.id, b.id], [a.id, b.id, ajeno.id], []]) {
            const res = await orden(ids);
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('premioIds');
        }
        expect((await orden(['no-uuid'])).status).toBe(400);
        // El orden no cambió tras los intentos fallidos.
        expect((await detalle(rifa.id)).premios.map((p) => p.id)).toEqual([b.id, c.id, a.id]);
        expect((await admin.put(`/api/rifas/${randomUUID()}/premios/orden`, { premioIds: [] })).status).toBe(404);
    });
});

describe('rifa cerrada', () => {
    it('es de solo lectura (409) salvo el estado', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const premio = await newPremio(rifa.id);
        expect((await setEstado(rifa.id, 'cerrada')).status).toBe(200);

        const cerrada = (res: request.Response) => {
            expect(res.status).toBe(409);
            expect(bodyOf(res).title).toBe('La rifa está cerrada');
            expect(bodyOf(res).message).toBe('Volvé a abrirla para cambiar el inventario.');
        };
        cerrada(await admin.patch(`/api/rifas/${rifa.id}`, { nombre: 'Otro nombre' }));
        cerrada(await admin.del(`/api/rifas/${rifa.id}`));
        cerrada(await admin.post(`/api/rifas/${rifa.id}/premios`, { nombre: 'Premio', cantidad: 1 }));
        cerrada(await admin.patch(`/api/premios/${premio.id}`, { cantidad: 2 }));
        cerrada(await admin.del(`/api/premios/${premio.id}`));
        cerrada(await admin.put(`/api/rifas/${rifa.id}/premios/orden`, { premioIds: [premio.id] }));
        cerrada(await subirFoto(premio.id, await image()));
        cerrada(await admin.del(`/api/premios/${premio.id}/foto`));

        // Las lecturas siguen y se puede reabrir.
        expect((await detalle(rifa.id)).premios).toHaveLength(1);
        expect((await setEstado(rifa.id, 'cerrada')).status).toBe(200);
        expect((await setEstado(rifa.id, 'abierta')).status).toBe(200);
        expect((await admin.patch(`/api/premios/${premio.id}`, { cantidad: 2 })).status).toBe(200);
    });
});

describe('foto del premio', () => {
    it('se vuelve a codificar sin EXIF a 800 px, se sirve con la cookie y se reemplaza limpiando el disco', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const premio = await newPremio(rifa.id);

        // JPEG grande con EXIF (orientación 6 => se endereza: 1600x1000 pasa a 1000x1600 antes de achicar).
        const withExif = await sharp(await image('jpeg', 1600, 1000))
            .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secreto' } } })
            .jpeg()
            .toBuffer();
        expect((await sharp(withExif).metadata()).exif).toBeDefined();

        const up = await subirFoto(premio.id, withExif);
        expect(up.status).toBe(200);
        const first = bodyOf<PremioData>(up).data.premio;
        expect(first.fotoUrl).toMatch(new RegExp(`^/api/premios/${premio.id}/foto\\?v=[0-9a-f]{8}$`));
        expect(await filesOf(rifa.id)).toHaveLength(1);

        const get = await request(app)
            .get(first.fotoUrl ?? '')
            .set('Cookie', adminCookie)
            .buffer(true)
            .parse((res, cb) => {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () => cb(null, Buffer.concat(chunks)));
            });
        expect(get.status).toBe(200);
        expect(get.headers['content-type']).toBe('image/jpeg');
        expect(get.headers['cache-control']).toBe('private, max-age=300');
        const meta = await sharp(get.body as Buffer).metadata();
        expect(meta.format).toBe('jpeg');
        expect(meta.exif).toBeUndefined();
        expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(800);
        expect([meta.width, meta.height]).toEqual([500, 800]);

        // Reemplazo (PNG chico: no se agranda): el archivo anterior se borra y la versión cambia.
        const [oldFile] = await filesOf(rifa.id);
        const replaced = await subirFoto(premio.id, await image('png', 300, 200), 'p.png');
        expect(replaced.status).toBe(200);
        const second = bodyOf<PremioData>(replaced).data.premio;
        expect(second.fotoUrl).not.toBe(first.fotoUrl);
        const files = await filesOf(rifa.id);
        expect(files).toHaveLength(1);
        expect(files[0]).not.toBe(oldFile);
        const meta2 = await sharp(path.resolve(raffleDir(rifa.id), files[0] ?? '')).metadata();
        expect([meta2.width, meta2.height]).toEqual([300, 200]);

        const webp = await subirFoto(premio.id, await image('webp', 100, 100), 'p.webp');
        expect(webp.status).toBe(200);

        const del = await admin.del(`/api/premios/${premio.id}/foto`);
        expect(del.status).toBe(200);
        expect(bodyOf<PremioData>(del).data.premio.fotoUrl).toBeNull();
        expect(await filesOf(rifa.id)).toHaveLength(0);
        expect((await admin.del(`/api/premios/${premio.id}/foto`)).status).toBe(200);
        const missing = await admin.get(`/api/premios/${premio.id}/foto`);
        expect(missing.status).toBe(404);
        expect(bodyOf(missing).title).toBe('El premio no tiene foto');
    });

    it('errores: 415 por tipo inválido, 400 sin archivo, 413 por tamaño y 404', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const premio = await newPremio(rifa.id);

        const text = await subirFoto(premio.id, Buffer.from('no soy una imagen'), 'x.jpg');
        expect(text.status).toBe(415);
        expect(await filesOf(rifa.id)).toHaveLength(0);

        const none = await request(app).put(`/api/premios/${premio.id}/foto`).set('Cookie', adminCookie).field('x', 'y');
        expect(none.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(none).data[0]?.path).toBe('foto');

        const big = await subirFoto(premio.id, Buffer.alloc(15 * 1024 * 1024 + 1, 1));
        expect(big.status).toBe(413);

        expect((await subirFoto(randomUUID(), await image())).status).toBe(404);
        expect((await admin.get(`/api/premios/${randomUUID()}/foto`)).status).toBe(404);
        expect((await admin.del(`/api/premios/${randomUUID()}/foto`)).status).toBe(404);
        expect((await admin.get(`/api/premios/${premio.id}/foto`)).status).toBe(404);
    });

    it('borrar un premio o una rifa borra sus fotos', async () => {
        const event = await newEvent();
        const rifa = await newRifa(event.id);
        const a = await newPremio(rifa.id, 'Premio A');
        const b = await newPremio(rifa.id, 'Premio B');
        expect((await subirFoto(a.id, await image())).status).toBe(200);
        expect((await subirFoto(b.id, await image())).status).toBe(200);
        expect(await filesOf(rifa.id)).toHaveLength(2);

        expect((await admin.del(`/api/premios/${a.id}`)).status).toBe(200);
        expect(await filesOf(rifa.id)).toHaveLength(1);

        expect((await admin.del(`/api/rifas/${rifa.id}`)).status).toBe(200);
        expect(await filesOf(rifa.id)).toHaveLength(0);
        expect(await exists(`raffles/${rifa.id}`)).toBe(true); // la carpeta vacía queda; los archivos no
        const rows = await db.select().from(rafflePrizes).where(eq(rafflePrizes.raffleId, rifa.id));
        expect(rows).toHaveLength(0);
    });
});
