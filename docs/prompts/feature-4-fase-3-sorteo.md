# Objetivo
El sorteo de un bloque en el backend. Con un solo request, el Admin sortea un bloque completo:
- se eligen al azar N participantes **elegibles** distintos, donde N es la cantidad de lugares del bloque;
- se reparten al azar los premios del bloque entre ellos;
- se guardan los ganadores y el bloque queda `sorteado`.

Todo pasa en **una sola transacción**, antes de que empiece cualquier animación. Además, un endpoint entrega lo que necesita la pantalla de sorteo.

# Contexto
- Leé `docs/project-context.md`: "Dominio > Rifas", "Funcionalidades > Rifas > 15 y 16", "Decididas para la feature 4" y "Criterios de aceptación" 4 y 5. Leé también `docs/prompts/equipo-fullstack.md`.
- Es la **fase 3 de 4** de la feature 4 "Rifas". En `dev` ya están las fases 1 y 2:
  - las tablas `raffles`, `raffle_prizes`, `raffle_blocks` (`pendiente` / `sorteado`, `drawn_at`) y `raffle_slots`;
  - las reglas de bloque sorteado, ya implementadas y probadas;
  - `countPresentNotExcluded` en Core;
  - el bloqueo de la fila de la rifa en cada operación.
  
  Rifas solo importa de `core/index.ts` y nunca lee tablas de Core.
- **Elegible** = presente, no excluido y **sin premio en ese evento**, en cualquier rifa del evento.
- **Decisiones (2026-12-11):**
  - Los N ganadores se eligen al azar y **los premios del bloque se reparten al azar entre ellos**.
  - Un ganador que no se presenta no se registra.
  - Solo se sortea una rifa `abierta`.

# Tareas
1. **Tabla `raffle_winners`** (migración `0011`, aplicada a `album_dev`):
   - **Columnas:**
     - `id`;
     - `raffle_id` (FK);
     - `block_id` (FK);
     - `slot_id` (FK, **única**);
     - `prize_id` (FK);
     - `event_id` (FK a `events`);
     - `event_participant_id` (FK a `event_participants`, **`on delete restrict`**);
     - `draw_order` (el orden de salida de la bola, de 1 a N);
     - `drawn_at`.
   - **Restricción única `(event_id, event_participant_id)`:** un participante gana **a lo sumo un premio por evento**.
   - **Quitar de la lista a un ganador:** Core lo bloquea por la clave foránea, igual que con las fotos. Comprobá que el `409` y su mensaje ("Tiene fotos o ganó un premio en este evento.") sigan saliendo.
2. **Core expone** (desde `core/index.ts`) `listPresentNotExcluded(eventId, executor?)`.
   - Devuelve los participantes presentes y no excluidos: `{ eventParticipantId, boleto, nombre }`.
   - Acepta la transacción de Rifas, para leer dentro de ella.
   - Rifas les resta los ganadores del evento. Ese es **el único cálculo de elegibles**, y lo usan el sorteo, el detalle de la rifa (`resumen.elegibles`, que ahora sí resta a los ganadores) y la pantalla de sorteo.
