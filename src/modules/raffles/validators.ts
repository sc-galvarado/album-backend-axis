import { z } from 'zod';

/* ------------------------------- Feature 4, fase 1: sorteos e inventario ------------------------------- */

export const RAFFLE_NAME_MESSAGE = 'Escribí el nombre del sorteo (3 a 120 caracteres).';
export const RAFFLE_DESCRIPTION_MESSAGE = 'La descripción admite hasta 500 caracteres.';
export const RAFFLE_DATE_MESSAGE = 'Elegí la fecha del sorteo.';
export const RAFFLE_STATE_MESSAGE = 'El estado tiene que ser borrador, abierto o cerrado.';
export const PRIZE_NAME_MESSAGE = 'Escribí el nombre del premio (2 a 120 caracteres).';
export const PRIZE_QUANTITY_MESSAGE = 'La cantidad tiene que ser un número entero entre 1 y 1000.';
export const PRIZE_ORDER_MESSAGE = 'Mandá exactamente los premios del sorteo, sin repetir ninguno.';
export const PRIZE_PHOTO_MESSAGE = 'Subí una foto JPEG, PNG o WebP en el campo foto.';
export const ESTADOS_SORTEO = ['borrador', 'abierto', 'cerrado'] as const;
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
export const eventoSorteosParamsSchema = z.object({ eventoId: z.uuid({ message: 'El id del evento no es válido.' }) });
export const sorteoParamsSchema = z.object({ sorteoId: z.uuid({ message: 'El id del sorteo no es válido.' }) });
export const premioParamsSchema = z.object({ premioId: z.uuid({ message: 'El id del premio no es válido.' }) });

/** Body de POST /api/eventos/:eventoId/sorteos (sin `fecha` se usa la del evento). */
export const crearSorteoBodySchema = z.object({
    nombre: nameSchema,
    descripcion: descriptionSchema.optional(),
    fecha: dateSchema.optional()
});
export type CrearSorteoBody = z.output<typeof crearSorteoBodySchema>;

/** Body de PATCH /api/sorteos/:sorteoId */
export const editarSorteoBodySchema = z.object({
    nombre: nameSchema.optional(),
    descripcion: descriptionSchema.optional(),
    fecha: dateSchema.optional()
});
export type EditarSorteoBody = z.output<typeof editarSorteoBodySchema>;

/** Body de PUT /api/sorteos/:sorteoId/estado */
export const estadoSorteoBodySchema = z.object({
    estado: z.enum(ESTADOS_SORTEO, { message: RAFFLE_STATE_MESSAGE })
});
export type EstadoSorteo = (typeof ESTADOS_SORTEO)[number];

/** Body de POST /api/sorteos/:sorteoId/premios */
export const crearPremioBodySchema = z.object({ nombre: prizeNameSchema, cantidad: quantitySchema });

/** Body de PATCH /api/premios/:premioId */
export const editarPremioBodySchema = z.object({
    nombre: prizeNameSchema.optional(),
    cantidad: quantitySchema.optional()
});

/** Body de PUT /api/sorteos/:sorteoId/premios/orden (exactamente los premios del sorteo; el orden lo da la posición). */
export const ordenPremiosBodySchema = z.object({
    premioIds: z.array(z.uuid({ message: PRIZE_ORDER_MESSAGE }), { message: PRIZE_ORDER_MESSAGE })
});

const PRIZE_ID_MESSAGE = 'El id del premio no es válido.';
const ADD_SLOTS_MESSAGE = 'Elegí de 1 a 100 premios distintos, con una cantidad de 1 a 500 cada uno.';

/** Params de las rutas de bloques y lugares. */
export const bloqueParamsSchema = z.object({ bloqueId: z.uuid({ message: 'El id del bloque no es válido.' }) });
export const lugarParamsSchema = z.object({ lugarId: z.uuid({ message: 'El id del lugar no es válido.' }) });

