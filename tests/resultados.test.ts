import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { contacts, eventParticipants } from '../src/modules/core/schema.js';
import { raffleBlocks, raffleWinners } from '../src/modules/raffles/schema.js';
import type {
    GanadoresEventoData,
    ResultadosData
} from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** Resultados (feature 4, fase 4). */

const app = createApp();
const kit = createSorteoKit(app, 'r');
const { admin, newEvent, addPersona, addPersonas, newSorteo, sortearOk, detalle } = kit;

afterAll(kit.cleanup);

const winnersOf = (blockId: string) => db.select().from(raffleWinners).where(eq(raffleWinners.blockId, blockId));
const resultados = async (sorteoId: string) => {
    const res = await admin.get(`/api/sorteos/${sorteoId}/resultados`);
    expect(res.status).toBe(200);
    return bodyOf<ResultadosData>(res).data;
};

describe('sin cookie', () => {
    it('da 401', async () => {
        const id = randomUUID();
        expect((await request(app).get(`/api/sorteos/${id}/resultados`)).status).toBe(401);
        expect((await request(app).get(`/api/sorteos/${id}/resultados.csv`)).status).toBe(401);
        expect((await request(app).get(`/api/eventos/${id}/ganadores`)).status).toBe(401);
    });
});

describe('volver a sortear (retirado)', () => {
    it('POST /api/bloques/:id/anular da 404 y el bloque sigue sorteado con sus ganadores', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 3);
        const r = await newSorteo(eventId, [['Premio uno', 3]], 3);
        const id = r.detalle.bloques[0]?.id ?? '';
        await sortearOk(id);

        const res = await admin.post(`/api/bloques/${id}/anular`);
        expect(res.status).toBe(404);
        expect(await winnersOf(id)).toHaveLength(3);
        const [row] = await db.select().from(raffleBlocks).where(eq(raffleBlocks.id, id));
        expect(row?.status).toBe('sorteado');
        expect(row?.drawnAt).not.toBeNull();
        const d = await detalle(r.sorteo.id);
        expect(d.bloques[0]).toMatchObject({ estado: 'sorteado' });
        expect(d.bloques[0]?.ganadores).toHaveLength(3);
    });
});

describe('resultados', () => {
    it('formas, sinSortear y totales', async () => {
        const eventId = await newEvent();
        const people = await addPersonas(eventId, 4);
        const r = await newSorteo(eventId, [['Smart TV', 1], ['Vale', 3]], 2);
        await admin.post(`/api/sorteos/${r.sorteo.id}/bloques`);

        const empty = await resultados(r.sorteo.id);
        expect(empty.bloques).toEqual([]);
        expect(empty.totales).toEqual({ premios: 4, sorteados: 0, sinSortear: 4, ganadores: 0 });
        expect(empty.sinSortear).toEqual([
            { premioId: r.premios[0]?.id, nombre: 'Smart TV', cantidad: 1 },
            { premioId: r.premios[1]?.id, nombre: 'Vale', cantidad: 3 }
        ]);

        const drawn = await sortearOk(r.detalle.bloques[0]?.id ?? '');
        const data = await resultados(r.sorteo.id);
        expect(data.sorteo).toMatchObject({ id: r.sorteo.id, estado: 'abierto' });
        expect(data.evento.id).toBe(eventId);
        expect(data.totales).toEqual({ premios: 4, sorteados: 2, sinSortear: 2, ganadores: 2 });
        expect(data.bloques).toHaveLength(1);
        expect(data.bloques[0]).toMatchObject({ id: r.detalle.bloques[0]?.id, numero: 1, sorteadoEn: drawn.bloque.sorteadoEn });
        const first = data.bloques[0]?.ganadores[0];
        const person = people.find((p) => p.boleto === first?.boleto);
        const [row] = await db
            .select({ identidad: contacts.identidad })
            .from(eventParticipants)
            .innerJoin(contacts, eq(contacts.id, eventParticipants.contactId))
            .where(eq(eventParticipants.id, person?.id ?? ''));
        expect(first?.identidad).toBe(row?.identidad);
        expect(first?.identidad).toMatch(/^\d{13}$/);
        expect(data.bloques[0]?.ganadores.map((g) => g.orden)).toEqual([1, 2]);
        // Quedan: lo que no se sorteó (Vale 2 del bloque pendiente), sin el premio ya entregado.
        const left = data.sinSortear.reduce((sum, p) => sum + p.cantidad, 0);
        expect(left).toBe(2);
        expect((await kit.tombola(r.sorteo.id)).ganadoresTotal).toBe(2);
    });

    it('404 con sorteo inexistente y 400 con id inválido', async () => {
        const nf = await admin.get(`/api/sorteos/${randomUUID()}/resultados`);
        expect(nf.status).toBe(404);
        expect(bodyOf(nf).title).toBe('Sorteo no encontrado');
        expect((await admin.get(`/api/sorteos/${randomUUID()}/resultados.csv`)).status).toBe(404);
        expect((await admin.get('/api/sorteos/no-es-uuid/resultados')).status).toBe(400);
    });
});

