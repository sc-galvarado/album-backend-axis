# Objetivo
En el panel, el Admin puede **finalizar** y **reabrir** un evento. Con el evento finalizado, los participantes no pueden subir fotos ni editar descripciones. Todo lo demás sigue igual.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Evento" y la funcionalidad 8), `docs/frontend-arquitectura.md` y `docs/prompts/equipo-fullstack.md`.
- Es la **feature 6, fase 4**. El backend define el contrato: esperá su `CONTRATO Finalizar evento`. Agrega los endpoints `POST /api/eventos/:id/finalizar` y `/reabrir`, el campo `finalizadoEn` en el evento y el 409 `Evento finalizado` al subir o editar una descripción.
- En tu árbol hay un cambio **sin commit** del login (logo SVG: `admin-login-page.tsx`, su test y `public/images/brand/`). No lo toques. El líder lo commitea aparte.
- **Decisiones del usuario (2026-12-17):**
  - Finalizar bloquea **solo subir fotos** y editar descripciones. El álbum, la presentación, el boleto, el registro, la moderación, el ZIP y los sorteos siguen igual.
  - Se puede reabrir.

# Tareas
1. **Panel, Eventos (`/admin/eventos`):**
   - **Tarjeta de un evento finalizado:** un chip `Finalizado` con la fecha (`Finalizado · 17 dic, 22:40`), con los tokens del tema.
   - **Acciones de la tarjeta**, en el menú o junto a editar y eliminar:
     - `Finalizar evento` si está abierto.
     - `Reabrir evento` si está finalizado.
   - **Confirmación para finalizar:** un diálogo con el título `¿Finalizar CENA UNO Tegucigalpa?` y el texto `Ya no se van a poder subir fotos. El álbum, la presentación y los sorteos siguen funcionando. Lo podés reabrir cuando quieras.` Los botones son `Finalizar evento` y `Cancelar`.
   - **Reabrir:** sin confirmación, o con una corta.
   - **Al terminar:** toast con el título y el mensaje de la API, y se actualiza la lista.
   - **Moderación** (`/admin/eventos/$id/fotos`): si el evento está finalizado, el encabezado muestra el chip `Finalizado`. La moderación sigue funcionando igual.
2. **Participante:**
   - **Álbum (`/evento/$slug/album`)** con el evento finalizado:
     - El botón **Subir fotos** se oculta: el fijo de abajo en el celular y el del encabezado.
     - En su lugar va un aviso discreto: `El evento finalizó: ya no se pueden subir fotos.`
     - La grilla, el detalle, la descarga y la presentación siguen igual.
   - **`/evento/$slug/subir`** con el evento finalizado:
     - Si alguien entra (link guardado o pestaña vieja), no ofrece elegir ni sacar fotos. Muestra el aviso y `Volver al álbum`.
     - **Fotos `elegida` en la cola:** se pueden quitar, pero no subir.
   - **Detalle de la foto:** con el evento finalizado no se puede editar la descripción, que queda de solo lectura.
   - **Listado de `/`:** el evento finalizado muestra un chip `Finalizado`. Se sigue pudiendo entrar.
   - **Si el Admin finaliza mientras alguien está subiendo:**
     - La cola recibe el 409 `Evento finalizado` en las fotos que faltan.
     - Esas fotos quedan en estado de error con el mensaje de la API y **sin reintento automático**. Un 409 de finalizado no se reintenta.
     - La pantalla vuelve a pedir el evento para ocultar el botón de subir.
     - Las fotos que ya se subieron quedan.
   - **Al editar una descripción:** si llega el 409, se muestra el mensaje de la API.
3. **Copia del contrato:** schemas en `src/schemas/`, tipos, services, mutations (`finalizarEvento` y `reabrirEvento`, que invalidan las queries del evento y de la lista) y los handlers de MSW con la misma regla.

# Restricciones
- Mobile first. Los colores salen de los tokens del tema, sin hex en componentes. Nada de texto blanco sobre amarillo ni sobre azul acento.
- Nada de `any`.
- **Tests:**
  - **Panel:**
    - Finalizar pide confirmación y, después, la tarjeta muestra `Finalizado` y `Reabrir evento`.
    - Reabrir vuelve a `Finalizar evento`.
  - **Álbum finalizado:** no hay botón Subir fotos y se ve el aviso.
  - **`/subir` finalizado:** no hay forma de elegir fotos.
  - **Cola:** un 409 `Evento finalizado` deja la foto en error con el mensaje y sin reintentar.
  - **Detalle:** con el evento finalizado no se edita la descripción.
  - **Listado:** el evento finalizado muestra el chip.
- Ajustá los e2e si hace falta, pero **no los corras** (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
