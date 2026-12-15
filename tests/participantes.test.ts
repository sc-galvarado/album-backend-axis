import { createHash, randomBytes, randomInt } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { Router, type Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, db } from '../src/db/client.js';
import { requireParticipant } from '../src/modules/core/index.js';
import { env } from '../src/config/env.js';
import { contacts, deviceSessions } from '../src/modules/core/schema.js';
import { identidadKey } from '../src/modules/core/identidad.js';
import {
    identidadSchema,
    participanteMeDataSchema,
    registroDataSchema,
    type ParticipanteMeData,
    type RegistroData
} from '../src/modules/core/validators.js';
import { ApiResponse } from '../src/shared/http/api-response.js';
import { send } from '../src/shared/http/send.js';
import { bodyOf } from './helpers.js';

/**
 * Registro del invitado (fase 4). Es el único archivo de pruebas que toca `contacts` y `device_sessions`.
 * Cada prueba usa identidades nuevas (al azar) y al final se borran todos los contactos que se crearon.
 */

/** Ruta protegida por `requireParticipant` que existe solo en esta prueba. */
const protectedRouter = Router();
protectedRouter.get('/__test/participante', requireParticipant, (req, res) => {
    send(res, new ApiResponse({ statusCode: 200, title: 'Ok', message: 'Pasó.', data: req.participante ?? null }));
});

/** Una app nueva por prueba: cada una tiene su propio contador de registros. */
function newApp(): Express {
    return createApp({ extraRouters: [protectedRouter] });
}

/** Identidades usadas en este archivo (con guiones), para limpiarlas al final. */
const usedIdentidades = new Set<string>();

/** 13 dígitos al azar, sin guiones. Empieza en 9 para no parecerse a una identidad real de desarrollo. */
function newDigits(): string {
    let digits = '9';
    for (let i = 0; i < 12; i += 1) digits += String(randomInt(10));
    usedIdentidades.add(digits);
    usedIdentidades.add(withDashes(digits));
    return digits;
}

function withDashes(digits: string): string {
    return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
}

/** Una persona que ya está en el sistema (la carga el Admin): devuelve su identidad sin guiones. */
async function crearPersona(name = 'Persona Zz'): Promise<string> {
    const digits = newDigits();
    await db.insert(contacts).values({ name, identidad: digits, origin: 'manual' });
    return digits;
}

async function registrar(app: Express, body: unknown): Promise<Response> {
    return request(app)
        .post('/api/participantes/registro')
        .send(body as object);
}

async function me(app: Express, token?: string): Promise<Response> {
    const req = request(app).get('/api/participantes/me');
    return token === undefined ? req : req.set('X-Device-Token', token);
}

function registroData(res: Response): RegistroData {
    return registroDataSchema.parse(bodyOf(res).data);
}

async function findContact(identidad: string) {
    return db.select().from(contacts).where(eq(contacts.identidadKey, identidadKey(identidad)));
}

const notRegistered = {
    statusCode: 401,
    title: 'Registro no encontrado',
    message: 'Registrate para continuar.',
    success: false,
    data: null
};

afterAll(async () => {
    // Las sesiones se borran en cascada con el contacto.
    await db.delete(contacts).where(inArray(contacts.identidad, [...usedIdentidades]));
    await closeDb();
});

describe('identidadSchema', () => {
    it('guarda lo escrito, sin espacios en los extremos y en mayúsculas', () => {
        expect(identidadSchema.parse('0801199704643')).toBe('0801199704643');
        expect(identidadSchema.parse('0801-1997-04643')).toBe('0801-1997-04643');
        expect(identidadSchema.parse(' 01-2507-2005-00044 ')).toBe('01-2507-2005-00044');
        expect(identidadSchema.parse('ab-123x')).toBe('AB-123X');
        expect(identidadSchema.parse('A'.repeat(30))).toBe('A'.repeat(30));
    });

    it.each([
        '0801-1997-0464.',
        '0801 1997 04643',
        'ñandú-1',
        'AB_123',
        'A'.repeat(31),
        '---',
        '   ',
        ''
    ])('rechaza %j', (value) => {
        expect(identidadSchema.safeParse(value).success).toBe(false);
    });

    it('la clave ignora guiones, espacios y mayúsculas', () => {
        expect(identidadKey('0801-1997-04643')).toBe(identidadKey('0801199704643'));
        expect(identidadKey('ab-12 3')).toBe('AB123');
    });
});

