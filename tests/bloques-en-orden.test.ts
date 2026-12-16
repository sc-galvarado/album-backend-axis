import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** Los bloques se sortean en orden (feature 6, fase 3). */

const app = createApp();
const kit = createSorteoKit(app, 'o');
const { admin, newEvent, addPersonas, newSorteo, sortear, sortearOk, detalle, tombola } = kit;

afterAll(kit.cleanup);

const TURNO_TITLE = 'Todavía no es su turno';

/** Un sorteo abierto con `bloques` bloques de un premio cada uno y gente de sobra. */
async function setup(bloques: number) {
    const eventId = await newEvent();
    await addPersonas(eventId, bloques + 4);
    const s = await newSorteo(eventId, [['Premio', bloques]], 1);
    const ids = s.detalle.bloques.map((b) => b.id);
    expect(ids).toHaveLength(bloques);
    return { eventId, s, ids };
}

const siguienteDe = async (sorteoId: string) => (await tombola(sorteoId)).bloques.findIndex((b) => b.siguiente) + 1;

describe('bloques en orden', () => {
    it('sortear el 2 sin haber sorteado el 1 da 409, y el 1 funciona', async () => {
        const { s, ids } = await setup(3);
        const res = await sortear(ids[1] ?? '');
        expect(res.status).toBe(409);
        expect(bodyOf(res)).toMatchObject({ title: TURNO_TITLE, message: 'Primero sorteá el Bloque 1.', data: null });
        expect((await sortear(ids[2] ?? '')).status).toBe(409);
        expect(await siguienteDe(s.sorteo.id)).toBe(1);
        await sortearOk(ids[0] ?? '');
        expect(await siguienteDe(s.sorteo.id)).toBe(2);
        const third = await sortear(ids[2] ?? '');
        expect(bodyOf(third)).toMatchObject({ title: TURNO_TITLE, message: 'Primero sorteá el Bloque 2.' });
        await sortearOk(ids[1] ?? '');
        await sortearOk(ids[2] ?? '');
    });

    it('un bloque 1 a 1 a medias sigue en turno hasta su última tirada', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 8);
        const s = await newSorteo(eventId, [['Premio', 4]], 2);
        const [a, b] = s.detalle.bloques.map((x) => x.id);
        expect((await admin.put(`/api/bloques/${a}/modo`, { modo: 'uno-a-uno' })).status).toBe(200);
        await sortearOk(a ?? '');
        expect((await sortear(b ?? '')).status).toBe(409);
        expect(await siguienteDe(s.sorteo.id)).toBe(1);
        await sortearOk(a ?? '');
        await sortearOk(b ?? '');
    });

    it('un bloque pendiente vacío se saltea', async () => {
        const { s, ids } = await setup(2);
        const empty = await admin.post(`/api/sorteos/${s.sorteo.id}/bloques`);
        expect(empty.status, JSON.stringify(empty.body)).toBe(200);
        // Con el vacío al principio: el que tiene premios está en turno.
        const all = (await detalle(s.sorteo.id)).bloques.map((x) => x.id);
        const emptyId = all.find((id) => !ids.includes(id)) ?? '';
        const order = await admin.put(`/api/sorteos/${s.sorteo.id}/bloques/orden`, { bloqueIds: [emptyId, ...ids] });
        expect(order.status, JSON.stringify(order.body)).toBe(200);
        expect(await siguienteDe(s.sorteo.id)).toBe(2);
        await sortearOk(ids[0] ?? '');
        expect((await sortear(emptyId)).status).toBe(409);
        await sortearOk(ids[1] ?? '');
    });

    it('después de reordenar, el turno sigue el orden nuevo', async () => {
        const { s, ids } = await setup(3);
        const order = await admin.put(`/api/sorteos/${s.sorteo.id}/bloques/orden`, {
            bloqueIds: [ids[2], ids[0], ids[1]]
        });
        expect(order.status, JSON.stringify(order.body)).toBe(200);
        expect((await sortear(ids[0] ?? '')).status).toBe(409);
        expect(await siguienteDe(s.sorteo.id)).toBe(1);
        expect(bodyOf<{ ganadores: unknown[] }>(await sortear(ids[2] ?? '')).data.ganadores).toHaveLength(1);
        await sortearOk(ids[0] ?? '');
        await sortearOk(ids[1] ?? '');
    });

    it('dos sorteos en paralelo, del bloque en turno y del siguiente: solo sale el del turno', async () => {
        // El bloque 1 es 1 a 1 con 2 lugares: tras una tirada sigue en turno, así que el 2 nunca puede salir en medio.
        for (let round = 0; round < 3; round += 1) {
            const eventId = await newEvent();
            await addPersonas(eventId, 6);
            const s = await newSorteo(eventId, [['Premio', 4]], 2);
            const [a, b] = s.detalle.bloques.map((x) => x.id);
            expect((await admin.put(`/api/bloques/${a}/modo`, { modo: 'uno-a-uno' })).status).toBe(200);
            const [turno, siguiente] = await Promise.all([sortear(a ?? ''), sortear(b ?? '')]);
            expect(turno.status).toBe(200);
            expect(siguiente.status).toBe(409);
            expect(bodyOf(siguiente).title).toBe(TURNO_TITLE);
            expect((await detalle(s.sorteo.id)).bloques[1]?.estado).toBe('pendiente');
        }
    });
});
