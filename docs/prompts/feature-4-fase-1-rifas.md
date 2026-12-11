# Objetivo
Rifas en el backend, primera parte. El Admin crea las rifas de un evento, cambia su estado y arma el **inventario de premios** de cada una: nombre, cantidad, foto opcional y orden. Esta fase no incluye bloques ni sorteos.

# Contexto
- Leé `docs/project-context.md`: "Dominio > Rifas", "Funcionalidades > Rifas > 12 y 13", "Decisiones pendientes > Decididas para la feature 4" y "Arquitectura". Leé también `docs/prompts/equipo-fullstack.md`.
- Es la **fase 1 de 4** de la feature 4 "Rifas". El módulo `src/modules/raffles` existe vacío: `rafflesRouter` y `schema.ts` sin tablas.
- **Reglas del módulo:**
  - Rifas solo importa de `core/index.ts` y nunca lee tablas de Core. Lo que necesite del evento o de los participantes se lo pide a un servicio de Core exportado desde `core/index.ts`.
  - **Rifas y Fotos no dependen entre sí.**
- **Decisiones (2026-12-11):**
  - Una rifa es de un evento y tiene nombre, descripción opcional, fecha (por defecto, la del evento) y estado.
  - El estado es `borrador` (se arma y no se sortea), `abierta` (se puede sortear) o `cerrada` (ya no se sortea, solo hay resultados). Lo cambia el Admin, y una rifa cerrada se puede volver a abrir.
  - Cada unidad de un premio es un **lugar**, pero los lugares, los bloques y los ganadores llegan en las fases 2 y 3.

# Tareas
1. **Tablas** (migración `0009`, generada con `pnpm db:generate` y con el tag del journal en `0009_<nombre>`, aplicada a `album_dev`):
   - `raffles`:
     - `id` uuid, `event_id` (FK a `events`, `on delete restrict`), `name`, `description` (nullable), `raffle_date` (date), `status` (`borrador` | `abierta` | `cerrada`, default `borrador`), `created_at`, `updated_at`.
   - `raffle_prizes`:
     - `id` uuid, `raffle_id` (FK, `on delete cascade`), `name`, `quantity` (entero ≥ 1, con `check`), `position` (entero), `photo_path` (nullable), `created_at`.
     - Restricción única `(raffle_id, position)`.
   - Borrar un evento que tiene rifas da el `409` de Core. Si Core ya protege el borrado por fotos o participantes, sumá las rifas a esa regla, pidiéndoselas a Rifas. Si para eso hace falta que Core le pregunte a Rifas, resolvelo con una función que se registre al arrancar, para que Core no importe Rifas. Documentalo.
