import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DetalleSorteoData, ModoBloque } from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** Dividir automáticamente en cascada (feature 5, fase 5). */

const app = createApp();
const kit = createSorteoKit(app, 'd');
const { admin, newEvent, addPersonas, newSorteo, sortearOk, detalle } = kit;

afterAll(kit.cleanup);

type Step = { tamano: number; modo: ModoBloque };
const dividir = (sorteoId: string, escalones: Step[], sobrantes: ModoBloque) =>
    admin.post(`/api/sorteos/${sorteoId}/bloques/dividir`, { escalones, sobrantes });
const shape = (d: DetalleSorteoData) => d.bloques.map((b) => [b.lugares.length, b.modo]);

/** Un sorteo con `lugares` lugares (en dos premios) y sin bloques útiles. */
async function sorteoCon(lugares: number) {
    const eventId = await newEvent();
    const first = Math.ceil(lugares / 2);
    const premios: [string, number][] = [['Premio A', first]];
    if (lugares - first > 0) premios.push(['Premio B', lugares - first]);
    const s = await newSorteo(eventId, premios, 100);
    return { eventId, s };
}

describe('dividir en cascada', () => {
    it('57 con [10 completo, 5 cinco-a-cinco] y sobrantes uno-a-uno: 10 x5, 5 y 2', async () => {
        const { s } = await sorteoCon(57);
        const res = await dividir(s.sorteo.id, [{ tamano: 10, modo: 'completo' }, { tamano: 5, modo: 'cinco-a-cinco' }], 'uno-a-uno');
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodyOf(res).title).toBe('Bloques armados');
        const d = bodyOf<DetalleSorteoData>(res).data;
        expect(shape(d)).toEqual([
            [10, 'completo'], [10, 'completo'], [10, 'completo'], [10, 'completo'], [10, 'completo'],
            [5, 'cinco-a-cinco'],
            [2, 'uno-a-uno']
        ]);
        expect(d.sinAsignar).toHaveLength(0);
        // Los lugares siguen el orden del inventario: A antes que B.
        const flat = d.bloques.flatMap((b) => b.lugares.map((l) => l.premioId));
        expect(flat.slice(0, 29).every((id) => id === s.premios[0]?.id)).toBe(true);
        expect(flat.slice(29).every((id) => id === s.premios[1]?.id)).toBe(true);
    });

    it('7 con [10 completo] y sobrantes completo: un bloque de 7', async () => {
        const { s } = await sorteoCon(7);
        const res = await dividir(s.sorteo.id, [{ tamano: 10, modo: 'completo' }], 'completo');
        expect(shape(bodyOf<DetalleSorteoData>(res).data)).toEqual([[7, 'completo']]);
    });

    it('6 con [3 uno-a-uno] y sobrantes completo: 3 y 3, sin bloque de sobrantes', async () => {
        const { s } = await sorteoCon(6);
        const res = await dividir(s.sorteo.id, [{ tamano: 3, modo: 'uno-a-uno' }], 'completo');
        expect(shape(bodyOf<DetalleSorteoData>(res).data)).toEqual([[3, 'uno-a-uno'], [3, 'uno-a-uno']]);
        // Vuelve a dividir sin duplicar.
        const again = await dividir(s.sorteo.id, [{ tamano: 2, modo: 'cinco-a-cinco' }], 'uno-a-uno');
        expect(shape(bodyOf<DetalleSorteoData>(again).data)).toEqual([[2, 'cinco-a-cinco'], [2, 'cinco-a-cinco'], [2, 'cinco-a-cinco']]);
    });

    it('con los escalones llenos antes de tiempo, el siguiente escalón toma el resto', async () => {
        const { s } = await sorteoCon(13);
        const res = await dividir(s.sorteo.id, [{ tamano: 6, modo: 'completo' }, { tamano: 4, modo: 'uno-a-uno' }], 'cinco-a-cinco');
        expect(shape(bodyOf<DetalleSorteoData>(res).data)).toEqual([[6, 'completo'], [6, 'completo'], [1, 'cinco-a-cinco']]);
    });

    it('un bloque con ganadores no se toca y los nuevos van después', async () => {
        const eventId = await newEvent();
        await addPersonas(eventId, 6);
        const s = await newSorteo(eventId, [['Premio A', 6], ['Premio B', 6]], 4);
        const [first, second] = s.detalle.bloques;
        if (first === undefined || second === undefined) throw new Error('Faltan bloques');
        await sortearOk(first.id);
        expect((await admin.put(`/api/bloques/${second.id}/modo`, { modo: 'uno-a-uno' })).status).toBe(200);
        const res = await dividir(s.sorteo.id, [{ tamano: 3, modo: 'cinco-a-cinco' }], 'uno-a-uno');
        expect(res.status).toBe(200);
        const d = bodyOf<DetalleSorteoData>(res).data;
        expect(d.bloques[0]).toMatchObject({ id: first.id, estado: 'sorteado', modo: 'completo' });
        expect(d.bloques[0]?.lugares).toHaveLength(4);
        expect(shape(d).slice(1)).toEqual([[3, 'cinco-a-cinco'], [3, 'cinco-a-cinco'], [2, 'uno-a-uno']]);
        expect(d.bloques.map((b) => b.numero)).toEqual([1, 2, 3, 4]);
        expect(d.bloques.some((b) => b.id === second.id)).toBe(false);
    });

    it('valida el body: el viejo { tamano } ya no se acepta', async () => {
        const { s } = await sorteoCon(4);
        const url = `/api/sorteos/${s.sorteo.id}/bloques/dividir`;
        const step = { tamano: 2, modo: 'completo' };
        const paths = async (body: object): Promise<string[]> => {
            const res = await admin.post(url, body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            return bodyOf<{ path: string }[]>(res).data.map((e) => e.path);
        };
        expect(await paths({ tamano: 2 })).toContain('escalones');
        expect(await paths({ escalones: [step] })).toEqual(['sobrantes']);
        expect(await paths({ escalones: [], sobrantes: 'completo' })).toEqual(['escalones']);
        expect(await paths({ escalones: Array.from({ length: 6 }, () => step), sobrantes: 'completo' })).toEqual(['escalones']);
        expect(await paths({ escalones: [{ ...step, modo: 'dos-a-dos' }], sobrantes: 'completo' })).toEqual(['escalones.0.modo']);
        expect(await paths({ escalones: [{ modo: 'completo' }], sobrantes: 'completo' })).toEqual(['escalones.0.tamano']);
        for (const tamano of [0, 101, 1.5, '2']) {
            expect(await paths({ escalones: [{ ...step, tamano }], sobrantes: 'completo' })).toEqual(['escalones.0.tamano']);
        }
        expect(await paths({ escalones: [step], sobrantes: 'x' })).toEqual(['sobrantes']);
        const msg = await admin.post(url, { escalones: [{ ...step, tamano: 0 }], sobrantes: 'completo' });
        expect(bodyOf<{ message: string }[]>(msg).data[0]?.message).toBe(
            'El tamaño del bloque tiene que ser un número entero entre 1 y 100.'
        );
        // Con 5 escalones sí.
        expect((await admin.post(url, { escalones: Array.from({ length: 5 }, () => step), sobrantes: 'completo' })).status).toBe(200);
        expect((await request(app).post(url).send({ escalones: [step], sobrantes: 'completo' })).status).toBe(401);
        expect((await admin.post(`/api/sorteos/${randomUUID()}/bloques/dividir`, { escalones: [step], sobrantes: 'completo' })).status).toBe(404);
    });

    it('409 sin premios y con el sorteo cerrado', async () => {
        const eventId = await newEvent();
        const created = await admin.post(`/api/eventos/${eventId}/sorteos`, { nombre: 'Sorteo vacío' });
        const id = bodyOf<{ sorteo: { id: string } }>(created).data.sorteo.id;
        const empty = await dividir(id, [{ tamano: 2, modo: 'completo' }], 'completo');
        expect(empty.status).toBe(409);
        expect(bodyOf(empty).title).toBe('No hay premios para repartir');

        const { s } = await sorteoCon(4);
        expect((await admin.put(`/api/sorteos/${s.sorteo.id}/estado`, { estado: 'cerrado' })).status).toBe(200);
        const closed = await dividir(s.sorteo.id, [{ tamano: 2, modo: 'completo' }], 'completo');
        expect(closed.status).toBe(409);
        expect(bodyOf(closed).title).toBe('El sorteo está cerrado');
        expect((await detalle(s.sorteo.id)).bloques).toHaveLength(1);
    });
});
