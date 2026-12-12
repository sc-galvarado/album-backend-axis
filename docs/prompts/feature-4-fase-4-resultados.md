# Objetivo
Cierre de Rifas en el backend:
- **repetir el sorteo de un bloque**, que anula el bloque completo;
- los **resultados** de una rifa, con su CSV;
- los **ganadores de un evento**, para Participantes.

# Contexto
- Leé `docs/project-context.md` ("Funcionalidades > Rifas > 15 y 17", con la regla nueva de **Repetir el sorteo de un bloque**, y "Eventos y participantes > Ganadores") y `docs/prompts/equipo-fullstack.md`.
- Es la **fase 4 de 4** de la feature 4 "Rifas". En `dev` ya está la fase 3:
  - la tabla `raffle_winners` (migración `0011`);
  - `POST /api/bloques/:bloqueId/sortear`, que bloquea por evento, después la rifa y después el bloque;
  - `GET /api/rifas/:rifaId/sorteo`;
  - `listElegibles`;
  - los `ganadores` en el detalle.
  
  Rifas solo importa de `core/index.ts`.
- **Decisiones del usuario (2026-12-12):**
  - Repetir anula **el bloque completo**.
  - Los ganadores anulados **vuelven a ser elegibles**.
  - **No queda registro:** se borran.

# Tareas
1. **`POST /api/bloques/:bloqueId/anular`** (`requireAdmin`), en una transacción con **los mismos bloqueos y en el mismo orden que el sorteo** (evento, rifa y bloque):
   - Si la rifa no está `abierta`, responde `409` `La rifa no está abierta`. Si el bloque no está sorteado, `409` `El bloque no está sorteado`.
   - Borra los ganadores del bloque y lo deja en `pendiente`, con `drawn_at` en `null`. Los lugares siguen en el bloque.
   - `200` `Sorteo anulado`, con `data: { bloque: { id, numero }, elegibles }`.
   - Sin migraciones.
2. **`GET /api/rifas/:rifaId/resultados`** (`requireAdmin`). Responde con:
   ```
   data: {
     rifa: { id, nombre, fecha, estado },
     evento: { id, nombre },
     totales: { premios, sorteados, sinSortear, ganadores },
     bloques: BloqueResultado[],
     sinSortear: PremioSinSortear[]
   }
   ```
   - `bloques` son **solo los sorteados**, en orden. Cada `BloqueResultado` es `{ id, numero, sorteadoEn, ganadores: GanadorResultado[] }`.
   - `GanadorResultado` es `{ orden, boleto, nombre, identidad, premio: { id, nombre, fotoUrl } }`. La **identidad** se suma porque sirve para entregar el premio, y la pide Core por lotes desde `core/index.ts`.
   - `sinSortear` son los lugares que no están en un bloque sorteado (en bloques pendientes o sin asignar), agrupados por premio en el orden del inventario. Cada uno es `{ premioId, nombre, cantidad }`.
3. **`GET /api/rifas/:rifaId/resultados.csv`** (`requireAdmin`):
   - UTF-8 con BOM, para Excel, con las columnas `bloque, orden, boleto, nombre, identidad, premio, sorteado`.
   - Escapá las fórmulas, igual que el `fotos.csv` de la feature 3.
   - `Content-Disposition: attachment; filename="<rifa>-resultados.csv"`, con un nombre de archivo seguro.
   - Sin ganadores, responde un CSV con solo el encabezado.
4. **`GET /api/eventos/:eventoId/ganadores`** (`requireAdmin`):
   - Devuelve todos los ganadores del evento, de todas sus rifas.
   - `data: { ganadores: [{ eventParticipantId, boleto, nombre, premio: { id, nombre }, rifa: { id, nombre }, bloque: { id, numero }, sorteadoEn }], total }`, ordenados por `sorteadoEn` y después por `orden`.
   - Con un evento inexistente, `404`.
   - Lo usa Participantes para el filtro y la marca "Ganó". **Core no lee las tablas de Rifas.**
5. **Contrato** en `docs/api/contratos.md`, sección "Feature 4, fase 4: resultados y repetir sorteo". Publicalo **antes de implementar** y mandá `CONTRATO resultados` a frontend.
6. **Pruebas:**
   - **Anular un bloque:**
     - borra los ganadores y deja el bloque pendiente;
     - los anulados vuelven a ser elegibles y pueden salir en el nuevo sorteo;
     - después se puede sortear de nuevo;
     - da los `409` que corresponden;
     - **en concurrencia:** un anular y un sortear en paralelo del mismo bloque terminan en un estado consistente, con a lo sumo un sorteo vigente.
   - **Resultados:** las formas, `sinSortear` y los totales; el CSV con el BOM, el escape de fórmulas y el caso sin ganadores.
   - **Ganadores del evento:** que junte varias rifas y que dé `404`.
   - **Sin cookie:** `401` en todos.

# Restricciones
- Todas las respuestas con `ApiResponse` / `ApiError`, salvo el CSV. Nada de `any`. Ningún `process.env` fuera de `src/config/env.ts`. Rifas solo importa de `core/index.ts`, y Core no importa ni lee Rifas.
- Sin dependencias nuevas y sin migraciones, salvo que sean imprescindibles. Si hace falta una, justificalo.
- No toques `compose.deploy.yaml` ni los workflows. No toques `docs/`, salvo `docs/api/contratos.md` y el README.
- **No hagas commits ni push. No corras e2e. No borres datos de `album_dev` que no hayas creado vos.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
