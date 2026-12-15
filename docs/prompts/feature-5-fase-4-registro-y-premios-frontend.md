# Objetivo
Dos cambios en el frontend: el registro pide **solo la identidad**, y un botón **Agregar premios** en cada bloque.

# Contexto
- Leé `docs/project-context.md` (funcionalidades 5 y 14, y "Diseño"), `docs/frontend-arquitectura.md` y `docs/prompts/equipo-fullstack.md`. El contrato lo define el backend en `docs/api/contratos.md` ("Feature 5, fase 4"): esperá su CONTRATO.
- Es la **feature 5, fase 4**. Todo lo anterior está en producción.
- **Decisiones del usuario (2026-12-14):**
  - El invitado ya no escribe su nombre: el nombre sale de la lista que cargó el Admin. Si la identidad no existe en el sistema, el registro se rechaza.
  - En `/admin/sorteos/$id/bloques`, los premios "Sin asignar" quedan debajo del inventario, y con 18 premios no se llega a arrastrarlos hasta un bloque. La forma nueva y principal es un botón **Agregar premios** en cada bloque. Arrastrar y "Mover a…" siguen.

# Tareas
1. **Registro (`/`):**
   - El formulario tiene **un solo campo, Identidad**. Se saca el nombre del formulario, del schema, de los tipos y de los mocks.
   - El aviso de privacidad y el `redirect` quedan igual.
   - **Con 404 de la API:** el mensaje del backend (`No encontramos tu identidad. Pedile al organizador que te agregue.`) va **debajo del campo**, como error del formulario, no como toast. El campo queda con lo escrito para que lo corrija.
   - **MSW:**
     - Una identidad sembrada responde 200 con su nombre.
     - Una desconocida responde 404.
     - Se saca el 201.
   - Revisá "¿No sos vos? Cambiar de persona" y cualquier otro lugar que mostrara o mandara el nombre del registro.
2. **Agregar premios a un bloque** (`blocks-workspace.tsx` y los diálogos de `block-dialogs.tsx` o un archivo nuevo):
   - **El botón:**
     - Va en cada bloque **pendiente y sin ganadores**, a la vista en la tarjeta (no escondido en un menú), con un alto mínimo de 44 px.
     - No aparece en modo de solo lectura ni en bloques bloqueados.
   - **El diálogo:**
     - Título `Agregar premios al Bloque N`.
     - En el celular ocupa el alto de la pantalla, con la lista scrolleable y el pie fijo.
     - Un buscador por nombre arriba, si hay más de 8 premios.
     - La lista tiene **los premios con unidades sin asignar**, en el orden del inventario. Cada fila lleva la miniatura si el premio tiene foto, el nombre, `N sin asignar` y un selector `−  k  +` de 0 a N. Al tocar el nombre suma 1.
     - En el pie: `Cancelar` y `Agregar k premios`, deshabilitado con 0 y con spinner mientras guarda.
     - Debajo del título, una ayuda: `¿Falta un premio? Subí su cantidad en el inventario y aparece acá.`
     - **Sin premios sin asignar:** el diálogo muestra solo ese texto, sin la lista.
   - **Al guardar:**
     - Manda `POST /api/bloques/:bloqueId/lugares` y actualiza el detalle del sorteo con la respuesta.
     - Cierra el diálogo y muestra el toast `Agregamos k premios al Bloque N`.
     - **Con un error** (409 o red): el diálogo queda abierto, con lo elegido, y muestra el mensaje de la API.
   - **MSW:** el handler nuevo, con las mismas reglas del contrato.
3. **El encabezado de "Sin asignar":** pasa a decir `Sin asignar · usá "Agregar premios" en un bloque`.

# Restricciones
- Mobile first. Los colores salen de los tokens del tema, sin hex en componentes. Nada de texto blanco sobre amarillo ni sobre azul acento.
- Nada de `any`.
- **Tests:**
  - **Registro:**
    - Solo identidad: se envía sin `name`.
    - 404 muestra el error debajo del campo.
    - 200 navega al `redirect`.
  - **Agregar premios:**
    - Elegir cantidades de dos premios y agregarlas.
    - El selector no pasa de lo que queda sin asignar.
    - El botón está deshabilitado con 0.
    - Sin premios sin asignar se ve la ayuda.
    - Un bloque sorteado no muestra el botón.
    - Con un 409, el diálogo queda abierto con el mensaje.
- Ajustá los e2e que registran con nombre, pero **no los corras** (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
