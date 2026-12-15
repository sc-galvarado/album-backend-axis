import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DetalleSorteoData, SorteoData } from '../src/modules/raffles/validators.js';
import { bodyOf } from './helpers.js';
import { createSorteoKit } from './sorteo-kit.js';

/** Importar los premios desde un Excel (feature 5, fase 5). */

const app = createApp();
const kit = createSorteoKit(app, 'i');
const { admin, newEvent, newSorteo, detalle } = kit;

afterAll(kit.cleanup);

type Fila = { fila: number; cantidad?: string | number | null; descripcion?: string | number | null };
type Hoja = { nombre: string; filas: Fila[] };
const importar = (sorteoId: string, hojas: Hoja[], archivo = 'premios.xlsx') =>
    admin.post(`/api/sorteos/${sorteoId}/premios/importar`, { archivo, hojas });

async function sorteoVacio(): Promise<{ eventId: string; id: string }> {
    const eventId = await newEvent();
    const res = await admin.post(`/api/eventos/${eventId}/sorteos`, { nombre: 'Sorteo importado' });
    expect(res.status).toBe(201);
    return { eventId, id: bodyOf<SorteoData>(res).data.sorteo.id };
}

type Errores = { errores: { hoja: string; fila: number; campo: string; mensaje: string }[]; totalErrores: number };