describe('POST /api/participantes/registro', () => {
    it('persona existente: 200, abre una sesión, conserva el nombre y solo guarda el hash del token', async () => {
        const digits = await crearPersona('María López');
        const before = await findContact(digits);
        const res = await registrar(newApp(), { identidad: digits });

        expect(res.status).toBe(200);
        expect(bodyOf(res)).toMatchObject({
            statusCode: 200,
            title: 'Registro listo',
            message: 'Te registraste correctamente.',
            success: true
        });
        const data = registroData(res);
        expect(data.participante).toEqual({ id: before[0]?.id, name: 'María López', identidad: digits });
        expect(data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

        const sessions = await db
            .select()
            .from(deviceSessions)
            .where(eq(deviceSessions.contactId, data.participante.id));
        expect(sessions).toHaveLength(1);
        expect(sessions[0]?.tokenHash).toBe(createHash('sha256').update(data.token).digest('hex'));
        expect(sessions[0]?.tokenHash).not.toBe(data.token);
        expect(await findContact(digits)).toHaveLength(1);
    });

    it('la misma persona escrita sin guiones, con guiones, en minúsculas o con espacios: mismo contacto', async () => {
        const app = newApp();
        const digits = await crearPersona('Ana');
        const responses = [
            await registrar(app, { identidad: digits }),
            await registrar(app, { identidad: withDashes(digits) }),
            await registrar(app, { identidad: ` ${withDashes(digits)} ` })
        ];
        expect(responses.map((res) => res.status)).toEqual([200, 200, 200]);
        const ids = responses.map((res) => registroData(res).participante.id);
        expect(new Set(ids).size).toBe(1);
        expect(registroData(responses[1] as Response).participante.identidad).toBe(digits);
        expect(await findContact(digits)).toHaveLength(1);
    });

    it('una identidad con otro formato (01-2507-2005-NNNNN) se reconoce sin guiones y en minúsculas', async () => {
        const app = newApp();
        const dashed = `01-2507-2005-${String(randomInt(10000, 99999))}`;
        usedIdentidades.add(dashed);
        usedIdentidades.add(dashed.replaceAll('-', ''));
        await db.insert(contacts).values({ name: 'Otro Documento', identidad: dashed, origin: 'manual' });
        const first = await registrar(app, { identidad: dashed });
        expect(first.status).toBe(200);
        expect(registroData(first).participante.identidad).toBe(dashed);
        const again = await registrar(app, { identidad: ` ${dashed.replaceAll('-', '').toLowerCase()} ` });
        expect(again.status).toBe(200);
        expect(registroData(again).participante).toEqual(registroData(first).participante);
    });

    it('un name en el body se ignora: no es un error y no cambia el nombre guardado', async () => {
        const app = newApp();
        const digits = await crearPersona('Nombre Original');
        const res = await registrar(app, { name: 'Otro Nombre', identidad: digits });
        expect(res.status).toBe(200);
        expect(registroData(res).participante.name).toBe('Nombre Original');
        expect((await findContact(digits))[0]?.name).toBe('Nombre Original');
        // Hasta un name inválido se ignora.
        expect((await registrar(app, { name: 'M', identidad: digits })).status).toBe(200);
    });

    it('dos teléfonos con la misma identidad: dos tokens y los dos sirven', async () => {
        const app = newApp();
        const digits = await crearPersona('Doble');
        const first = registroData(await registrar(app, { identidad: digits }));
        const second = registroData(await registrar(app, { identidad: digits }));
        expect(second.participante).toEqual(first.participante);
        expect(second.token).not.toBe(first.token);
        for (const token of [first.token, second.token]) {
            const meRes = await me(app, token);
            expect(meRes.status).toBe(200);
            expect(participanteMeDataSchema.parse(bodyOf(meRes).data).participante).toEqual(first.participante);
        }
    });

    it('registros en paralelo de la misma persona: todos 200 y un solo contacto', async () => {
        const app = newApp();
        const digits = await crearPersona('Paralelo');
        const responses = await Promise.all(
            Array.from({ length: 5 }, (_, i) => registrar(app, { identidad: i % 2 === 0 ? digits : withDashes(digits) }))
        );
        expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
        const rows = await findContact(digits);
        expect(rows).toHaveLength(1);
        expect(new Set(responses.map((res) => registroData(res).participante.id))).toEqual(new Set([rows[0]?.id]));
        const sessions = await db
            .select()
            .from(deviceSessions)
            .where(eq(deviceSessions.contactId, rows[0]?.id ?? ''));
        expect(sessions).toHaveLength(5);
    });

    it('identidad que no existe: 404 y no se crea ningún contacto ni sesión', async () => {
        const digits = newDigits();
        const res = await registrar(newApp(), { identidad: digits });
        expect(res.status).toBe(404);
        expect(bodyOf(res)).toEqual({
            statusCode: 404,
            title: 'Identidad no encontrada',
            message: 'No encontramos tu identidad. Pedile al organizador que te agregue.',
            success: false,
            data: null
        });
        expect(await findContact(digits)).toHaveLength(0);
    });

    describe('400 de validación', () => {
        it.each([
            ['más de 30 caracteres', '1'.repeat(31)],
            ['símbolos', '0801-1997-0464.'],
            ['espacios en el medio', '0801 1997 04643'],
            ['solo guiones', '---'],
            ['vacía', ''],
            ['no es texto', 801199704643]
        ])('identidad inválida (%s): path identidad', async (_label, identidad) => {
            const res = await registrar(newApp(), { identidad });
            expect(res.status).toBe(400);
            expect(bodyOf(res)).toEqual({
                statusCode: 400,
                title: 'Datos inválidos',
                message: 'Revisa los campos marcados.',
                success: false,
                data: [{ path: 'identidad', message: 'Escribí una identidad válida.' }]
            });
        });

        it('sin identidad (aunque venga el nombre): 400', async () => {
            const res = await registrar(newApp(), { name: 'María López' });
            expect(res.status).toBe(400);
            expect(bodyOf<{ path: string }[]>(res).data[0]?.path).toBe('identidad');
        });

        it('sin body: path ""', async () => {
            const res = await request(newApp()).post('/api/participantes/registro');
            expect(res.status).toBe(400);
            expect(bodyOf(res).data).toEqual([{ path: '', message: 'Enviá tu identidad.' }]);
        });
    });

    it(`el registro ${env.REGISTRO_MAX_POR_MINUTO + 1}.º del minuto responde 429 (cuentan todos los intentos, también los 404)`, async () => {
        const app = newApp();
        // Mitad exitosos, mitad inexistentes o inválidos: todos cuentan.
        for (let i = 0; i < env.REGISTRO_MAX_POR_MINUTO; i += 1) {
            const body = i % 3 === 0 ? { identidad: await crearPersona() } : i % 3 === 1 ? { identidad: newDigits() } : { identidad: 'x y' };
            const res = await registrar(app, body);
            expect(res.status).toBe(i % 3 === 0 ? 200 : i % 3 === 1 ? 404 : 400);
        }

        const digits = await crearPersona();
        const res = await registrar(app, { identidad: digits });
        expect(res.status).toBe(429);
        expect(bodyOf(res)).toEqual({
            statusCode: 429,
            title: 'Demasiados intentos',
            message: 'Esperá un minuto y volvé a probar.',
            success: false,
            data: null
        });
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);

        // Otra app (contador nuevo) no está limitada.
        expect((await registrar(newApp(), { identidad: digits })).status).toBe(200);
    });
});