/** Cómo se sortea un bloque (feature 5, fase 5). En la base: `completo`, `uno_a_uno` y `cinco_a_cinco`. */
export const MODOS_BLOQUE = ['completo', 'uno-a-uno', 'cinco-a-cinco'] as const;
export type ModoBloque = (typeof MODOS_BLOQUE)[number];
export const BLOCK_MODE_MESSAGE = 'Elegí cómo se sortea el bloque.';
export const BLOCK_STEPS_MESSAGE = 'Armá de 1 a 5 escalones.';
const modoSchema = z.enum(MODOS_BLOQUE, { message: BLOCK_MODE_MESSAGE });

/** Body de POST /api/sorteos/:sorteoId/bloques/dividir: escalones en orden y el modo de los sobrantes. */
export const dividirBodySchema = z.object({
    escalones: z
        .array(
            z.object({
                tamano: z
                    .number({ message: BLOCK_SIZE_MESSAGE })
                    .int({ message: BLOCK_SIZE_MESSAGE })
                    .min(1, { message: BLOCK_SIZE_MESSAGE })
                    .max(100, { message: BLOCK_SIZE_MESSAGE }),
                modo: modoSchema
            }),
            { message: BLOCK_STEPS_MESSAGE }
        )
        .min(1, { message: BLOCK_STEPS_MESSAGE })
        .max(5, { message: BLOCK_STEPS_MESSAGE }),
    sobrantes: modoSchema
});
export type DividirBody = z.output<typeof dividirBodySchema>;

/** Body de PUT /api/sorteos/:sorteoId/bloques/orden (exactamente los bloques pendientes; van después de los sorteados). */
export const ordenBloquesBodySchema = z.object({
    bloqueIds: z.array(z.uuid({ message: BLOCK_ORDER_MESSAGE }), { message: BLOCK_ORDER_MESSAGE })
});

/** Body de PUT /api/lugares/:lugarId/bloque (`null` lo deja sin asignar). */
export const moverLugarBodySchema = z.object({
    bloqueId: z.uuid({ message: SLOT_BLOCK_MESSAGE }).nullable()
});

/** Body de POST /api/bloques/:bloqueId/lugares: varios premios, con cuántas unidades de cada uno (sin repetir premio). */
export const agregarLugaresBodySchema = z.object({
    premios: z
        .array(
            z.object({
                premioId: z.uuid({ message: PRIZE_ID_MESSAGE }),
                cantidad: z
                    .number({ message: ADD_SLOTS_MESSAGE })
                    .int({ message: ADD_SLOTS_MESSAGE })
                    .min(1, { message: ADD_SLOTS_MESSAGE })
                    .max(500, { message: ADD_SLOTS_MESSAGE })
            }),
            { message: ADD_SLOTS_MESSAGE }
        )
        .min(1, { message: ADD_SLOTS_MESSAGE })
        .max(100, { message: ADD_SLOTS_MESSAGE })
        .refine((items) => new Set(items.map((item) => item.premioId)).size === items.length, {
            message: ADD_SLOTS_MESSAGE
        })
});
export type AgregarLugaresBody = z.output<typeof agregarLugaresBodySchema>;

/** El sorteo en las respuestas del Admin (un solo serializador). */
export const sorteoSchema = z.object({
    id: z.uuid(),
    nombre: z.string(),
    descripcion: z.string().nullable(),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    estado: z.enum(ESTADOS_SORTEO),
    premios: z.number().int().min(0),
    lugares: z.number().int().min(0)
});
export type Sorteo = z.infer<typeof sorteoSchema>;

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
export const sorteosDataSchema = z.object({ sorteos: z.array(sorteoSchema) });
export const sorteoDataSchema = z.object({ sorteo: sorteoSchema });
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
    ganadores: z.array(ganadorSchema),
    modo: modoSchema
});
export type Bloque = z.infer<typeof bloqueSchema>;

