# Objetivo
Renombrar **"rifa" a "sorteo"** en todo el backend: endpoints, campos JSON, mensajes, nombres en el código y estados. Lo que hoy se llama "sorteo" en el sentido de la pantalla que se proyecta pasa a llamarse **tómbola**. No se cambia ningún comportamiento.

# Contexto
- Leé `docs/project-context.md`, que ya usa los nombres nuevos (dominio "Sorteos" y funcionalidades 12 a 17), y `docs/prompts/equipo-fullstack.md`.
- Es la fase 5 de la feature 4, que ahora se llama "Sorteos". Las fases 1 a 4 están en `dev` y **todavía no están en producción**: no hace falta compatibilidad con los nombres viejos.
- **Decisiones del usuario (2026-12-12):**
  - Cambia todo: textos, URLs, endpoints y código.
  - La pantalla proyectada se llama **Tómbola**.
  - "Repetir sorteo" pasa a **Volver a sortear el bloque**.
- **No cambian:**
  - las tablas y el módulo en inglés (`raffles`, `raffle_prizes`, `raffle_blocks`, `raffle_slots`, `raffle_winners`, `src/modules/raffles/`);
  - las rutas que no dicen "rifa": `/api/premios/...`, `/api/bloques/...` (con `sortear` y `anular`), `/api/lugares/...` y `/api/eventos/:eventoId/ganadores`.

# Tareas
1. **Endpoints.** Todo `/api/rifas/:rifaId...` pasa a `/api/sorteos/:sorteoId...`:
   - `GET` y `POST /api/eventos/:eventoId/rifas` → `/api/eventos/:eventoId/sorteos`.
   - `GET`, `PATCH` y `DELETE /api/rifas/:rifaId` → `/api/sorteos/:sorteoId`, y lo mismo para `/estado`, `/premios`, `/premios/orden`, `/bloques`, `/bloques/dividir`, `/bloques/orden`, `/resultados` y `/resultados.csv`.
   - `GET /api/rifas/:rifaId/sorteo`, que sirve la pantalla proyectada, → **`GET /api/sorteos/:sorteoId/tombola`**.
   - Las rutas viejas desaparecen: responden el `404` de siempre.
2. **JSON.** Toda clave con "rifa" pasa a "sorteo":
   - `rifa` → `sorteo`, `rifas` → `sorteos` y `rifaId` → `sorteoId`, incluidos el `sorteo: { id, nombre }` de `/ganadores` y el encabezado de `/resultados`.
   - Revisá también los nombres de las propiedades de `data` de cada respuesta.
3. **Estados.** `borrador` / `abierta` / `cerrada` pasan a `borrador` / **`abierto`** / **`cerrado`**:
   - en la API y en los validadores;
   - en la base, con la migración **`0012`**: `ALTER TYPE raffle_status RENAME VALUE 'abierta' TO 'abierto'` y lo mismo para `cerrada`. Generala con `drizzle-kit` o escribila a mano, cuidando que el journal y el snapshot queden coherentes.
   - Aplicala a `album_dev`. La rifa existente de "CENA 2027" tiene que seguir ahí, con su estado convertido.
4. **Mensajes al usuario** (los `title` y `message` de `ApiResponse` y `ApiError`, y los de validación). "Rifa" pasa a "sorteo", **con la concordancia**:
   - `Sorteo creado`
   - `El sorteo no está abierto`
   - `El sorteo está cerrado`
   - `No se puede eliminar un sorteo con ganadores.`
   - `Sorteos del evento`
   - En Core, `El evento ya tiene participantes, fotos o sorteos.`
   - etc.
   
   Donde "sorteo" ya nombraba la pantalla, usá "tómbola". Donde nombraba la acción sobre un bloque ("el bloque ya se sorteó"), dejalo como está.
5. **CSV:** el nombre de respaldo del archivo pasa de `rifa` a `sorteo`. Las columnas no cambian.
6. **Código:**
   - identificadores, tipos, esquemas, funciones, comentarios y nombres de archivos de prueba en español con "rifa" → "sorteo": `crearRifa` → `crearSorteo`, `DetalleRifaData` → `DetalleSorteoData`, `rifaParamsSchema` → `sorteoParamsSchema`, `tests/rifas*.test.ts` → `tests/sorteos*.test.ts`, etc.;
   - lo que hoy dice "sorteo" en el sentido de la pantalla pasa a "tombola": `datosDeSorteo` → `datosDeTombola`, `sorteoDataSchema` → `tombolaDataSchema`, etc.;
   - el verbo y la acción quedan igual: `sortearBloque`, `sortear` y `anular`.
   
   `grep -rniE "rifa" src tests` tiene que quedar vacío, salvo la migración `0009_rifas.sql` y su snapshot, que son historia y **no se tocan**.
7. **Contrato.** En `docs/api/contratos.md`, reescribí las secciones de la feature 4 con los nombres nuevos y sumá una nota al principio de esas secciones: "Hasta el 2026-12-12 se llamaba Rifas". Mandá `CONTRATO sorteos` a frontend **antes de implementar**, con la tabla completa de lo viejo → lo nuevo: rutas, claves, estados y mensajes que cambian.
8. **Pruebas:** las existentes adaptadas, más una que confirme que `/api/rifas/...` responde `404` y una de la migración (el estado `abierto` / `cerrado` se lee y se guarda).

# Restricciones
- **No cambia ningún comportamiento:** mismas validaciones, transacciones, bloqueos y códigos HTTP. Es solo un renombre.
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Rifas, ahora Sorteos, solo importa de `core/index.ts`.
- Sin dependencias nuevas. No toques `compose.deploy.yaml` ni los workflows. No toques `docs/`, salvo `docs/api/contratos.md`. El líder ya actualizó `project-context`, `roadmap`, `frontend-arquitectura` y el README.
- **No hagas commits ni push. No corras e2e. No borres datos de `album_dev`:** la migración solo renombra los valores.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