describe('GET /api/participantes/me', () => {
    it('con token válido: 200 con el participante y actualiza last_seen_at', async () => {
        const app = newApp();
        const { participante, token } = registroData(await registrar(app, { identidad: await crearPersona('Me') }));
        const old = new Date('2020-01-01T00:00:00.000Z');
        await db.update(deviceSessions).set({ lastSeenAt: old }).where(eq(deviceSessions.contactId, participante.id));

        const res = await me(app, token);
        expect(res.status).toBe(200);
        expect(bodyOf<ParticipanteMeData>(res)).toEqual({
            statusCode: 200,
            title: 'Registro activo',
            message: 'Este teléfono está registrado.',
            success: true,
            data: { participante }
        });

        const [session] = await db.select().from(deviceSessions).where(eq(deviceSessions.contactId, participante.id));
        expect(session?.lastSeenAt.getTime()).toBeGreaterThan(old.getTime());
    });

    it('sin header: 401', async () => {
        const res = await me(newApp());
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it.each([
        ['inventado con forma de token', randomBytes(32).toString('base64url')],
        ['inventado cualquiera', 'inventado'],
        ['vacío', '']
    ])('con token %s: 401', async (_label, token) => {
        const res = await me(newApp(), token);
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it('con el contacto borrado: 401 (sus sesiones se borran en cascada)', async () => {
        const app = newApp();
        const { participante, token } = registroData(await registrar(app, { identidad: await crearPersona('Borrado') }));
        expect((await me(app, token)).status).toBe(200);

        await db.delete(contacts).where(eq(contacts.id, participante.id));
        expect(
            await db.select().from(deviceSessions).where(eq(deviceSessions.contactId, participante.id))
        ).toHaveLength(0);

        const res = await me(app, token);
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });
});

describe('requireParticipant', () => {
    it('sin token: 401 sin llegar al handler', async () => {
        const res = await request(newApp()).get('/api/__test/participante');
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it('con token inventado: 401', async () => {
        const res = await request(newApp())
            .get('/api/__test/participante')
            .set('X-Device-Token', randomBytes(32).toString('base64url'));
        expect(res.status).toBe(401);
        expect(bodyOf(res)).toEqual(notRegistered);
    });

    it('con token: 200 y deja req.participante', async () => {
        const app = newApp();
        const { participante, token } = registroData(
            await registrar(app, { identidad: await crearPersona('Protegido') })
        );

        const res = await request(app).get('/api/__test/participante').set('X-Device-Token', token);
        expect(res.status).toBe(200);
        expect(bodyOf(res).data).toEqual(participante);
    });
});