describe('importar premios', () => {
    it('tres hojas son tres bloques en orden, con el inventario sumado y sin lugares sin asignar', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [
            { nombre: 'Bloque 1', filas: [{ fila: 2, cantidad: 2, descripcion: 'Termo' }, { fila: 3, cantidad: '3', descripcion: 'Vale de compras' }] },
            { nombre: 'Bloque 2', filas: [{ fila: 2, cantidad: 1, descripcion: 'Bicicleta' }, { fila: 3, cantidad: 4, descripcion: 'Termo' }] },
            { nombre: 'Bloque 3', filas: [{ fila: 2, cantidad: 5, descripcion: 'Vale de compras' }] }
        ]);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        expect(bodyOf(res).title).toBe('Premios importados');
        expect(bodyOf(res).message).toBe('Importamos 15 premios en 3 bloques.');
        expect(res.body).not.toHaveProperty('warnings');
        const d = bodyOf<DetalleSorteoData>(res).data;
        expect(d.premios.map((p) => [p.nombre, p.cantidad, p.orden, p.fotoUrl])).toEqual([
            ['Termo', 6, 1, null],
            ['Vale de compras', 8, 2, null],
            ['Bicicleta', 1, 3, null]
        ]);
        expect(d.premios.every((p) => p.libres === 0 && p.enBloques === p.cantidad)).toBe(true);
        expect(d.bloques.map((b) => [b.numero, b.estado, b.modo, b.lugares.length])).toEqual([
            [1, 'pendiente', 'completo', 5],
            [2, 'pendiente', 'completo', 5],
            [3, 'pendiente', 'completo', 5]
        ]);
        const termo = d.premios[0]?.id;
        const vale = d.premios[1]?.id;
        const bici = d.premios[2]?.id;
        const ids = (i: number) => d.bloques[i]?.lugares.map((l) => l.premioId);
        expect(ids(0)).toEqual([termo, termo, vale, vale, vale]);
        expect(ids(1)).toEqual([termo, termo, termo, termo, bici]);
        expect(ids(2)).toEqual([vale, vale, vale, vale, vale]);
        expect(d.sinAsignar).toHaveLength(0);
        expect(d.resumen).toMatchObject({ premios: 3, lugares: 15, bloques: 3, sinAsignar: 0 });
        expect((await detalle(id)).sorteo.estado).toBe('borrador');
    });

    it('la misma descripción con otra mayúscula, tilde o espacios es el mismo premio (queda el primer nombre)', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [
            {
                nombre: 'Hoja única',
                filas: [
                    { fila: 2, cantidad: 1, descripcion: '  Cámara   Digital ' },
                    { fila: 3, cantidad: 2, descripcion: 'CAMARA DIGITAL' },
                    { fila: 4, cantidad: 1, descripcion: 'camara digital' },
                    { fila: 5, cantidad: 1, descripcion: 'Cámara de fotos' }
                ]
            },
            { nombre: 'Otra', filas: [{ fila: 2, cantidad: 3, descripcion: 'cámara digital' }] }
        ]);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        const d = bodyOf<DetalleSorteoData>(res).data;
        expect(d.premios.map((p) => [p.nombre, p.cantidad])).toEqual([['Cámara   Digital', 7], ['Cámara de fotos', 1]]);
        // La misma descripción dos veces en la hoja se suma en ese bloque.
        expect(d.bloques.map((b) => b.lugares.length)).toEqual([5, 3]);
    });

    it('ignora las filas vacías y saltea una hoja sin filas con un aviso', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [
            { nombre: 'Vacía', filas: [{ fila: 2, cantidad: null, descripcion: '' }, { fila: 3, cantidad: '  ', descripcion: null }, { fila: 4 }] },
            { nombre: 'Con premios', filas: [{ fila: 2, cantidad: 2, descripcion: 'Vale' }, { fila: 3, cantidad: null, descripcion: null }] },
            { nombre: 'Otra vacía', filas: [{ fila: 2 }] }
        ]);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        expect(bodyOf(res).message).toBe('Importamos 2 premios en 1 bloques.');
        expect(bodyOf(res).warnings).toEqual([
            'La hoja "Vacía" no tiene premios y se salteó.',
            'La hoja "Otra vacía" no tiene premios y se salteó.'
        ]);
        expect(bodyOf<DetalleSorteoData>(res).data.bloques).toHaveLength(1);
    });

    it('una hoja con filas [] se saltea con el aviso', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [
            { nombre: 'Premios', filas: [{ fila: 2, cantidad: 1, descripcion: 'Termo' }] },
            { nombre: 'Notas', filas: [] }
        ]);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        expect(bodyOf(res).warnings).toEqual(['La hoja "Notas" no tiene premios y se salteó.']);
        expect(bodyOf<DetalleSorteoData>(res).data.bloques).toHaveLength(1);
        const none = await importar((await sorteoVacio()).id, [{ nombre: 'Notas', filas: [] }]);
        expect(none.status).toBe(400);
        expect(bodyOf(none).message).toBe('El archivo no tiene premios.');
    });

    it('sin ninguna hoja con filas es 400 El archivo no tiene premios', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [{ nombre: 'Vacía', filas: [{ fila: 2 }] }]);
        expect(res.status).toBe(400);
        expect(bodyOf(res)).toMatchObject({ title: 'Revisá el archivo', message: 'El archivo no tiene premios.' });
        expect((await detalle(id)).premios).toHaveLength(0);
    });

    it('una fila inválida en la tercera hoja da 400 con la ubicación y no crea nada', async () => {
        const { id } = await sorteoVacio();
        const ok = (n: number): Fila[] => [{ fila: 2, cantidad: n, descripcion: 'Vale' }];
        const res = await importar(id, [
            { nombre: 'Uno', filas: ok(1) },
            { nombre: 'Dos', filas: ok(2) },
            {
                nombre: 'Tres',
                filas: [
                    { fila: 9, cantidad: 'x', descripcion: 'Termo' },
                    { fila: 2, cantidad: 3.5, descripcion: 'Termo' },
                    { fila: 5, cantidad: 2, descripcion: 'T' },
                    { fila: 6, cantidad: 501, descripcion: 'Vale' },
                    { fila: 7, cantidad: 0, descripcion: 'Vale' },
                    { fila: 8, cantidad: 2, descripcion: null },
                    { fila: 10, cantidad: null, descripcion: 'Solo nombre' },
                    { fila: 11, cantidad: 1, descripcion: 'a'.repeat(121) }
                ]
            }
        ]);
        expect(res.status).toBe(400);
        expect(bodyOf(res).title).toBe('Revisá el archivo');
        const data = bodyOf<Errores>(res).data;
        expect(data.totalErrores).toBe(8);
        expect(data.errores.map((e) => [e.hoja, e.fila, e.campo])).toEqual([
            ['Tres', 2, 'cantidad'],
            ['Tres', 5, 'descripcion'],
            ['Tres', 6, 'cantidad'],
            ['Tres', 7, 'cantidad'],
            ['Tres', 8, 'descripcion'],
            ['Tres', 9, 'cantidad'],
            ['Tres', 10, 'cantidad'],
            ['Tres', 11, 'descripcion']
        ]);
        expect(data.errores[0]?.mensaje).toBe('La cantidad tiene que ser un número entero entre 1 y 500.');
        expect(data.errores[1]?.mensaje).toBe('Escribí el nombre del premio (2 a 120 caracteres).');
        const d = await detalle(id);
        expect(d.premios).toHaveLength(0);
        expect(d.bloques).toHaveLength(0);
    });

    it('lista hasta 100 errores y cuenta el total', async () => {
        const { id } = await sorteoVacio();
        const filas = Array.from({ length: 150 }, (_, i): Fila => ({ fila: i + 2, cantidad: 'no', descripcion: 'Vale' }));
        const res = await importar(id, [{ nombre: 'Mala', filas }]);
        expect(res.status).toBe(400);
        const data = bodyOf<Errores>(res).data;
        expect(data.errores).toHaveLength(100);
        expect(data.totalErrores).toBe(150);
        expect(data.errores[0]?.fila).toBe(2);
    });

    it('un sorteo con premios y un sorteo cerrado dan 409', async () => {
        const eventId = await newEvent();
        const s = await newSorteo(eventId, [['Premio A', 2]], 2);
        const full = await importar(s.sorteo.id, [{ nombre: 'H', filas: [{ fila: 2, cantidad: 1, descripcion: 'Vale' }] }]);
        expect(full.status).toBe(409);
        expect(bodyOf(full)).toMatchObject({
            title: 'El sorteo ya tiene premios',
            message: 'La importación es para cargar los premios de un sorteo vacío.'
        });
        expect((await detalle(s.sorteo.id)).premios).toHaveLength(1);

        const { id } = await sorteoVacio();
        expect((await admin.put(`/api/sorteos/${id}/estado`, { estado: 'cerrado' })).status).toBe(200);
        const closed = await importar(id, [{ nombre: 'H', filas: [{ fila: 2, cantidad: 1, descripcion: 'Vale' }] }]);
        expect(closed.status).toBe(409);
        expect(bodyOf(closed).title).toBe('El sorteo está cerrado');
    });

    it('pide la cookie, valida el body y da 404 con un sorteo que no existe', async () => {
        const body = { archivo: 'a.xlsx', hojas: [{ nombre: 'H', filas: [{ fila: 2, cantidad: 1, descripcion: 'Vale' }] }] };
        expect((await request(app).post(`/api/sorteos/${randomUUID()}/premios/importar`).send(body)).status).toBe(401);
        expect((await admin.post(`/api/sorteos/${randomUUID()}/premios/importar`, body)).status).toBe(404);
        const { id } = await sorteoVacio();
        const url = `/api/sorteos/${id}/premios/importar`;
        const paths = async (payload: object): Promise<string[]> => {
            const res = await admin.post(url, payload);
            expect(res.status, JSON.stringify(payload)).toBe(400);
            return bodyOf<{ path: string }[]>(res).data.map((e) => e.path);
        };
        expect(await paths({})).toEqual(expect.arrayContaining(['archivo', 'hojas']));
        expect(await paths({ ...body, archivo: '' })).toEqual(['archivo']);
        expect(await paths({ ...body, archivo: 'a'.repeat(256) })).toEqual(['archivo']);
        expect(await paths({ ...body, hojas: [] })).toEqual(['hojas']);
        expect(await paths({ ...body, hojas: [{ nombre: '', filas: body.hojas[0]?.filas }] })).toEqual(['hojas.0.nombre']);
        expect(await paths({ ...body, hojas: [{ nombre: 'H', filas: [{ fila: 0, cantidad: 1, descripcion: 'x' }] }] })).toEqual(['hojas.0.filas.0.fila']);
        expect(await paths({ ...body, hojas: [{ nombre: 'H', filas: [{ fila: 2, cantidad: true }] }] })).toEqual(
            expect.arrayContaining([expect.stringMatching(/^hojas\.0\.filas\.0\.cantidad/)])
        );
        const tooLong = Array.from({ length: 2001 }, (_, i) => ({ fila: i + 1 }));
        expect(await paths({ ...body, hojas: [{ nombre: 'H', filas: tooLong }] })).toEqual(['hojas.0.filas']);
        const many = Array.from({ length: 201 }, (_, i) => ({ nombre: `H${i}`, filas: body.hojas[0]?.filas }));
        expect(await paths({ ...body, hojas: many })).toEqual(['hojas']);
        const total = Array.from({ length: 11 }, (_, i) => ({ nombre: `H${i}`, filas: Array.from({ length: 2000 }, (_, j) => ({ fila: j + 1 })) }));
        expect(await paths({ ...body, hojas: total })).toEqual(['hojas']);
    });

    it('acepta un archivo grande (más de 1 MB) en esta ruta', async () => {
        const { id } = await sorteoVacio();
        const descripcion = 'Premio de nombre largo '.padEnd(110, 'x');
        const hojas = Array.from({ length: 8 }, (_, h): Hoja => ({
            nombre: `Hoja ${h + 1}`,
            filas: Array.from({ length: 1250 }, (_, i) => ({ fila: i + 2, cantidad: 1, descripcion }))
        }));
        expect(JSON.stringify(hojas).length).toBeGreaterThan(1024 * 1024);
        const res = await importar(id, hojas);
        expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(201);
        expect(bodyOf(res).message).toBe('Importamos 10000 premios en 8 bloques.');
    }, 60_000);

    it('con más de 10.000 lugares en total da 400 y no crea nada', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [
            { nombre: 'A', filas: Array.from({ length: 20 }, (_, i) => ({ fila: i + 2, cantidad: 500, descripcion: `Premio ${i}` })) },
            { nombre: 'B', filas: [{ fila: 2, cantidad: 1, descripcion: 'Uno más' }] }
        ]);
        expect(res.status).toBe(400);
        expect(bodyOf(res)).toMatchObject({
            title: 'Revisá el archivo',
            message: 'El archivo suma 10001 premios y el máximo es 10.000.'
        });
        const over = await importar(id, [
            { nombre: 'A', filas: Array.from({ length: 21 }, (_, i) => ({ fila: i + 2, cantidad: 500, descripcion: `Premio ${i}` })) }
        ]);
        expect(over.status).toBe(400);
        expect(bodyOf(over).message).toBe('El archivo suma 10500 premios y el máximo es 10.000.');
        const d = await detalle(id);
        expect(d.premios).toHaveLength(0);
        expect(d.bloques).toHaveLength(0);
    });

    it('después de importar, dividir en cascada y cambiar el modo funcionan', async () => {
        const { id } = await sorteoVacio();
        const res = await importar(id, [
            { nombre: 'Uno', filas: [{ fila: 2, cantidad: 7, descripcion: 'Termo' }] },
            { nombre: 'Dos', filas: [{ fila: 2, cantidad: 5, descripcion: 'Vale' }] }
        ]);
        expect(res.status).toBe(201);
        const d = bodyOf<DetalleSorteoData>(res).data;
        const first = d.bloques[0]?.id ?? '';
        const mode = await admin.put(`/api/bloques/${first}/modo`, { modo: 'cinco-a-cinco' });
        expect(mode.status).toBe(200);
        expect(bodyOf<DetalleSorteoData>(mode).data.bloques.map((b) => b.modo)).toEqual(['cinco-a-cinco', 'completo']);
        const split = await admin.post(`/api/sorteos/${id}/bloques/dividir`, {
            escalones: [{ tamano: 5, modo: 'cinco-a-cinco' }],
            sobrantes: 'uno-a-uno'
        });
        expect(split.status).toBe(200);
        expect(bodyOf<DetalleSorteoData>(split).data.bloques.map((b) => [b.lugares.length, b.modo])).toEqual([
            [5, 'cinco-a-cinco'],
            [5, 'cinco-a-cinco'],
            [2, 'uno-a-uno']
        ]);
    });
});
