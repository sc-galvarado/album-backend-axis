import { z } from 'zod';

/* ------------------------------- Feature 4, fase 1: rifas e inventario ------------------------------- */

export const RAFFLE_NAME_MESSAGE = 'Escribí el nombre de la rifa (3 a 120 caracteres).';
export const RAFFLE_DESCRIPTION_MESSAGE = 'La descripción admite hasta 500 caracteres.';
export const RAFFLE_DATE_MESSAGE = 'Elegí la fecha de la rifa.';
export const RAFFLE_STATE_MESSAGE = 'El estado tiene que ser borrador, abierta o cerrada.';
export const PRIZE_NAME_MESSAGE = 'Escribí el nombre del premio (2 a 120 caracteres).';
export const PRIZE_QUANTITY_MESSAGE = 'La cantidad tiene que ser un número entero entre 1 y 1000.';
export const PRIZE_ORDER_MESSAGE = 'Mandá exactamente los premios de la rifa, sin repetir ninguno.';
export const PRIZE_PHOTO_MESSAGE = 'Subí una foto JPEG, PNG o WebP en el campo foto.';
export const ESTADOS_RIFA = ['borrador', 'abierta', 'cerrada'] as const;
export const ESTADOS_BLOQUE = ['pendiente', 'sorteado'] as const;
export const BLOCK_SIZE_MESSAGE = 'El tamaño del bloque tiene que ser un número entero entre 1 y 100.';
export const BLOCK_ORDER_MESSAGE = 'Mandá exactamente los bloques pendientes, sin repetir ninguno.';
export const SLOT_BLOCK_MESSAGE = 'Mandá el id del bloque o null para dejar el lugar sin asignar.';
export const PRIZE_QUANTITY_MAX = 1000;
export const MAX_PRIZE_PHOTO_BYTES = 15 * 1024 * 1024;
export const PRIZE_PHOTO_SIDE = 800;

const nameSchema = z
    .string({ message: RAFFLE_NAME_MESSAGE })
    .trim()
    .min(3, { message: RAFFLE_NAME_MESSAGE })
    .max(120, { message: RAFFLE_NAME_MESSAGE });

/** Descripción opcional: recortada; vacía se guarda como `null`. */
const descriptionSchema = z
    .string({ message: RAFFLE_DESCRIPTION_MESSAGE })
    .trim()
    .max(500, { message: RAFFLE_DESCRIPTION_MESSAGE })
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** `YYYY-MM-DD` y que sea una fecha real del calendario. */
const dateSchema = z
    .string({ message: RAFFLE_DATE_MESSAGE })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: RAFFLE_DATE_MESSAGE })
    .refine(
        (value) => {
            const [y, m, d] = value.split('-').map(Number) as [number, number, number];
            const date = new Date(Date.UTC(y, m - 1, d));
            return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
        },
        { message: RAFFLE_DATE_MESSAGE }
    );

const prizeNameSchema = z
    .string({ message: PRIZE_NAME_MESSAGE })
    .trim()
    .min(2, { message: PRIZE_NAME_MESSAGE })
    .max(120, { message: PRIZE_NAME_MESSAGE });

const quantitySchema = z
    .number({ message: PRIZE_QUANTITY_MESSAGE })
    .int({ message: PRIZE_QUANTITY_MESSAGE })
    .min(1, { message: PRIZE_QUANTITY_MESSAGE })
    .max(PRIZE_QUANTITY_MAX, { message: PRIZE_QUANTITY_MESSAGE });

/** Params de las rutas. */
export const eventoRifasParamsSchema = z.object({ eventoId: z.uuid({ message: 'El id del evento no es válido.' }) });
export const rifaParamsSchema = z.object({ rifaId: z.uuid({ message: 'El id de la rifa no es válido.' }) });
export const premioParamsSchema = z.object({ premioId: z.uuid({ message: 'El id del premio no es válido.' }) });

/** Body de POST /api/eventos/:eventoId/rifas (sin `fecha` se usa la del evento). */
export const crearRifaBodySchema = z.object({
    nombre: nameSchema,
    descripcion: descriptionSchema.optional(),
    fecha: dateSchema.optional()
});
export type CrearRifaBody = z.output<typeof crearRifaBodySchema>;

/** Body de PATCH /api/rifas/:rifaId */
export const editarRifaBodySchema = z.object({
    nombre: nameSchema.optional(),
    descripcion: descriptionSchema.optional(),
    fecha: dateSchema.optional()
});
export type EditarRifaBody = z.output<typeof editarRifaBodySchema>;

/** Body de PUT /api/rifas/:rifaId/estado */
export const estadoRifaBodySchema = z.object({
    estado: z.enum(ESTADOS_RIFA, { message: RAFFLE_STATE_MESSAGE })
});
export type EstadoRifa = (typeof ESTADOS_RIFA)[number];