/** `data` de GET /api/sorteos/:sorteoId y de todas las operaciones de bloques y lugares. */
export const detalleSorteoDataSchema = z.object({
    sorteo: sorteoSchema,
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
export type SorteosData = z.infer<typeof sorteosDataSchema>;
export type SorteoData = z.infer<typeof sorteoDataSchema>;
export type DetalleSorteoData = z.infer<typeof detalleSorteoDataSchema>;
export type PremioData = z.infer<typeof premioDataSchema>;
export type PremiosData = z.infer<typeof premiosDataSchema>;

/* ------------------------------- Feature 4, fase 3: sorteo ------------------------------- */

export const DRAW_NOT_OPEN_TITLE = 'El sorteo no está abierto';
export const DRAW_NOT_OPEN_MESSAGE = 'Abrilo para sortear.';

/** `data` de POST /api/bloques/:bloqueId/sortear */
export const sortearDataSchema = z.object({
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1), sorteadoEn: z.iso.datetime() }),
    ganadores: z.array(ganadorSchema),
    elegibles: z.number().int().min(0),
    /** Solo en un bloque 1 a 1 o 5 a 5: ¿con esta tirada se sorteó el último lugar? */
    terminado: z.boolean().optional(),
    /** Solo en un bloque 1 a 1 o 5 a 5: los lugares que quedan por sortear. */
    restantes: z.number().int().min(0).optional()
});
export type SortearData = z.infer<typeof sortearDataSchema>;

/** Los lugares de un bloque agrupados por premio, en el orden del inventario. */
export const premioDeBloqueSchema = z.object({
    premioId: z.uuid(),
    nombre: z.string(),
    fotoUrl: z.string().nullable(),
    cantidad: z.number().int().min(1)
});

/** El próximo lugar de un bloque 1 a 1 que no terminó (`numero` es el de la tirada, de 1 a `total`). */
export const siguientePremioSchema = z.object({
    lugarId: z.uuid(),
    premio: premioGanadorSchema,
    numero: z.number().int().min(1),
    total: z.number().int().min(1)
});

/** La tirada que sigue de un bloque 5 a 5 que no terminó: `numero` de 1 a `total`, `cantidad` de ganadores que saca. */
export const siguienteTiradaSchema = z.object({
    numero: z.number().int().min(1),
    total: z.number().int().min(1),
    cantidad: z.number().int().min(1).max(5)
});

export const bloqueTombolaSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    estado: z.enum(ESTADOS_BLOQUE),
    sorteadoEn: z.iso.datetime().nullable(),
    siguiente: z.boolean(),
    premios: z.array(premioDeBloqueSchema),
    ganadores: z.array(ganadorSchema),
    modo: modoSchema,
    siguientePremio: siguientePremioSchema.nullable(),
    siguienteTirada: siguienteTiradaSchema.nullable()
});

/** `data` de GET /api/sorteos/:sorteoId/tombola */
export const tombolaDataSchema = z.object({
    sorteo: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), estado: z.enum(ESTADOS_SORTEO) }),
    evento: z.object({ id: z.uuid(), nombre: z.string() }),
    elegibles: z.number().int().min(0),
    /** El boleto más alto asignado en el evento (0 si no hay participantes): define cuántos rodillos de dígitos dibujar. */
    boletoMaximo: z.number().int().min(0),
    premiosPorSortear: z.number().int().min(0),
    ganadoresTotal: z.number().int().min(0),
    bloques: z.array(bloqueTombolaSchema)
});
export type TombolaData = z.infer<typeof tombolaDataSchema>;

/* ------------------------------- Feature 4, fase 4: resultados y repetir sorteo ------------------------------- */

export const NOT_DRAWN_TITLE = 'El bloque no está sorteado';
export const NOT_DRAWN_MESSAGE = 'Solo se puede volver a sortear un bloque sorteado.';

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
    /** `null` en un bloque 1 a 1 a medias. */
    sorteadoEn: z.iso.datetime().nullable(),
    /** `false` solo en un bloque 1 a 1 a medias. */
    completo: z.boolean(),
    /** Los lugares del bloque, sorteados o no. */
    total: z.number().int().min(0),
    ganadores: z.array(ganadorResultadoSchema)
});

/** Lugares que todavía no se sortearon, agrupados por premio en el orden del inventario. */
export const premioSinSortearSchema = z.object({
    premioId: z.uuid(),
    nombre: z.string(),
    cantidad: z.number().int().min(1)
});

