# Objetivo
Bloques **1 a 1** en el backend: un bloque marcado así se sortea **de a un premio por tirada**, en lugar de completo de una vez.

# Contexto
- Leé `docs/project-context.md`. Lo nuevo está en "Dominio > Sorteos > Bloque" y en la funcionalidad 15, en "Bloque 1 a 1". Leé también `docs/prompts/equipo-fullstack.md` y la sección de la feature 4 en `docs/api/contratos.md`.
- Es la **feature 5, fase 1 de 1**. En `dev` ya está la feature 4 completa: sorteos, bloques, el sorteo transaccional, anular, resultados y el renombre de rifa a sorteo. Esas fases **todavía no están en producción**.
- **Decisiones del usuario (2026-12-13):**
  - En un bloque 1 a 1, cada "Sortear" saca **un ganador** para el **siguiente premio del bloque, en el orden en que se ven**. Es el orden del inventario: posición del premio y después el lugar.
  - La tómbola usa un rodillo de dígitos del boleto. Eso es del frontend.

# Tareas
1. **Migración `0013`:**
   - Agregá `raffle_blocks.one_by_one boolean not null default false`.
   - Los bloques existentes quedan en `false`.
   - Aplicala a `album_dev` sin borrar datos.
2. **API del bloque:**
   - Agregá `unoAUno: boolean` en cada bloque del detalle (`GET /api/sorteos/:sorteoId` y las respuestas que devuelven el detalle) y en `GET /api/sorteos/:sorteoId/tombola`.
   - En `tombola`, para un bloque 1 a 1 que no esté terminado, agregá `siguientePremio: { lugarId, premio: { id, nombre, fotoUrl }, numero, total }`. Para cualquier otro bloque va `null`.
3. **`PUT /api/bloques/:bloqueId/uno-a-uno`** (`requireAdmin`), con body `{ unoAUno: boolean }`:
   - Si el sorteo no es editable (`cerrado`), responde el `409` de siempre.
   - Si el bloque ya tiene ganadores, responde `409` `El bloque ya empezó a sortearse.`.
   - Si todo está bien, devuelve el detalle completo, como las demás operaciones de bloques.
4. **`POST /api/bloques/:bloqueId/sortear` con un bloque 1 a 1:**
   - **Transacción:** la misma, con los mismos bloqueos y en el mismo orden (evento, sorteo y bloque).
   - **Qué sortea:**
     - toma el **siguiente lugar sin ganador** del bloque, en el orden del inventario;
     - elige **un** elegible con `crypto.randomInt`;
     - guarda el ganador con su `draw_order` (1, 2, 3…).
   - **Al sortear el último lugar,** el bloque pasa a `sorteado` y se guarda `drawn_at`.
   - **Errores `409`:**
     - sorteo no `abierto`;
     - bloque ya `sorteado`;
     - bloque vacío;
     - sin elegibles: `No quedan participantes elegibles.`.
     
     En un bloque 1 a 1 alcanza con **un** elegible por tirada.
   - **Respuesta:** la misma forma que el sorteo normal, con `ganadores` de un solo elemento, el ganador de esa tirada. Sumá `terminado: boolean` y `restantes: number`. Documentá esa diferencia en el contrato.
   - **Bloques normales:** el comportamiento no cambia.
5. **Bloque a medias:** un bloque 1 a 1 con algún ganador y lugares sin ganador queda bloqueado igual que uno sorteado:
   - no se le mueven ni quitan lugares;
   - no se borra;
   - no se reordena entre los bloques;
   - no entra en "dividir automáticamente";
   - no se cambia el switch.
   
   Revisá cada operación de bloques y lugares que hoy chequea `sorteado` y que pase a chequear "tiene ganadores".
6. **Anular:** `POST /api/bloques/:bloqueId/anular` también tiene que funcionar con un bloque 1 a 1 a medias, que sigue en `pendiente` pero tiene ganadores. Borra todos sus ganadores y deja el bloque en `pendiente`. Ajustá la validación: el `409` sale solo si el bloque no tiene ganadores.
7. **Resultados:**
   - Un bloque 1 a 1 a medias aparece en `/resultados` con los ganadores que ya tiene, y con un campo nuevo `completo: false`. Para los demás bloques, `completo` es `true`.
   - En `sinSortear` cuentan solo los lugares sin ganador.
   - El CSV incluye esos ganadores.
8. **Contrato** en `docs/api/contratos.md`, sección "Feature 5, fase 1: bloques 1 a 1". Mandá `CONTRATO uno-a-uno` a frontend **antes de implementar**.
9. **Pruebas:**
   - **El switch:** los `409` y que pide la cookie.
   - **El orden:** el bloque 1 a 1 sortea un lugar por tirada, en el orden del inventario, y queda `sorteado` con el último.
   - **Elegibles:** la tirada funciona con un solo elegible y responde `409` sin ninguno.
   - **Dos tiradas en paralelo** del mismo bloque:
     - no asignan el mismo lugar;
     - no repiten ganador;
     - no superan el total de lugares.
   - **Bloque a medias:**
     - bloqueado para todas las operaciones de bloques y lugares;
     - anular lo devuelve a `pendiente`, sin ganadores;
     - en resultados aparece con `completo: false`.
   - **Bloques normales:** las pruebas que ya existen siguen pasando sin cambios.

# Restricciones
- `ApiResponse` / `ApiError`, nada de `any` y ningún `process.env` fuera de `src/config/env.ts`. Sorteos solo importa de `core/index.ts`. El azar solo con `crypto.randomInt`.
- Sin dependencias nuevas. No toques `compose.deploy.yaml` ni los workflows. En `docs/`, solo `docs/api/contratos.md`.
- **No hagas commits ni push. No corras e2e. No borres datos de `album_dev`.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