/** Body de POST /api/rifas/:rifaId/premios */
export const crearPremioBodySchema = z.object({ nombre: prizeNameSchema, cantidad: quantitySchema });

/** Body de PATCH /api/premios/:premioId */
export const editarPremioBodySchema = z.object({
    nombre: prizeNameSchema.optional(),
    cantidad: quantitySchema.optional()
});

/** Body de PUT /api/rifas/:rifaId/premios/orden (exactamente los premios de la rifa; el orden lo da la posición). */
export const ordenPremiosBodySchema = z.object({
    premioIds: z.array(z.uuid({ message: PRIZE_ORDER_MESSAGE }), { message: PRIZE_ORDER_MESSAGE })
});

/** Params de las rutas de bloques y lugares. */
export const bloqueParamsSchema = z.object({ bloqueId: z.uuid({ message: 'El id del bloque no es válido.' }) });
export const lugarParamsSchema = z.object({ lugarId: z.uuid({ message: 'El id del lugar no es válido.' }) });

/** Body de POST /api/rifas/:rifaId/bloques/dividir */
export const dividirBodySchema = z.object({
    tamano: z
        .number({ message: BLOCK_SIZE_MESSAGE })
        .int({ message: BLOCK_SIZE_MESSAGE })
        .min(1, { message: BLOCK_SIZE_MESSAGE })
        .max(100, { message: BLOCK_SIZE_MESSAGE })
});

/** Body de PUT /api/rifas/:rifaId/bloques/orden (exactamente los bloques pendientes; van después de los sorteados). */
export const ordenBloquesBodySchema = z.object({
    bloqueIds: z.array(z.uuid({ message: BLOCK_ORDER_MESSAGE }), { message: BLOCK_ORDER_MESSAGE })
});

/** Body de PUT /api/lugares/:lugarId/bloque (`null` lo deja sin asignar). */
export const moverLugarBodySchema = z.object({
    bloqueId: z.uuid({ message: SLOT_BLOCK_MESSAGE }).nullable()
});

/** La rifa en las respuestas del Admin (un solo serializador). */
export const rifaSchema = z.object({
    id: z.uuid(),
    nombre: z.string(),
    descripcion: z.string().nullable(),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    estado: z.enum(ESTADOS_RIFA),
    premios: z.number().int().min(0),
    lugares: z.number().int().min(0)
});
export type Rifa = z.infer<typeof rifaSchema>;

/** `enBloques` y `libres` suman `cantidad`: los lugares del premio que están en un bloque y los que no. */
export const premioSchema = z.object({
    id: z.uuid(),
    nombre: z.string(),
    cantidad: z.number().int().min(1),
    orden: z.number().int().min(1),
    fotoUrl: z.string().nullable(),
    enBloques: z.number().int().min(0),
    libres: z.number().int().min(0)
});
export type Premio = z.infer<typeof premioSchema>;

/** `data` de cada respuesta. */
export const rifasDataSchema = z.object({ rifas: z.array(rifaSchema) });
export const rifaDataSchema = z.object({ rifa: rifaSchema });
/** Un lugar: una unidad de un premio. Dentro de un bloque no tiene orden (los premios se reparten al azar). */
export const lugarSchema = z.object({ id: z.uuid(), premioId: z.uuid() });
export type Lugar = z.infer<typeof lugarSchema>;

/** El premio de un ganador. */
export const premioGanadorSchema = z.object({ id: z.uuid(), nombre: z.string(), fotoUrl: z.string().nullable() });

/** Un ganador, en el orden de salida (`orden` 1..N). */
export const ganadorSchema = z.object({
    orden: z.number().int().min(1),
    boleto: z.number().int().min(1),
    nombre: z.string(),
    premio: premioGanadorSchema
});
export type Ganador = z.infer<typeof ganadorSchema>;

/** `siguiente` es `true` solo en el primer bloque pendiente. Los lugares van agrupados por el orden del inventario. `ganadores` es `[]` si el bloque está pendiente. */
export const bloqueSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    estado: z.enum(ESTADOS_BLOQUE),
    sorteadoEn: z.iso.datetime().nullable(),
    lugares: z.array(lugarSchema),
    siguiente: z.boolean(),
    ganadores: z.array(ganadorSchema)
});
export type Bloque = z.infer<typeof bloqueSchema>;

/** `data` de GET /api/rifas/:rifaId y de todas las operaciones de bloques y lugares. */
export const detalleRifaDataSchema = z.object({
    rifa: rifaSchema,
    evento: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), slug: z.string() }),
    premios: z.array(premioSchema),
    bloques: z.array(bloqueSchema),
    sinAsignar: z.array(lugarSchema),
    resumen: z.object({
        premios: z.number().int().min(0),
        lugares: z.number().int().min(0),
        elegibles: z.number().int().min(0),
        bloques: z.number().int().min(0),
        sorteados: z.number().int().min(0),
        sinAsignar: z.number().int().min(0)
    })
});
export const premioDataSchema = z.object({ premio: premioSchema });
export const premiosDataSchema = z.object({ premios: z.array(premioSchema) });
export type RifasData = z.infer<typeof rifasDataSchema>;
export type RifaData = z.infer<typeof rifaDataSchema>;
export type DetalleRifaData = z.infer<typeof detalleRifaDataSchema>;
export type PremioData = z.infer<typeof premioDataSchema>;
export type PremiosData = z.infer<typeof premiosDataSchema>;

