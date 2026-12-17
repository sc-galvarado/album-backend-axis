import { randomInt, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { eq, inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { registerParticipante } from '../src/modules/core/service.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import { photos } from '../src/modules/photos/schema.js';
import type {
    EventoData,
    EventoParticipanteData,
    EventosParticipanteData,
    ParticipanteEvento,
    ParticipanteEventoData
} from '../src/modules/core/validators.js';
import type { FotoData } from '../src/modules/photos/validators.js';
import { bodyOf } from './helpers.js';

/** Finalizar y reabrir el evento (feature 6, fase 4). Eventos, slugs e identidades únicos por prueba. */

const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
const SLUG_PREFIX = `zzz-${RUN}`;
const PREFIX = `Zz${RUN}`;
const UPLOADS = path.resolve(process.env['UPLOADS_DIR'] ?? './uploads-test');
const usedIdentidades = new Set<string>();
const app: Express = createApp();
const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;

function newIdentidad(): string {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
    usedIdentidades.add(digits);
    return digits;
}

const formatIdentidad = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`;

let counter = 0;
async function newEvent(): Promise<{ id: string; slug: string }> {
    counter += 1;
    const res = await request(app)
        .post('/api/eventos')
        .set('Cookie', adminCookie)
        .send({ name: `${PREFIX} Evento ${counter}`, eventDate: '2027-01-15', slug: `${SLUG_PREFIX}-${counter}` });
    expect(res.status).toBe(201);
    const { evento } = bodyOf<EventoData>(res).data;
    return { id: evento.id, slug: evento.slug };
}

type Persona = { token: string; identidad: string; name: string; participante?: ParticipanteEvento };

async function persona(event?: { id: string }): Promise<Persona> {
    const identidad = newIdentidad();
    const name = `${PREFIX} Persona ${randomUUID().slice(0, 4)}`;
    // Por el servicio y no por la API: el registro tiene límite de 20 por minuto por IP.
    // El registro ya no crea personas: la persona tiene que existir (la carga el Admin).
    await db.insert(contacts).values({ name, identidad: formatIdentidad(identidad), origin: 'manual' });
    const { token } = await registerParticipante({ identidad: formatIdentidad(identidad) });
    const p: Persona = { token, identidad, name };
    if (event !== undefined) {
        const add = await request(app)
            .post(`/api/eventos/${event.id}/participantes`)
            .set('Cookie', adminCookie)
            .send({ name, identidad });
        expect(add.status).toBe(201);
        p.participante = bodyOf<ParticipanteEventoData>(add).data.participante;
    }
    return p;
}

const jpeg = (width = 400, height = 300) =>
    sharp({ create: { width, height, channels: 3, background: '#3366cc' } })
        .jpeg()
        .toBuffer();

type Fields = { uploadId?: string | undefined; descripcion?: string | undefined; file?: Buffer | undefined };

function subir(token: string | null, slug: string, fields: Fields = {}, filename = 'foto.jpg') {
    const req = request(app).post(`/api/album/${slug}/fotos`);
    if (token !== null) req.set('X-Device-Token', token);
    if (fields.uploadId !== undefined) req.field('uploadId', fields.uploadId);
    if (fields.descripcion !== undefined) req.field('descripcion', fields.descripcion);
    if (fields.file !== undefined) req.attach('foto', fields.file, filename);
    return req;
}

const abs = (relative: string) => path.resolve(UPLOADS, relative);

async function subirOk(p: Persona, slug: string, file?: Buffer, extra: Partial<Fields> = {}) {
    const res = await subir(p.token, slug, { uploadId: randomUUID(), file: file ?? (await jpeg()), ...extra });
    expect(res.status).toBe(201);
    return bodyOf<FotoData>(res).data.foto;
}

afterAll(async () => {
    const mine = await db
        .select({ id: events.id })
        .from(events)
        .where(like(events.slug, `${SLUG_PREFIX}-%`));
    const ids = mine.map((row) => row.id);
    if (ids.length > 0) {
        await db.delete(photos).where(inArray(photos.eventId, ids));
        await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
        await db.delete(events).where(inArray(events.id, ids));
        for (const id of ids) await rm(abs(`fotos/${id}`), { recursive: true, force: true });
    }
    if (usedIdentidades.size > 0) await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

const adminPost = (url: string) => request(app).post(url).set('Cookie', adminCookie);
const finalizar = (id: string) => adminPost(`/api/eventos/${id}/finalizar`);
const reabrir = (id: string) => adminPost(`/api/eventos/${id}/reabrir`);
const evento = (res: request.Response) => bodyOf<EventoData>(res).data.evento;
const editar = (token: string, slug: string, fotoId: string, descripcion: string) =>
    request(app).patch(`/api/album/${slug}/fotos/${fotoId}`).set('X-Device-Token', token).send({ descripcion });

describe('finalizar y reabrir', () => {
    it('finalizar da 200, es idempotente y no cambia la fecha; reabrir también', async () => {
        const ev = await newEvent();
        const first = await finalizar(ev.id);
        expect(first.status, JSON.stringify(first.body)).toBe(200);
        expect(bodyOf(first)).toMatchObject({ title: 'Evento finalizado', message: 'Ya no se pueden subir fotos.' });
        const date = evento(first).finalizadoEn;
        expect(date).toMatch(/^\d{4}-\d{2}-\d{2}T/);

        const again = await finalizar(ev.id);
        expect(again.status).toBe(200);
        expect(evento(again).finalizadoEn).toBe(date);

        const open = await reabrir(ev.id);
        expect(open.status).toBe(200);
        expect(bodyOf(open)).toMatchObject({ title: 'Evento reabierto', message: 'Ya se pueden subir fotos otra vez.' });
        expect(evento(open).finalizadoEn).toBeNull();
        const openAgain = await reabrir(ev.id);
        expect(openAgain.status).toBe(200);
        expect(evento(openAgain).finalizadoEn).toBeNull();
    });

    it('404 con evento inexistente, 400 con id inválido y pide Admin', async () => {
        expect((await finalizar(randomUUID())).status).toBe(404);
        expect((await reabrir(randomUUID())).status).toBe(404);
        expect((await finalizar('no-es-uuid')).status).toBe(400);
        const id = randomUUID();
        expect((await request(app).post(`/api/eventos/${id}/finalizar`)).status).toBe(401);
        expect((await request(app).post(`/api/eventos/${id}/reabrir`)).status).toBe(401);
    });

    it('finalizadoEn aparece en el Admin (lista, detalle, crear, editar) y en el participante', async () => {
        const ev = await newEvent();
        const p = await persona(ev);
        const created = await request(app)
            .get(`/api/eventos/${ev.id}`)
            .set('Cookie', adminCookie);
        expect(evento(created).finalizadoEn).toBeNull();

        await finalizar(ev.id);
        const list = await request(app).get('/api/eventos').set('Cookie', adminCookie);
        const row = bodyOf<{ eventos: { id: string; finalizadoEn: string | null }[] }>(list).data.eventos.find(
            (e) => e.id === ev.id
        );
        expect(row?.finalizadoEn).not.toBeNull();
        const detail = await request(app).get(`/api/eventos/${ev.id}`).set('Cookie', adminCookie);
        expect(evento(detail).finalizadoEn).not.toBeNull();
        const patched = await request(app)
            .patch(`/api/eventos/${ev.id}`)
            .set('Cookie', adminCookie)
            .send({ description: 'Nueva' });
        expect(evento(patched).finalizadoEn).not.toBeNull();

        const mine = await request(app).get('/api/participantes/me/eventos').set('X-Device-Token', p.token);
        const listed = bodyOf<EventosParticipanteData>(mine).data.eventos.find((e) => e.slug === ev.slug);
        expect(listed?.finalizadoEn).not.toBeNull();
        const entry = await request(app)
            .get(`/api/participantes/me/eventos/${ev.slug}`)
            .set('X-Device-Token', p.token);
        expect(bodyOf<EventoParticipanteData>(entry).data.evento.finalizadoEn).not.toBeNull();

        await reabrir(ev.id);
        const after = await request(app)
            .get(`/api/participantes/me/eventos/${ev.slug}`)
            .set('X-Device-Token', p.token);
        expect(bodyOf<EventoParticipanteData>(after).data.evento.finalizadoEn).toBeNull();
    });
});

describe('con el evento finalizado', () => {
    it('subir da 409 y después de reabrir vuelve a subir', async () => {
        const ev = await newEvent();
        const p = await persona(ev);
        await finalizar(ev.id);
        const blocked = await subir(p.token, ev.slug, { uploadId: randomUUID(), file: await jpeg() });
        expect(blocked.status).toBe(409);
        expect(bodyOf(blocked)).toMatchObject({
            title: 'Evento finalizado',
            message: 'Este evento ya terminó: no se pueden subir más fotos.',
            data: null
        });
        expect(await db.select().from(photos).where(eq(photos.eventId, ev.id))).toHaveLength(0);

        await reabrir(ev.id);
        await subirOk(p, ev.slug);
    });

    it('un reintento con un ID de subida ya guardado devuelve la foto', async () => {
        const ev = await newEvent();
        const p = await persona(ev);
        const uploadId = randomUUID();
        const file = await jpeg();
        const first = await subir(p.token, ev.slug, { uploadId, file });
        expect(first.status).toBe(201);
        await finalizar(ev.id);
        const retry = await subir(p.token, ev.slug, { uploadId, file });
        expect(retry.status).toBe(200);
        expect(bodyOf<FotoData>(retry).data.foto.id).toBe(bodyOf<FotoData>(first).data.foto.id);
    });

    it('editar la descripción da 409, y funciona al reabrir', async () => {
        const ev = await newEvent();
        const p = await persona(ev);
        const foto = await subirOk(p, ev.slug);
        await finalizar(ev.id);
        const blocked = await editar(p.token, ev.slug, foto.id, 'Otra');
        expect(blocked.status).toBe(409);
        expect(bodyOf(blocked)).toMatchObject({
            title: 'Evento finalizado',
            message: 'Este evento ya terminó: no se pueden editar las fotos.',
            data: null
        });
        await reabrir(ev.id);
        expect((await editar(p.token, ev.slug, foto.id, 'Otra')).status).toBe(200);
    });

    it('la moderación del Admin sigue funcionando y el álbum se lee', async () => {
        const ev = await newEvent();
        const p = await persona(ev);
        const foto = await subirOk(p, ev.slug);
        await finalizar(ev.id);
        const hide = await request(app)
            .put(`/api/fotos/${foto.id}/visibilidad`)
            .set('Cookie', adminCookie)
            .send({ oculta: true });
        expect(hide.status, JSON.stringify(hide.body)).toBe(200);
        const album = await request(app).get(`/api/album/${ev.slug}/fotos`).set('X-Device-Token', p.token);
        expect(album.status).toBe(200);
    });
});