3. **`POST /api/bloques/:bloqueId/sortear`** (`requireAdmin`), en una transacción:
   1. **Bloqueos:**
      - un `pg_advisory_xact_lock` **por evento**, porque dos rifas del mismo evento sortean entre la misma gente;
      - la fila de la rifa (`FOR UPDATE`);
      - la del bloque.
   2. **Validaciones:**
      - la rifa está `abierta`; si no, `409` `La rifa no está abierta` / `Abrila para sortear.`;
      - el bloque está `pendiente`; si no, `409` `El bloque ya se sorteó`;
      - el bloque tiene al menos un lugar; si no, `409` `El bloque está vacío`;
      - hay **al menos N elegibles**; si no, `409` `Faltan participantes` / `Hay <N> premios y solo <M> participantes elegibles.`, con `data: { premios, elegibles }`. Este caso **no sortea nada**.
   3. **Elegir** N elegibles distintos con `crypto.randomInt`, con un Fisher-Yates parcial. **Mezclar** los lugares del bloque con `crypto.randomInt`. Asignar el lugar `i` al ganador `i`, con `draw_order = i`.
   4. **Guardar** los ganadores, y marcar el bloque como `sorteado` con su `drawn_at`.
   5. **Responder `200`:**
      ```
      data: {
        bloque: { id, numero, sorteadoEn },
        ganadores: Ganador[],
        elegibles
      }
      ```
      - `Ganador` es `{ orden, boleto, nombre, premio: { id, nombre, fotoUrl } }`, en el orden de salida.
      - `elegibles` son los que quedan después del sorteo.
   
   **Doble click y dos pantallas abiertas:** el segundo request recibe el `409` de bloque sorteado, nunca un segundo sorteo.
4. **`GET /api/rifas/:rifaId/sorteo`** (`requireAdmin`): lo que necesita la pantalla de sorteo.
   ```
   data: {
     rifa: { id, nombre, fecha, estado },
     evento: { id, nombre },
     elegibles,
     premiosPorSortear,
     ganadoresTotal,
     bloques: BloqueSorteo[]
   }
   ```
   - `BloqueSorteo` es `{ id, numero, estado, sorteadoEn, siguiente, premios, ganadores }`:
     - `premios` son los lugares agrupados, `{ premioId, nombre, fotoUrl, cantidad }`, en el orden del inventario;
     - `ganadores` es `Ganador[]` en el orden de salida si el bloque está sorteado, y `[]` si está pendiente.
   - Los bloques vacíos se incluyen.
5. **Reglas que se activan con los ganadores:**
   - `DELETE /api/rifas/:rifaId` responde `409` `La rifa ya tiene ganadores` si tiene alguno. Hay un comentario en `eliminarRifa` que marca dónde va.
   - Las reglas de bloque sorteado de la fase 2 ya cubren mover, borrar y bajar la cantidad.
   - El `GET /api/rifas/:rifaId` suma `ganadores` en cada bloque sorteado, con la misma forma que en la pantalla de sorteo, para que el panel muestre `premio → nombre` en los chips.
6. **Contrato** en `docs/api/contratos.md`, en la sección "Feature 4, fase 3: sorteo". Publicalo **antes de implementar** y mandá `CONTRATO sorteo` a frontend.
7. **Pruebas** (contra la base de pruebas):
   - **Un sorteo correcto:**
     - salen N ganadores distintos, todos elegibles;
     - cada lugar del bloque se asigna una sola vez;
     - el bloque queda `sorteado`;
     - los ganadores dejan de ser elegibles, también en **otra rifa del mismo evento**.
   - **Quién nunca gana:** un invitado, un excluido y alguien que ya ganó.
   - **Los `409`:** rifa no abierta, bloque sorteado, bloque vacío, y faltan participantes (sin sortear nada).
   - **Concurrencia:**
     - dos `sortear` en paralelo del **mismo bloque**: uno sale `200` y el otro `409`;
     - dos `sortear` en paralelo de **dos bloques de rifas distintas del mismo evento**: no hay ningún ganador repetido en el evento.
   - **El azar:** con `crypto.randomInt` mockeado de forma determinista en una prueba, se comprueba que los premios se reparten según la mezcla y no según el orden del bloque.
   - **Otros endpoints:**
     - el `GET` de la pantalla de sorteo;
     - el `resumen.elegibles` restando ganadores;
     - el `409` al borrar una rifa con ganadores;
     - el `409` de Core al quitar de la lista a un ganador.
   - **Sin cookie:** `401`.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Rifas solo importa de `core/index.ts`.
- **Nunca se elige al azar con `Math.random`**: solo `crypto.randomInt`, y solo en el backend.
- Sin dependencias nuevas. No hagas la vista de resultados ni los ganadores en Participantes (fase 4).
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