/* ------------------------------- Feature 4, fase 3: sorteo ------------------------------- */

export const DRAW_NOT_OPEN_TITLE = 'La rifa no está abierta';
export const DRAW_NOT_OPEN_MESSAGE = 'Abrila para sortear.';

/** `data` de POST /api/bloques/:bloqueId/sortear */
export const sortearDataSchema = z.object({
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1), sorteadoEn: z.iso.datetime() }),
    ganadores: z.array(ganadorSchema),
    elegibles: z.number().int().min(0)
});
export type SortearData = z.infer<typeof sortearDataSchema>;

/** Los lugares de un bloque agrupados por premio, en el orden del inventario. */
export const premioDeBloqueSchema = z.object({
    premioId: z.uuid(),
    nombre: z.string(),
    fotoUrl: z.string().nullable(),
    cantidad: z.number().int().min(1)
});

export const bloqueSorteoSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    estado: z.enum(ESTADOS_BLOQUE),
    sorteadoEn: z.iso.datetime().nullable(),
    siguiente: z.boolean(),
    premios: z.array(premioDeBloqueSchema),
    ganadores: z.array(ganadorSchema)
});

/** `data` de GET /api/rifas/:rifaId/sorteo */
export const sorteoDataSchema = z.object({
    rifa: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), estado: z.enum(ESTADOS_RIFA) }),
    evento: z.object({ id: z.uuid(), nombre: z.string() }),
    elegibles: z.number().int().min(0),
    premiosPorSortear: z.number().int().min(0),
    ganadoresTotal: z.number().int().min(0),
    bloques: z.array(bloqueSorteoSchema)
});
export type SorteoData = z.infer<typeof sorteoDataSchema>;

/* ------------------------------- Feature 4, fase 4: resultados y repetir sorteo ------------------------------- */

export const NOT_DRAWN_TITLE = 'El bloque no está sorteado';
export const NOT_DRAWN_MESSAGE = 'Solo se puede repetir el sorteo de un bloque sorteado.';

/** Params de las rutas del evento (ganadores) y de los resultados. */
export const eventoGanadoresParamsSchema = z.object({ eventoId: z.uuid({ message: 'El id del evento no es válido.' }) });

/** `data` de POST /api/bloques/:bloqueId/anular */
export const anularDataSchema = z.object({
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1) }),
    elegibles: z.number().int().min(0)
});
export type AnularData = z.infer<typeof anularDataSchema>;

/** Un ganador en los resultados: suma la identidad (sirve para entregar el premio). */
export const ganadorResultadoSchema = ganadorSchema.extend({ identidad: z.string() });
export type GanadorResultado = z.infer<typeof ganadorResultadoSchema>;

export const bloqueResultadoSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    sorteadoEn: z.iso.datetime(),
    ganadores: z.array(ganadorResultadoSchema)
});

/** Lugares que todavía no se sortearon, agrupados por premio en el orden del inventario. */
export const premioSinSortearSchema = z.object({
    premioId: z.uuid(),
    nombre: z.string(),
    cantidad: z.number().int().min(1)
});

/** `data` de GET /api/rifas/:rifaId/resultados */
export const resultadosDataSchema = z.object({
    rifa: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), estado: z.enum(ESTADOS_RIFA) }),
    evento: z.object({ id: z.uuid(), nombre: z.string() }),
    totales: z.object({
        premios: z.number().int().min(0),
        sorteados: z.number().int().min(0),
        sinSortear: z.number().int().min(0),
        ganadores: z.number().int().min(0)
    }),
    bloques: z.array(bloqueResultadoSchema),
    sinSortear: z.array(premioSinSortearSchema)
});
export type ResultadosData = z.infer<typeof resultadosDataSchema>;

/** `data` de GET /api/eventos/:eventoId/ganadores */
export const ganadorEventoSchema = z.object({
    eventParticipantId: z.uuid(),
    boleto: z.number().int().min(1),
    nombre: z.string(),
    premio: z.object({ id: z.uuid(), nombre: z.string() }),
    rifa: z.object({ id: z.uuid(), nombre: z.string() }),
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1) }),
    sorteadoEn: z.iso.datetime()
});
export const ganadoresEventoDataSchema = z.object({
    ganadores: z.array(ganadorEventoSchema),
    total: z.number().int().min(0)
});
export type GanadoresEventoData = z.infer<typeof ganadoresEventoDataSchema>;