describe('resultados.csv', () => {
    it('lleva BOM, encabezado, filas y escapa fórmulas', async () => {
        const eventId = await newEvent();
        const [p] = await addPersonas(eventId, 1);
        // Un nombre que parece fórmula y otro con coma/comillas.
        const [participant] = await db.select().from(eventParticipants).where(eq(eventParticipants.id, p?.id ?? ''));
        await db.update(contacts).set({ name: '=SUMA(1,2)' }).where(eq(contacts.id, participant?.contactId ?? ''));
        const r = await newSorteo(eventId, [['Cámara, "pro"', 1]], 1);
        await admin.put(`/api/sorteos/${r.sorteo.id}/estado`, { estado: 'abierto' });
        await sortearOk(r.detalle.bloques[0]?.id ?? '');

        const res = await admin.get(`/api/sorteos/${r.sorteo.id}/resultados.csv`).buffer(true).parse((incoming, done) => {
            const chunks: Buffer[] = [];
            incoming.on('data', (c: Buffer) => chunks.push(c));
            incoming.on('end', () => done(null, Buffer.concat(chunks)));
        });
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toBe('attachment; filename="sorteo-de-sorteo-resultados.csv"');
        const text = (res.body as Buffer).toString('utf8');
        expect(text.charCodeAt(0)).toBe(0xfeff);
        const lines = text.slice(1).split('\r\n');
        expect(lines[0]).toBe('bloque,orden,boleto,nombre,identidad,premio,sorteado');
        expect(lines[1]).toContain(`'=SUMA(1`);
        expect(lines[1]).toContain('"\'=SUMA(1,2)"');
        expect(lines[1]).toContain('"Cámara, ""pro"""');
        expect(lines[2]).toBe('');
    });

    it('sin ganadores: solo el encabezado', async () => {
        const eventId = await newEvent();
        await addPersona(eventId);
        const r = await newSorteo(eventId, [['Premio uno', 1]], 1);
        const res = await admin.get(`/api/sorteos/${r.sorteo.id}/resultados.csv`);
        expect(res.status).toBe(200);
        expect(res.text).toBe('\uFEFFbloque,orden,boleto,nombre,identidad,premio,sorteado\r\n');
    });
});

describe('ganadores del evento', () => {
    it('junta varias sorteos y da 404 con evento inexistente', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 4);
        const a = await newSorteo(eventId, [['Premio A', 2]], 2);
        const b = await newSorteo(eventId, [['Premio B', 1]], 1);
        const none = await admin.get(`/api/eventos/${eventId}/ganadores`);
        expect(bodyOf<GanadoresEventoData>(none).data).toEqual({ ganadores: [], total: 0 });

        const first = await sortearOk(a.detalle.bloques[0]?.id ?? '');
        const second = await sortearOk(b.detalle.bloques[0]?.id ?? '');
        const res = await admin.get(`/api/eventos/${eventId}/ganadores`);
        expect(res.status).toBe(200);
        const { ganadores, total } = bodyOf<GanadoresEventoData>(res).data;
        expect(total).toBe(3);
        expect(ganadores.map((g) => g.sorteo.id)).toEqual([a.sorteo.id, a.sorteo.id, b.sorteo.id]);
        expect(ganadores.map((g) => g.boleto)).toEqual([...first.ganadores, ...second.ganadores].map((g) => g.boleto));
        expect(ganadores[0]).toMatchObject({
            premio: { nombre: 'Premio A' },
            bloque: { id: a.detalle.bloques[0]?.id, numero: 1 },
            sorteadoEn: first.bloque.sorteadoEn
        });
        expect(ganadores[0]?.eventParticipantId).toMatch(/^[0-9a-f-]{36}$/);

        const nf = await admin.get(`/api/eventos/${randomUUID()}/ganadores`);
        expect(nf.status).toBe(404);
        expect((await admin.get('/api/eventos/no-es-uuid/ganadores')).status).toBe(400);
    });
});
