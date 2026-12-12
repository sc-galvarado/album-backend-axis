# Objetivo
Cierre de Rifas en el frontend:
- la opción **Repetir sorteo** en la pantalla de sorteo y en el panel de la rifa;
- la pantalla de **Resultados** de una rifa, con el CSV;
- los **ganadores en Participantes**, con el filtro, la marca y el contador.

# Contexto
- Leé `docs/project-context.md` ("Funcionalidades > Rifas > 15 y 17", con la regla nueva **Repetir el sorteo de un bloque**, y "Eventos y participantes": el resumen y el filtro de ganadores), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- Es la **fase 4 de 4** de la feature 4. En `dev` ya están:
  - la lista de rifas;
  - el panel de la rifa con el inventario y los bloques (los chips `premio → nombre` en los sorteados);
  - la pantalla de sorteo `/sorteo/$rifaId`;
  - Participantes, con el selector de evento, el resumen, los filtros y la lista.
- **Decisiones del usuario (2026-12-12):**
  - Repetir anula el **bloque completo**: se borran sus ganadores **sin dejar registro**.
  - Quienes ganaron **vuelven a ser elegibles**.
  - Solo se puede con la rifa `abierta`.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 4, fase 4: resultados y repetir sorteo"), con `CONTRATO resultados`. Mientras llega, usá `docs/prompts/feature-4-fase-4-resultados.md`. Los endpoints son:
  - `POST /api/bloques/:id/anular`;
  - `GET /api/rifas/:id/resultados` y `.csv`;
  - `GET /api/eventos/:eventoId/ganadores`.

# Tareas
1. **Capas:** los esquemas, el service, las queries y la mutación `anular`. Al anular se invalida la pantalla de sorteo, el detalle de la rifa, los resultados y los ganadores del evento.
2. **Repetir sorteo en la pantalla de sorteo:**
   - Con un bloque **sorteado** elegido, aparece el botón secundario **Repetir sorteo**, junto al `Sorteado` deshabilitado.
   - **No tiene atajo de teclado**, para evitar anular por accidente.
   - Abre una confirmación: `¿Repetir el sorteo del Bloque N? Se borran sus <n> ganadores y vuelven a participar. No queda registro.`, con **Repetir sorteo** y **Cancelar**. La confirmación toma el foco, y `Espacio` no la confirma: hace falta un click o `Enter` sobre el botón.
   - Después de anular, el bloque queda pendiente y elegido, con las cifras actualizadas. El siguiente `Espacio` lo sortea como cualquier bloque.
   - Si la rifa no está abierta, el botón queda deshabilitado con su aviso.
3. **Repetir sorteo en el panel de la rifa:** cada bloque sorteado suma **Repetir sorteo** en sus acciones, con la misma confirmación. Al terminar, el bloque vuelve a verse pendiente con sus chips.
4. **Pantalla `/admin/rifas/$id/resultados`**, dentro del panel:
   - **Encabezado:** el eyebrow `Resultados · <fecha>`, el nombre de la rifa, un enlace para volver al panel de la rifa y **Descargar CSV** (un enlace normal al endpoint).
   - **Totales:** `Premios`, `Sorteados`, `Sin sortear` y `Ganadores`.
   - **Una tarjeta por bloque sorteado:** `Bloque N · <hora>` y la lista de ganadores (`#047`, el nombre, la identidad y el premio con su miniatura). En el celular, la lista pasa a tarjetas.
   - **"Sin sortear":** el inventario que queda (`Premio ×n`). Si no queda nada, `Se sortearon todos los premios.`.
   - **Vacío:** `Todavía no se sorteó ningún bloque.`.
   - **Entradas:** un botón **Resultados** en el encabezado del panel de la rifa, junto a "▶ Abrir pantalla de sorteo", y la opción en el menú ⋮ de cada rifa en `/admin/rifas`.
5. **Ganadores en Participantes** (con `GET /api/eventos/:eventoId/ganadores` del evento elegido):
   - en el resumen, el contador **Ganadores**;
   - el filtro **Ganadores** junto a Todos, Invitados, Presentes y Excluidos. Muestra los ganadores del evento con el premio, la rifa y el bloque;
   - en la lista, la marca **`Ganó · <premio>`** en la fila de cada ganador, con la rifa y el bloque en un tooltip o en el detalle;
   - la acción "Quitar de la lista" de un ganador queda deshabilitada, con la explicación `Ganó un premio en este evento.`. El backend ya responde `409`.
6. **Mocks (MSW)** con los ejemplos del contrato.
7. **Pruebas de componente:**
   - **Repetir sorteo:** en la pantalla de sorteo, que solo aparezca en un bloque sorteado, que la confirmación no se acepte con `Espacio`, que el bloque quede pendiente y elegido, y que el botón esté deshabilitado si la rifa no está abierta. En el panel, que funcione.
   - **Resultados:** los totales, las tarjetas, "Sin sortear" y el vacío, y el enlace del CSV.
   - **Participantes:** el contador y el filtro Ganadores, la marca `Ganó` y "Quitar de la lista" deshabilitado.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial. Nada de `any`. Sin dependencias nuevas.
- **No hagas commits ni push. No corras `pnpm test:e2e`. En la integración, borrá solo los datos que crees vos.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde. Integración manual contra la API real.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