2. **Core expone** (desde `core/index.ts`) `countPresentNotExcluded(eventId)`, que cuenta los presentes no excluidos del evento. Es la base de los **elegibles**: en la fase 3 Rifas les va a restar los ganadores.
3. **Endpoints del Admin** (`requireAdmin`; los textos de error con el tono del resto de la API):
   - **`GET /api/eventos/:eventoId/rifas`:** las rifas del evento, de la más nueva a la más vieja, cada una con `{ id, nombre, descripcion, fecha, estado, premios, lugares }`. `premios` es la cantidad de premios distintos y `lugares` la suma de las cantidades. Un evento inexistente da `404`.
   - **`POST /api/eventos/:eventoId/rifas`:** body `{ nombre, descripcion?, fecha? }`; la fecha es `YYYY-MM-DD` y, si no viene, se usa la del evento. Responde `201` con la rifa.
   - **`GET /api/rifas/:rifaId`:** responde con:
     ```
     data: {
       rifa,
       evento: { id, nombre, fecha, slug },
       premios: Premio[],
       resumen: { premios, lugares, elegibles }
     }
     ```
     `Premio` es `{ id, nombre, cantidad, orden, fotoUrl }`, donde `fotoUrl` es `null` si el premio no tiene foto. Los premios van en orden.
   - **`PATCH /api/rifas/:rifaId`:** body `{ nombre?, descripcion?, fecha? }`.
   - **`PUT /api/rifas/:rifaId/estado`:** body `{ estado }`. Cualquier cambio entre los tres estados está permitido. Si el estado es el mismo, responde igual, sin error (idempotente).
   - **`DELETE /api/rifas/:rifaId`:** borra la rifa con sus premios y las fotos de sus premios en disco.
     - Desde la fase 3 se va a bloquear si la rifa tiene ganadores. Dejá el lugar preparado y documentalo.
   - **`POST /api/rifas/:rifaId/premios`:** body `{ nombre, cantidad }`, con `cantidad` entera entre 1 y 1000. El premio va al final del orden. Responde `201` con el premio.
   - **`PATCH /api/premios/:premioId`:** body `{ nombre?, cantidad? }`.
   - **`DELETE /api/premios/:premioId`:** borra el premio y su foto. Después hay que **recompactar el orden** de los demás premios (1..n, sin huecos).
   - **`PUT /api/rifas/:rifaId/premios/orden`:** body `{ premioIds: string[] }`, con **exactamente** los premios de la rifa. Si falta alguno, sobra o se repite, responde `400`. Se aplica en una transacción, sin chocar con la restricción única.
   - **Foto del premio:**
     - `PUT /api/premios/:premioId/foto`: multipart con el campo `foto`. Acepta JPEG, PNG o WebP de hasta 15 MB. La imagen se vuelve a codificar a JPEG **sin metadatos**, enderezada y con el lado mayor de 800 px. Reemplaza la anterior.
     - `DELETE /api/premios/:premioId/foto`.
     - `GET /api/premios/:premioId/foto`: con la cookie del Admin, porque la muestran el panel y la pantalla de sorteo. Responde con `Cache-Control: private, max-age=300` y `404` si el premio no tiene foto.
   - **Rifa `cerrada`:** el inventario y los datos de la rifa son de solo lectura. Crear, editar, borrar o reordenar premios, o tocar su foto, responde `409` `La rifa está cerrada` / `Volvé a abrirla para cambiar el inventario.`. Cambiar el estado sí está permitido.
4. **Procesar imágenes sin cruzar módulos:**
   - Si el código de `sharp` de Fotos sirve, movelo a `src/shared/images/` y que lo usen los dos módulos.
   - **El comportamiento de Fotos no cambia**, y sus pruebas siguen en verde.
   - Las fotos de los premios van en `UPLOADS_DIR/raffles/`.
5. **Contrato** en `docs/api/contratos.md`, sección "Feature 4, fase 1: rifas e inventario": cada endpoint con su esquema zod textual, ejemplos y errores. Publicalo **antes de implementar** y mandá `CONTRATO rifas` a frontend.
6. **Pruebas** (base de pruebas, `UPLOADS_DIR` temporal):
   - CRUD de rifas y de premios.
   - La fecha por defecto es la del evento.
   - `premios`, `lugares` y `elegibles`: presentes no excluidos; un invitado o un excluido no cuentan.
   - El reordenamiento: válido, con un id que falta, sobra o se repite, y dos reordenamientos seguidos.
   - El orden se recompacta al borrar un premio.
   - Los `409` de una rifa cerrada.
   - Las fotos:
     - la subida se vuelve a codificar sin EXIF y con el lado mayor de 800 px;
     - un tipo inválido da `415`;
     - el reemplazo y el borrado limpian el disco;
     - el `GET` da `401` sin cookie.
   - Borrar una rifa borra sus fotos.
   - Un evento con rifas no se puede borrar.
   - `401` sin cookie en todos los endpoints.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`, salvo la imagen. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Rifas solo importa de `core/index.ts`.
- **Sin dependencias nuevas:** `sharp` y `multer` ya están.
- No hagas bloques, lugares, sorteos ni ganadores (fases 2 a 4).
- No toques `compose.deploy.yaml` ni los workflows. No toques `docs/` salvo `docs/api/contratos.md` y el README.
- **No hagas commits ni push. No corras e2e.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
