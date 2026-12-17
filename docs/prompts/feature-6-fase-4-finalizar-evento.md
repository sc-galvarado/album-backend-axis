# Objetivo
El Admin puede **finalizar** un evento, y también **reabrirlo**. Con el evento finalizado ya no se suben fotos ni se editan descripciones. Todo lo demás sigue funcionando.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Evento" y la funcionalidad 8) y `docs/prompts/equipo-fullstack.md`.
- Es la **feature 6, fase 4**. Todo lo anterior está en producción, con el evento real de la cena.
- **Decisiones del usuario (2026-12-17):**
  - Finalizar bloquea **solo subir fotos** y editar descripciones. El álbum, la presentación, el boleto, el registro, la moderación, el ZIP y los sorteos siguen igual.
  - Se puede reabrir.

# Tareas
1. **Migración `0016`:** columna `events.finalized_at` (`timestamptz`, nullable). `null` es abierto. Generala con `pnpm db:generate` y revisá el SQL.
2. **Endpoints del Admin** (`requireAdmin`, en `core`):
   - **`POST /api/eventos/:id/finalizar`:** pone `finalized_at = now()`.
     - Responde `200`, título `Evento finalizado`, mensaje `Ya no se pueden subir fotos.`, con el evento en `data`.
     - Si ya estaba finalizado, responde 200 igual y no cambia la fecha.
     - Evento inexistente: el 404 de siempre.
   - **`POST /api/eventos/:id/reabrir`:** pone `finalized_at = null`.
     - Responde `200`, título `Evento reabierto`, mensaje `Ya se pueden subir fotos otra vez.`
     - Si no estaba finalizado, responde 200 igual.
3. **El evento en las respuestas:** agregá `finalizadoEn: string | null` (ISO) al evento en todas las respuestas que lo devuelven:
   - Del Admin: la lista, el detalle, crear y editar.
   - Del participante: `myEvent` (el evento de `/evento/$slug`) y el listado de eventos de la persona en `/`.
4. **Bloqueo** (módulo `photos`, que consulta el estado del evento por lo que exporta `core`):
   - **`POST /api/album/:slug/fotos`** (subir) con el evento finalizado: **`409`**, título `Evento finalizado`, mensaje `Este evento ya terminó: no se pueden subir más fotos.`, `data: null`.
     - **Una subida repetida** (el mismo ID de subida de una foto que ya se guardó antes de finalizar) sigue respondiendo como hoy, con la foto ya guardada. El chequeo de idempotencia va **antes** del de finalizado.
     - El 409 no cuenta para el límite de subidas por minuto, si es fácil de evitar.
   - **`PATCH /api/album/:slug/fotos/:fotoId`** (editar la descripción) con el evento finalizado: el mismo `409`, con mensaje `Este evento ya terminó: no se pueden editar las fotos.`
   - **La moderación del Admin** (ocultar, mostrar y eliminar) sigue funcionando.
5. **Pruebas:**
   - Finalizar y reabrir: el 200, que sea idempotente, el 404 y que pida Admin.
   - `finalizadoEn` aparece en la lista del Admin, en `myEvent` y en el listado del participante.
   - Subir con el evento finalizado da 409, y después de reabrir vuelve a subir.
   - Un reintento con un ID de subida ya guardado devuelve la foto aunque el evento esté finalizado.
   - Editar la descripción con el evento finalizado da 409.
   - Ocultar una foto con el evento finalizado funciona.
6. **Contrato:**
   - Mandá `CONTRATO Finalizar evento` a `frontend`, con la sección **"Feature 6, fase 4: finalizar evento"** de `docs/api/contratos.md`: los dos endpoints, el campo `finalizadoEn` en cada respuesta y los 409.
   - Esperá su `OK`.

# Restricciones
- Nada de `any`. Nada de `process.env` fuera de `src/config/env.ts`. **Un módulo solo importa de `core`.** Respuestas con `ApiResponse`/`ApiError`.
- La migración corre en producción con datos reales: solo agrega una columna nullable, sin tocar los datos.
- No corras los e2e (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