/** `data` de GET /api/sorteos/:sorteoId/resultados */
export const resultadosDataSchema = z.object({
    sorteo: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), estado: z.enum(ESTADOS_SORTEO) }),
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
    sorteo: z.object({ id: z.uuid(), nombre: z.string() }),
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1) }),
    sorteadoEn: z.iso.datetime()
});
export const ganadoresEventoDataSchema = z.object({
    ganadores: z.array(ganadorEventoSchema),
    total: z.number().int().min(0)
});
export type GanadoresEventoData = z.infer<typeof ganadoresEventoDataSchema>;

/* ------------------------------- Feature 5, fase 1: bloques 1 a 1 ------------------------------- */

export const BLOCK_STARTED_TITLE = 'El bloque ya empezó a sortearse';
export const BLOCK_STARTED_MESSAGE = 'El bloque ya empezó a sortearse.';

/** Body de PUT /api/bloques/:bloqueId/modo (feature 5, fase 5; reemplaza a `/uno-a-uno`). */
export const modoBodySchema = z.object({ modo: modoSchema });

/* ------------------------------- Feature 5, fase 5: importar premios ------------------------------- */

export const IMPORT_PRIZES_MESSAGE = 'Enviá las hojas del archivo con sus filas.';
export const IMPORT_MAX_SHEETS = 200;
export const IMPORT_MAX_ROWS_PER_SHEET = 2000;
export const IMPORT_MAX_ROWS = 20000;
/** Tope de lugares (la suma de todas las cantidades) de una importación. */
export const IMPORT_MAX_SLOTS = 10000;
export const IMPORT_QUANTITY_MESSAGE = 'La cantidad tiene que ser un número entero entre 1 y 500.';
export const IMPORT_QUANTITY_MAX = 500;

/** Una celda cruda del Excel: la validación de cada valor es del servicio (`campo`: `cantidad` o `descripcion`). */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();
const textoSchema = (max: number) => z.string({ message: IMPORT_PRIZES_MESSAGE }).trim().min(1, { message: IMPORT_PRIZES_MESSAGE }).max(max, { message: IMPORT_PRIZES_MESSAGE });

/** Body de POST /api/sorteos/:sorteoId/premios/importar (hasta 5 MB de JSON). */
export const importarPremiosBodySchema = z
    .object(
        {
            archivo: textoSchema(255),
            hojas: z
                .array(
                    z.object({
                        nombre: textoSchema(255),
                        filas: z
                            .array(
                                z.object({
                                    /** Número de fila en la hoja (el encabezado es la fila 1). */
                                    fila: z.number().int().min(1),
                                    cantidad: celdaSchema,
                                    descripcion: celdaSchema
                                }),
                                { message: IMPORT_PRIZES_MESSAGE }
                            )
                            .max(IMPORT_MAX_ROWS_PER_SHEET, { message: IMPORT_PRIZES_MESSAGE })
                    }),
                    { message: IMPORT_PRIZES_MESSAGE }
                )
                .min(1, { message: IMPORT_PRIZES_MESSAGE })
                .max(IMPORT_MAX_SHEETS, { message: IMPORT_PRIZES_MESSAGE })
        },
        { message: IMPORT_PRIZES_MESSAGE }
    )
    .refine((body) => body.hojas.reduce((sum, hoja) => sum + hoja.filas.length, 0) <= IMPORT_MAX_ROWS, {
        message: 'Podés importar hasta 20.000 filas por vez.',
        path: ['hojas']
    });
export type ImportarPremiosBody = z.output<typeof importarPremiosBodySchema>;

/** Una fila con problemas: `hoja` es el nombre de la hoja, `fila` el número de fila y `campo` es `cantidad` o `descripcion`. */
export const errorImportacionSchema = z.object({
    hoja: z.string(),
    fila: z.number().int().min(1),
    campo: z.enum(['cantidad', 'descripcion']),
    mensaje: z.string()
});
export type ErrorImportacion = z.infer<typeof errorImportacionSchema>;
