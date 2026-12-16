# Objetivo
Los bloques de un sorteo se sortean **en orden**: el backend solo deja sortear el **bloque en turno**.

# Contexto
- Leé `docs/project-context.md` (funcionalidad 16, "Los bloques se sortean en orden") y `docs/prompts/equipo-fullstack.md`.
- Es la **feature 6, fase 3**. Todo lo anterior está en producción, con los sorteos reales de la cena. La fase 2 (solo frontend) está verificada pero sin commit: no la toques.
- **Decisión del usuario (2026-12-16):** los bloques se sortean en orden. Hoy en la tómbola se puede ir al Bloque 5 y sortearlo sin haber sorteado el 1. Primero se pidió solo en el frontend; después el usuario pidió que el backend también lo exija.

# Tareas
1. **El bloque en turno** de un sorteo:
   - Es el **primer bloque `pendiente` con al menos un lugar**, según la posición del bloque.
   - Uno 1 a 1 o 5 a 5 a medias sigue `pendiente`, así que sigue en turno hasta su última tirada.
   - Un bloque pendiente sin lugares se saltea.
   - Si no hay ninguno, no hay bloque en turno.
   - Ponelo en **una sola función** y usala en los dos lugares del punto 2.
2. **Dónde se usa:**
   - **`POST /api/bloques/:bloqueId/sortear`** (todos los modos): si el bloque es pendiente, tiene lugares y no es el bloque en turno, responde **`409`**:
     - Título `Todavía no es su turno`.
     - Mensaje `Primero sorteá el Bloque N.`, donde N es el número del bloque en turno.
     - `data: null`.
     - **Se chequea dentro de la misma transacción y con los mismos candados del sorteo**, para que dos pedidos en paralelo no se salteen el orden.
     - Los otros errores (sorteo cerrado, bloque sorteado, sin elegibles, bloque vacío) siguen igual y con su prioridad actual. El nuevo va después de "bloque ya sorteado" y "bloque sin premios".
   - **La tómbola (`GET` de la pantalla):** `siguiente: true` va en el bloque en turno, con la misma regla. Hoy toma el primer pendiente aunque esté vacío. El resto de la respuesta no cambia.
3. **Reordenar bloques en el panel** (▲▼) sigue igual: el turno se calcula al momento de sortear, con el orden de ese momento.
4. **Pruebas:**
   - Con los bloques 1, 2 y 3 pendientes, sortear el 2 da 409 `Primero sorteá el Bloque 1.`, y sortear el 1 funciona.
   - Un bloque 1 a 1 a medias en turno: sortear el siguiente bloque da 409 hasta que termina.
   - Un bloque pendiente vacío antes del que tiene premios se saltea: el que tiene premios está en turno, se puede sortear y es `siguiente`.
   - Después de reordenar con ▲▼, el turno sigue el orden nuevo.
   - Dos sorteos en paralelo, del bloque en turno y del siguiente: solo sale el del turno.
5. **Contrato:**
   - Mandá `CONTRATO Bloques en orden` a `frontend`, con la sección nueva **"Feature 6, fase 3: bloques en orden"** de `docs/api/contratos.md`: el 409 nuevo, en qué endpoint y la regla de `siguiente`.
   - Esperá su `OK`.

# Restricciones
- Nada de `any`. Nada de `process.env` fuera de `src/config/env.ts`. Un módulo solo importa de `core`. Respuestas con `ApiResponse`/`ApiError`.
- Sin migraciones.
- No corras los e2e (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
