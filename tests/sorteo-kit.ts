import { randomInt, randomUUID } from 'node:crypto';
import { inArray, like } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { closeDb, db } from '../src/db/client.js';
import { contacts, eventParticipants, events } from '../src/modules/core/schema.js';
import { SESSION_COOKIE_NAME, createSessionToken } from '../src/modules/core/session.js';
import type { EventoData, ParticipanteEvento, ParticipanteEventoData } from '../src/modules/core/validators.js';
import { raffles } from '../src/modules/raffles/schema.js';
import type {
    DetalleSorteoData,
    Premio,
    PremioData,
    Sorteo,
    SorteoData,
    SortearData,
    TombolaData
} from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';

/** Utilidades de las pruebas del sorteo (feature 4, fase 3): crean eventos, gente, sorteos y bloques por la API. */
export function createSorteoKit(app: Express, label: string) {
    const RUN = randomUUID().slice(0, 8).replace(/[0-9]/g, 'q');
    const SLUG_PREFIX = `zz${label}-${RUN}`;
    const usedIdentidades = new Set<string>();
    const adminCookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: randomUUID(), username: 'admin' }).token}`;
    const admin = {
        get: (url: string) => request(app).get(url).set('Cookie', adminCookie),
        post: (url: string, body: object = {}) => request(app).post(url).set('Cookie', adminCookie).send(body),
        put: (url: string, body: object) => request(app).put(url).set('Cookie', adminCookie).send(body),
        del: (url: string) => request(app).delete(url).set('Cookie', adminCookie)
    };

    let counter = 0;
    async function newEvent(): Promise<string> {
        counter += 1;
        const res = await admin.post('/api/eventos', {
            name: `Zz Sorteo ${RUN} ${counter}`,
            eventDate: '2027-03-10',
            slug: `${SLUG_PREFIX}-${counter}`
        });
        expect(res.status).toBe(201);
        return bodyOf<EventoData>(res).data.evento.id;
    }

    /** Agrega una persona al evento; con `presente` la marca presente. */
    async function addPersona(eventId: string, presente = true): Promise<ParticipanteEvento> {
        let digits = '9';
        for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
        usedIdentidades.add(`${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`);
        usedIdentidades.add(digits);
        const res = await admin.post(`/api/eventos/${eventId}/participantes`, {
            name: `Zz Persona ${randomUUID().slice(0, 6)}`,
            identidad: digits
        });
        expect(res.status).toBe(201);
        const persona = bodyOf<ParticipanteEventoData>(res).data.participante;
        if (presente) {
            const mark = await admin.put(`/api/eventos/${eventId}/participantes/${persona.id}/asistencia`, {
                presente: true
            });
            expect(mark.status).toBe(200);
        }
        return persona;
    }

    async function addPersonas(eventId: string, count: number): Promise<ParticipanteEvento[]> {
        const result: ParticipanteEvento[] = [];
        for (let i = 0; i < count; i += 1) result.push(await addPersona(eventId));
        return result;
    }

    /** Un sorteo `abierto` con los premios dados, divididos en bloques de `tamano`. */
    async function newSorteo(
        eventId: string,
        premios: [string, number][],
        tamano: number,
        estado: 'borrador' | 'abierto' | 'cerrado' = 'abierto'
    ): Promise<{ sorteo: Sorteo; premios: Premio[]; detalle: DetalleSorteoData }> {
        const res = await admin.post(`/api/eventos/${eventId}/sorteos`, { nombre: 'Sorteo de sorteo' });
        expect(res.status).toBe(201);
        const sorteo = bodyOf<SorteoData>(res).data.sorteo;
        const created: Premio[] = [];
        for (const [nombre, cantidad] of premios) {
            const p = await admin.post(`/api/sorteos/${sorteo.id}/premios`, { nombre, cantidad });
            expect(p.status).toBe(201);
            created.push(bodyOf<PremioData>(p).data.premio);
        }
        const split = await admin.post(`/api/sorteos/${sorteo.id}/bloques/dividir`, {
            escalones: [{ tamano, modo: 'completo' }],
            sobrantes: 'completo'
        });
        expect(split.status).toBe(200);
        if (estado !== 'borrador') expect((await admin.put(`/api/sorteos/${sorteo.id}/estado`, { estado })).status).toBe(200);
        return { sorteo, premios: created, detalle: bodyOf<DetalleSorteoData>(split).data };
    }

    const sortear = (bloqueId: string) => admin.post(`/api/bloques/${bloqueId}/sortear`);
    const sortearOk = async (bloqueId: string): Promise<SortearData> => {
        const res = await sortear(bloqueId);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return bodyOf<SortearData>(res).data;
    };
    const detalle = async (sorteoId: string): Promise<DetalleSorteoData> => {
        const res = await admin.get(`/api/sorteos/${sorteoId}`);
        expect(res.status).toBe(200);
        return bodyOf<DetalleSorteoData>(res).data;
    };
    const tombola = async (sorteoId: string): Promise<TombolaData> => {
        const res = await admin.get(`/api/sorteos/${sorteoId}/tombola`);
        expect(res.status).toBe(200);
        return bodyOf<TombolaData>(res).data;
    };

    async function cleanup(): Promise<void> {
        const mine = await db
            .select({ id: events.id })
            .from(events)
            .where(like(events.slug, `${SLUG_PREFIX}-%`));
        const ids = mine.map((row) => row.id);
        if (ids.length > 0) {
            await db.delete(raffles).where(inArray(raffles.eventId, ids));
            await db.delete(eventParticipants).where(inArray(eventParticipants.eventId, ids));
            await db.delete(events).where(inArray(events.id, ids));
        }
        if (usedIdentidades.size > 0) await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
        await closeDb();
    }

    return { admin, newEvent, addPersona, addPersonas, newSorteo, sortear, sortearOk, detalle, tombola, cleanup };
}
