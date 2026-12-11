# Objetivo
Bloques de una rifa en el backend. Cada unidad de un premio pasa a ser un **lugar** propio. El Admin reparte los lugares en **bloques** de forma automática o a mano: los mueve de a uno, crea bloques, los borra y los reordena. Todo pensado para que en la fase 3 se sortee un bloque completo.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Rifas", "Funcionalidades > Rifas > 14", "Decididas para la feature 4") y `docs/prompts/equipo-fullstack.md`.
- Es la **fase 2 de 4** de la feature 4 "Rifas". En `dev` ya está la fase 1: `raffles` y `raffle_prizes` (migración `0009`), el CRUD de rifas y premios con orden y foto, `GET /api/rifas/:rifaId` con `resumen`, y el `409` de una rifa cerrada. Rifas solo importa de `core/index.ts`.
- **Decisión que simplifica (2026-12-11):** en el sorteo, los premios del bloque **se reparten al azar** entre los ganadores. Por eso el orden de los lugares **dentro** de un bloque no importa: un bloque es un conjunto de lugares, que se muestra agrupado por premio en el orden del inventario. Lo que sí importa es el **orden de los bloques**.
- **Estados de un bloque:** `pendiente` o `sorteado`. En esta fase no hay sorteos, pero dejá todas las reglas de "sorteado" implementadas y probadas, porque la fase 3 las usa. En la prueba, el bloque se marca como sorteado directo en la base.

# Tareas
1. **Tablas** (migración `0010`, aplicada a `album_dev`):
   - **`raffle_blocks`:** `id`, `raffle_id` (FK, borrado en cascada), `position` (único por rifa), `status` (`pendiente` | `sorteado`, por defecto `pendiente`), `drawn_at` (nullable) y `created_at`.
   - **`raffle_slots`** (un lugar por unidad): `id`, `raffle_id`, `prize_id` (FK, borrado en cascada) y `block_id` (FK nullable; `null` quiere decir "sin asignar").
   - La migración **crea los lugares de los premios que ya existen**: tantos como su `quantity`, todos sin asignar.
2. **Lugares sincronizados con la cantidad.** Desde ahora, `quantity` es igual a la cantidad de lugares del premio. Mantenelo así en la misma transacción:
   - **Crear un premio** crea sus lugares.
   - **Subir la cantidad** agrega lugares sin asignar.
   - **Bajar la cantidad** saca primero lugares **sin asignar**. Si no alcanzan, responde `409` `Hay lugares en bloques` / `Quitá <n> lugar(es) de "<premio>" de los bloques antes de bajar la cantidad.`.
   - **Borrar un premio** borra sus lugares, también los que están en bloques pendientes. Si tiene lugares en un bloque **sorteado**, responde `409` `El premio ya se sorteó`.
3. **La respuesta de `GET /api/rifas/:rifaId` se amplía**, sin romper lo que ya existe:
   - Cada `Premio` suma `enBloques` y `libres`.
   - `resumen` suma `bloques`, `sorteados` y `sinAsignar`.
   - Nuevo `bloques: Bloque[]`, en orden. Cada `Bloque` es `{ id, numero, estado, sorteadoEn, lugares: Lugar[], siguiente }`:
     - `numero` es la posición (1..n);
     - `siguiente` es `true` solo en el primer bloque pendiente.
   - Nuevo `sinAsignar: Lugar[]`.
   - `Lugar` es `{ id, premioId }`. En un bloque y en `sinAsignar`, los lugares van agrupados por el orden del inventario.
4. **Endpoints del Admin.** Cada uno corre en una transacción con la fila de la rifa bloqueada (`FOR UPDATE`, como en la fase 1) y **responde con el detalle completo de la rifa**, con la misma forma que el `GET`. Así el frontend reemplaza su caché de una vez.
   - **`POST /api/rifas/:rifaId/bloques/dividir`**, body `{ tamano }` (entero de 1 a 100):
     - Borra todos los bloques **pendientes**.
     - Toma todos los lugares que no están en un bloque sorteado y los ordena según el inventario (el `position` del premio y después el `id` del lugar).
     - Arma bloques nuevos de `tamano` lugares, **después** de los sorteados. El último puede quedar más chico.
     - Los bloques sorteados no se tocan.
     - Sin lugares para repartir, responde `409` `No hay premios para repartir`.
   - **`POST /api/rifas/:rifaId/bloques`:** crea un bloque vacío al final.
   - **`DELETE /api/bloques/:bloqueId`:** solo si el bloque está pendiente. Sus lugares vuelven a sin asignar y se recompactan las posiciones. Si está sorteado, responde `409` `El bloque ya se sorteó`.
   - **`PUT /api/rifas/:rifaId/bloques/orden`**, body `{ bloqueIds }`:
     - Tiene que traer **exactamente los bloques pendientes**. Si no, responde `400`.
     - Los pendientes se reordenan entre sí y siempre van **después de todos los sorteados**, que no se mueven.
   - **`PUT /api/lugares/:lugarId/bloque`**, body `{ bloqueId: string | null }`:
     - Mueve el lugar a ese bloque, o lo devuelve a sin asignar si viene `null`.
     - Responde `409` si el bloque de origen o el de destino está sorteado.
     - Responde `404` si el lugar o el bloque no existen, o si son de otra rifa.
   - **`DELETE /api/lugares/:lugarId`:** solo si el lugar está **sin asignar**.
     - Baja en 1 la cantidad del premio. Si era el último lugar, borra el premio, con su foto, y recompacta el orden del inventario.
     - Si el lugar está en un bloque, responde `409` `Sacalo del bloque primero`.
   - **Rifa `cerrada`:** todas estas operaciones responden el `409` de la fase 1.
5. **Contrato** en `docs/api/contratos.md`, en la sección "Feature 4, fase 2: bloques". Incluí las formas nuevas del detalle, cada endpoint con su esquema zod textual y ejemplos, y los cambios de las rutas de premios de la fase 1. Publicalo **antes de implementar** y mandá `CONTRATO bloques` a frontend.
6. **Pruebas** (contra la base de pruebas):
   - **La migración:** los lugares de los premios que ya existían.
   - **Cantidad y lugares:** la sincronización al crear un premio, al subir y al bajar la cantidad (incluido el `409`), y al borrar.
   - **Dividir:**
     - un tamaño exacto y uno con resto;
     - el orden por inventario;
     - que vuelva a dividir sin duplicar lugares;
     - que no toque un bloque sorteado (marcado en la prueba directo en la base);
     - el `409` sin lugares.
   - **Mover:** entre bloques, a sin asignar y desde sin asignar; los `409` con un bloque sorteado y el `404` de otra rifa.
   - **Bloques:** crear, borrar (los lugares vuelven a sin asignar), reordenar (válido, con el set incorrecto y con los sorteados fijos) y que `siguiente` marque el primer pendiente.
   - **Borrar un lugar:** baja la cantidad y borra el premio cuando es el último.
   - **El detalle:** `enBloques`, `libres`, `sinAsignar` y `resumen`.
   - **Errores generales:** los `409` de una rifa cerrada y el `401` sin cookie.
   - **Concurrencia:** dos `dividir` en paralelo terminan con un estado consistente, sin lugares duplicados ni perdidos.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Rifas solo importa de `core/index.ts`.
- Sin dependencias nuevas. No hagas el sorteo, la pantalla de sorteo ni los ganadores (fases 3 y 4).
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
