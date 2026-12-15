import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/client.js';
import { photos } from '../src/modules/photos/schema.js';
import type { RankingFotosData } from '../src/modules/photos/validators.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** Ranking de los que más fotos subieron (feature 5, fase 5). Las fotos se insertan directo: no hace falta subir imágenes. */

const app = createApp();
const kit = createSorteoKit(app, 'r');
const { admin, newEvent, addPersona } = kit;
const eventIds: string[] = [];

afterAll(async () => {
    if (eventIds.length > 0) await db.delete(photos).where(inArray(photos.eventId, eventIds));
    await kit.cleanup();
});

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
/** Inserta una foto del participante; `min` es el minuto (desde T0) en que se subió. */
async function foto(eventId: string, participantId: string, min: number, oculta = false): Promise<void> {
    const id = randomUUID();
    await db.insert(photos).values({
        id,
        eventId,
        eventParticipantId: participantId,
        uploadId: randomUUID(),
        width: 10,
        height: 10,
        imagePath: `zz/${id}.jpg`,
        thumbPath: `zz/${id}-t.jpg`,
        sizeBytes: 1,
        createdAt: new Date(T0 + min * 60_000),
        hiddenAt: oculta ? new Date(T0 + min * 60_000) : null
    });
}
async function evento() {
    const id = await newEvent();
    eventIds.push(id);
    return id;
}
const ranking = async (eventId: string) => {
    const res = await admin.get(`/api/eventos/${eventId}/fotos/ranking`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return bodyOf<RankingFotosData>(res).data.ranking;
};

describe('GET /api/eventos/:eventoId/fotos/ranking', () => {
    it('ordena por fotos visibles; las ocultas no suman pero se informan', async () => {
        const e = await evento();
        const [a, b, c] = [await addPersona(e), await addPersona(e), await addPersona(e)];
        await foto(e, a.id, 1);
        for (const m of [2, 3, 4]) await foto(e, b.id, m);
        await foto(e, b.id, 5, true);
        for (const m of [6, 7]) await foto(e, c.id, m);
        const r = await ranking(e);
        expect(r.map((x) => [x.posicion, x.participante.id, x.visibles, x.ocultas])).toEqual([
            [1, b.id, 3, 1],
            [2, c.id, 2, 0],
            [3, a.id, 1, 0]
        ]);
        expect(r[0]?.participante).toEqual({ id: b.id, nombre: b.persona.name, boleto: b.boleto });
    });

    it('quien tiene solo fotos ocultas no entra, y las eliminadas no cuentan', async () => {
        const e = await evento();
        const [a, b, c] = [await addPersona(e), await addPersona(e), await addPersona(e)];
        await foto(e, a.id, 1, true);
        await foto(e, b.id, 2);
        await foto(e, c.id, 3);
        await foto(e, c.id, 4);
        let r = await ranking(e);
        expect(r.map((x) => x.participante.id)).toEqual([c.id, b.id]);
        const [one] = await db.select().from(photos).where(inArray(photos.eventParticipantId, [c.id])).limit(1);
        await db.delete(photos).where(inArray(photos.id, [one?.id ?? '']));
        r = await ranking(e);
        // c quedó con 1 visible y llegó después que b: b primero.
        expect(r.map((x) => [x.participante.id, x.visibles])).toEqual([[b.id, 1], [c.id, 1]]);
    });

    it('desempata por la última foto visible más vieja', async () => {
        const e = await evento();
        const [a, b, c] = [await addPersona(e), await addPersona(e), await addPersona(e)];
        // Los tres con 2 visibles; la última visible: c a los 5 min, a a los 10, b a los 20.
        await foto(e, b.id, 1);
        await foto(e, b.id, 20);
        await foto(e, a.id, 2);
        await foto(e, a.id, 10);
        await foto(e, c.id, 3);
        await foto(e, c.id, 5);
        // Una foto oculta posterior no cambia el desempate.
        await foto(e, c.id, 50, true);
        const r = await ranking(e);
        expect(r.map((x) => x.participante.id)).toEqual([c.id, a.id, b.id]);
        expect(r.map((x) => x.posicion)).toEqual([1, 2, 3]);
    });

    it('devuelve solo los 10 primeros', async () => {
        const e = await evento();
        for (let i = 0; i < 12; i += 1) {
            const p = await addPersona(e);
            for (let n = 0; n <= i; n += 1) await foto(e, p.id, i * 100 + n);
        }
        const r = await ranking(e);
        expect(r).toHaveLength(10);
        expect(r.map((x) => x.visibles)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    });

    it('un evento sin fotos da [] y no mezcla eventos', async () => {
        const e1 = await evento();
        const e2 = await evento();
        const p = await addPersona(e1);
        await foto(e1, p.id, 1);
        expect(await ranking(e2)).toEqual([]);
        expect(await ranking(e1)).toHaveLength(1);
    });

    it('404 si el evento no existe, 400 con un id inválido y 401 sin cookie', async () => {
        const missing = await admin.get(`/api/eventos/${randomUUID()}/fotos/ranking`);
        expect(missing.status).toBe(404);
        const bad = await admin.get('/api/eventos/no-es-uuid/fotos/ranking');
        expect(bad.status).toBe(400);
        expect(bodyOf<{ path: string }[]>(bad).data[0]?.path).toBe('eventoId');
        expect((await request(app).get(`/api/eventos/${randomUUID()}/fotos/ranking`)).status).toBe(401);
    });
});
